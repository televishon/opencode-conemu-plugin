/// <reference types="bun" />
import { describe, expect, mock, test } from "bun:test";

mock.module("@opencode/plugin/tui", () => ({
  Plugin: { define: (definition: unknown) => definition },
}));

const { default: plugin } = await import("./tui.ts");

const BEL = "\u{7}";
const OSC_PROGRESS_CLEAR = `\u{1B}]9;4;0;0${BEL}`;
const OSC_PROGRESS_BUSY = `\u{1B}]9;4;3;0${BEL}`;
const OSC_PROGRESS_DONE = `\u{1B}]9;4;1;100${BEL}`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface HarnessOptions {
  readonly sessionDirectory?: string;
  readonly contextDirectory?: string;
  readonly defaultDirectory?: string;
  readonly externalOutputMode?: string;
  readonly progress?: boolean;
  readonly cwd?: boolean;
  readonly terminal?: string;
  readonly isTTY?: boolean;
}

// Replaces stdout so OSC writes can be asserted, and fakes the host context.
function createHarness(options: HarnessOptions) {
  const writes: string[] = [];
  const handlers = new Map<string, (event: { data: any }) => void>();
  const state = {
    sessionId: "s1" as string | undefined,
    directories: { s1: options.sessionDirectory } as Record<
      string,
      string | undefined
    >,
    statusCalls: 0,
  };

  const originalWrite = process.stdout.write.bind(process.stdout);
  const originalIsTTY = process.stdout.isTTY;
  Object.defineProperty(process.stdout, "isTTY", {
    value: options.isTTY ?? true,
    configurable: true,
  });
  (process.stdout as { write: unknown }).write = (chunk: string) => {
    writes.push(String(chunk));
    return true;
  };

  const renderer = {
    externalOutputMode: options.externalOutputMode ?? "passthrough",
    isDestroyed: false,
    controlState: "normal",
    once: () => {},
    off: () => {},
  };

  const context = {
    options: {
      progress: options.progress ?? true,
      cwd: options.cwd ?? true,
      terminal: options.terminal ?? "always",
    },
    location:
      options.contextDirectory === undefined
        ? undefined
        : { directory: options.contextDirectory },
    renderer,
    ui: {
      router: {
        current: () =>
          state.sessionId === undefined
            ? { type: "home" }
            : { type: "session", sessionID: state.sessionId },
      },
    },
    data: {
      on: (type: string, handler: (event: { data: any }) => void) => {
        handlers.set(type, handler);
        return () => handlers.delete(type);
      },
      session: {
        get: (id: string) => ({
          location: { directory: state.directories[id] },
        }),
        status: () => {
          state.statusCalls += 1;
          return "idle";
        },
      },
      location: {
        default: () => ({ directory: options.defaultDirectory }),
      },
    },
  } as unknown as Parameters<typeof plugin.setup>[0];

  return {
    writes,
    handlers,
    state,
    renderer,
    context,
    restore() {
      (process.stdout as { write: unknown }).write = originalWrite;
      Object.defineProperty(process.stdout, "isTTY", {
        value: originalIsTTY,
        configurable: true,
      });
    },
  };
}

// The plugin cleans up synchronously; the definition allows async, so narrow it.
const start = (h: ReturnType<typeof createHarness>) =>
  plugin.setup(h.context) as (() => void) | undefined;

describe("setup guards", () => {
  test("does nothing without a TTY", () => {
    const h = createHarness({ sessionDirectory: "D:\\x", isTTY: false });
    try {
      expect(start(h)).toBeUndefined();
      expect(h.writes).toEqual([]);
    } finally {
      h.restore();
    }
  });

  test("does nothing when the terminal is disabled", () => {
    const h = createHarness({ sessionDirectory: "D:\\x", terminal: "never" });
    try {
      expect(start(h)).toBeUndefined();
      expect(h.writes).toEqual([]);
    } finally {
      h.restore();
    }
  });

  test("does nothing when both options are disabled", () => {
    const h = createHarness({
      sessionDirectory: "D:\\x",
      progress: false,
      cwd: false,
    });
    try {
      expect(start(h)).toBeUndefined();
      expect(h.writes).toEqual([]);
    } finally {
      h.restore();
    }
  });
});

