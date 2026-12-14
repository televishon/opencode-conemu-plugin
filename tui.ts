import process from "node:process";
import { Plugin } from "@opencode/plugin/tui";
import {
  cwdSequence,
  firstDirectory,
  isWindowsPath,
  parseTerminalMode,
  progressSequence,
  sanitizeDirectory,
  terminalSupported,
} from "./terminal.ts";
import type { ProgressState } from "./terminal.ts";

const SYNC_INTERVAL_MS = 500;
const DONE_LINGER_MS = 2000;
const ERROR_LINGER_MS = 3000;

export default Plugin.define({
  id: "conemu",
  setup(context) {
    const { options, renderer, ui, data, location } = context;
    const terminalMode = parseTerminalMode(options["terminal"]);

    // OpenCode uses passthrough. In split-footer capture mode a raw write would
    // become scrollback text instead of reaching the terminal.
    if (
      !process.stdout.isTTY ||
      !terminalSupported(terminalMode) ||
      renderer.externalOutputMode === "capture-stdout"
    ) {
      return;
    }

    const isProgressEnabled = options["progress"] !== false;
    const isCwdEnabled = options["cwd"] !== false;
    if (!isProgressEnabled && !isCwdEnabled) {
      return;
    }

    let currentSessionId: string | undefined;
    let desiredProgress: { state: ProgressState; value: number } = {
      state: 0,
      value: 0,
    };
    let sentProgress: string | undefined;
    let sentCwd: string | undefined;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    let linger: "done" | "error" | undefined;

    const activeSessionId = () => {
      const route = ui.router.current();
      return route.type === "session" ? route.sessionID : undefined;
    };

    const defaultDirectory = () => {
      try {
        return data.location.default().directory;
      } catch {
        return undefined;
      }
    };

    const activeDirectory = (sessionId: string | undefined) => {
      const session =
        sessionId === undefined ? undefined : data.session.get(sessionId);

      // The global default is only consulted when the cheaper candidates fail.
      return (
        firstDirectory(session?.location.directory, location?.directory) ??
        sanitizeDirectory(defaultDirectory())
      );
    };

    // `force` is reserved for teardown: by then the renderer may already be
    // destroyed or explicitly suspended, yet a stale progress indicator must
    // not outlive the plugin. Capture mode is never bypassed because a raw
    // write would land in scrollback instead of the terminal.
    const write = (sequence: string, force = false) => {
      if (
        !process.stdout.isTTY ||
        renderer.externalOutputMode === "capture-stdout" ||
        (!force &&
          (renderer.isDestroyed ||
            renderer.controlState === "explicit_suspended"))
      ) {
        return false;
      }

      try {
        process.stdout.write(sequence);
        return true;
      } catch {
        return false;
      }
    };

    // Callers gate these helpers: sync and the event registrations already
    // check the option flags, so the enabled state lives in one place.
    const flushProgress = () => {
      const sequence = progressSequence(
        desiredProgress.state,
        desiredProgress.value,
      );
      if (sequence === sentProgress) {
        return;
      }

      if (write(sequence)) {
        sentProgress = sequence;
      }
    };

    const flushCwd = (directory: string | undefined) => {
      if (directory === undefined || !isWindowsPath(directory)) {
        return;
      }

      const sequence = cwdSequence(directory);
      if (sequence === sentCwd) {
        return;
      }

      if (write(sequence)) {
        sentCwd = sequence;
      }
    };

    const clearProgressTimer = () => {
      if (progressTimer === undefined) {
        return;
      }

      clearTimeout(progressTimer);
      progressTimer = undefined;
    };

    const showBusy = () => {
      clearProgressTimer();
      linger = undefined;
      desiredProgress = { state: 3, value: 0 };
      flushProgress();
    };

    const showHidden = () => {
      clearProgressTimer();
      linger = undefined;
      desiredProgress = { state: 0, value: 0 };
      flushProgress();
    };

    const showIdle = () => {
      // A finished or failed turn keeps its final state visible briefly.
      if (linger !== undefined) {
        return;
      }

      showHidden();
    };

    const showFinal = (
      kind: "done" | "error",
      state: ProgressState,
      delay: number,
    ) => {
      clearProgressTimer();
      linger = kind;
      desiredProgress = { state, value: 100 };
      flushProgress();
      progressTimer = setTimeout(() => {
        progressTimer = undefined;
        // clearProgressTimer cancels this callback, so the linger cannot change
        // before it fires.
        showHidden();
      }, delay);
    };

    const showDone = () => showFinal("done", 1, DONE_LINGER_MS);
    const showError = () => showFinal("error", 2, ERROR_LINGER_MS);

    const isActive = (sessionId: string) => sessionId === currentSessionId;

    const whenActive =
      <Event extends { data: { sessionID: string } }>(
        action: (event: NoInfer<Event>) => void,
      ) =>
      (event: Event) => {
        if (isActive(event.data.sessionID)) {
          action(event);
        }
      };

    const sync = () => {
      // The poll outlives the renderer by design; skip work once it is gone.
      if (renderer.isDestroyed) {
        return;
      }

      const nextSessionId = activeSessionId();
      const changed = nextSessionId !== currentSessionId;
      currentSessionId = nextSessionId;

      if (changed && isProgressEnabled) {
        clearProgressTimer();
        linger = undefined;
        const isRunning =
          nextSessionId !== undefined &&
          data.session.status(nextSessionId) === "running";
        desiredProgress = { state: isRunning ? 3 : 0, value: 0 };
      }

      if (isCwdEnabled) {
        flushCwd(activeDirectory(currentSessionId));
      }

      if (isProgressEnabled) {
        flushProgress();
      }
    };

    const progressStops = isProgressEnabled
      ? [
          data.on(
            "session.status",
            whenActive((event) => {
              if (event.data.status.type === "idle") {
                showIdle();
              } else {
                showBusy();
              }
            }),
          ),
          data.on("session.idle", whenActive(showIdle)),
          data.on("session.execution.started", whenActive(showBusy)),
          data.on("session.execution.succeeded", whenActive(showDone)),
          data.on("session.execution.failed", whenActive(showError)),
          data.on("session.execution.interrupted", whenActive(showHidden)),
        ]
      : [];

    const cwdStops = isCwdEnabled
      ? [
          data.on(
            "session.moved",
            whenActive((event) => {
              flushCwd(sanitizeDirectory(event.data.location.directory));
            }),
          ),
        ]
      : [];

    const stops = [...progressStops, ...cwdStops];

    // Teardown reset. It must reach the terminal even while the renderer is
    // suspended, otherwise the progress indicator stays visible after unload.
    const resetProgress = () => {
      if (!isProgressEnabled) {
        return;
      }

      clearProgressTimer();
      const sequence = progressSequence(0, 0);
      if (write(sequence, true)) {
        sentProgress = sequence;
      }
    };

    renderer.once("destroy", resetProgress);

    sync();
    const poll = setInterval(sync, SYNC_INTERVAL_MS);

    return () => {
      clearInterval(poll);
      for (const stop of stops.splice(0)) {
        stop();
      }

      renderer.off("destroy", resetProgress);
      resetProgress();
    };
  },
});