test("control-only session directory does not shadow the context fallback", () => {
  const h = createHarness({
    sessionDirectory: "\u0001\u0002",
    contextDirectory: "D:\\ctx\\project",
    defaultDirectory: "D:\\default",
  });
  const cleanup = start(h);
  try {
    expect(h.writes).toContain(`\u{1B}]9;9;D:\\ctx\\project${BEL}`);
  } finally {
    cleanup?.();
    h.restore();
  }
});

test("global default is used when cheaper candidates are unusable", () => {
  const h = createHarness({
    sessionDirectory: "",
    defaultDirectory: "D:\\default\\project",
  });
  const cleanup = start(h);
  try {
    expect(h.writes).toContain(`\u{1B}]9;9;D:\\default\\project${BEL}`);
  } finally {
    cleanup?.();
    h.restore();
  }
});

test("teardown clears progress while the renderer is suspended", () => {
  const h = createHarness({ sessionDirectory: "D:\\x" });
  const cleanup = start(h);
  h.renderer.controlState = "explicit_suspended";
  h.writes.length = 0;
  try {
    cleanup?.();
    expect(h.writes).toContain(OSC_PROGRESS_CLEAR);
  } finally {
    h.restore();
  }
});

test("teardown never writes in capture-stdout mode", () => {
  const h = createHarness({
    sessionDirectory: "D:\\x",
    externalOutputMode: "capture-stdout",
  });
  const cleanup = start(h);
  h.renderer.controlState = "explicit_suspended";
  h.writes.length = 0;
  try {
    cleanup?.();
    expect(h.writes).toEqual([]);
  } finally {
    h.restore();
  }
});

test("session events only reach the active session", () => {
  const h = createHarness({ sessionDirectory: "D:\\x" });
  const cleanup = start(h);
  try {
    const started = h.handlers.get("session.execution.started");
    expect(started).toBeDefined();

    h.writes.length = 0;
    started?.({ data: { sessionID: "other" } });
    expect(h.writes).toEqual([]);

    started?.({ data: { sessionID: "s1" } });
    expect(h.writes).toContain(OSC_PROGRESS_BUSY);
  } finally {
    cleanup?.();
    h.restore();
  }
});

test("done state lingers before returning to hidden", async () => {
  const h = createHarness({ sessionDirectory: "D:\\x", cwd: false });
  const cleanup = start(h);
  try {
    h.writes.length = 0;
    h.handlers.get("session.execution.succeeded")?.({
      data: { sessionID: "s1" },
    });
    expect(h.writes).toContain(OSC_PROGRESS_DONE);

    await sleep(2300);
    expect(h.writes).toContain(OSC_PROGRESS_CLEAR);
  } finally {
    cleanup?.();
    h.restore();
  }
});

test("cwd-only mode skips all progress bookkeeping", async () => {
  const h = createHarness({ sessionDirectory: "D:\\a", progress: false });
  const cleanup = start(h);
  try {
    expect(h.state.statusCalls).toBe(0);

    h.state.sessionId = "s2";
    h.state.directories["s2"] = "D:\\b";
    h.writes.length = 0;
    await sleep(650);

    expect(h.state.statusCalls).toBe(0);
    expect(h.writes.some((write) => write.includes("]9;4;"))).toBe(false);
    expect(h.writes).toContain(`\u{1B}]9;9;D:\\b${BEL}`);
  } finally {
    cleanup?.();
    h.restore();
  }
});

test("poll stops doing work once the renderer is destroyed", async () => {
  const h = createHarness({ sessionDirectory: "D:\\x" });
  const cleanup = start(h);
  try {
    h.renderer.isDestroyed = true;
    const statusCalls = h.state.statusCalls;
    h.writes.length = 0;

    h.state.sessionId = "s2";
    h.state.directories["s2"] = "D:\\b";
    await sleep(650);

    expect(h.state.statusCalls).toBe(statusCalls);
    expect(h.writes).toEqual([]);
  } finally {
    cleanup?.();
    h.restore();
  }
});
