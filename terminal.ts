import process from "node:process";

// Pure helpers for the ConEmu OSC 9 extensions: sequence encoding, directory
// sanitization and terminal detection.

export type TerminalMode = "auto" | "always" | "never";
export type ProgressState = 0 | 1 | 2 | 3;

const BEL = "\u{7}";

export function progressSequence(state: ProgressState, value: number) {
  const progress = Math.max(0, Math.min(100, Math.round(value)));
  return `\u{1B}]9;4;${state};${progress}${BEL}`;
}

export function cwdSequence(directory: string) {
  return `\u{1B}]9;9;${directory}${BEL}`;
}

export function unwrapQuotes(value: string) {
  return value.length < 2 || !value.startsWith('"') || !value.endsWith('"')
    ? value
    : value.slice(1, -1);
}

export function sanitizeDirectory(value: unknown) {
  // Host-provided strings end up inside an OSC sequence, so the runtime check
  // stays even though the client types already say `string`.
  if (typeof value !== "string") {
    return undefined;
  }

  const clean = value.replaceAll(/\p{Control}/gv, "").trim();
  const unquoted = unwrapQuotes(clean).trim();
  return unquoted === "" ? undefined : unquoted;
}

// Returns the first candidate that survives sanitization, so an empty or
// control-only value does not shadow a usable fallback.
export function firstDirectory(...candidates: Array<string | undefined>) {
  for (const candidate of candidates) {
    const directory = sanitizeDirectory(candidate);
    if (directory !== undefined) {
      return directory;
    }
  }

  return undefined;
}

export function isWindowsPath(value: string) {
  // Windows Terminal requires a Windows path for OSC 9;9.
  return /^[a-z]:[\/\\]/iu.test(value) || /^\\\\[^\\]/u.test(value);
}

export function parseTerminalMode(value: unknown): TerminalMode {
  return value === "always" || value === "never" ? value : "auto";
}

export function terminalSupported(mode: TerminalMode) {
  if (mode === "never") {
    return false;
  }

  if (mode === "always") {
    return true;
  }

  const { env } = process;
  return (
    (env["WT_SESSION"] ?? "") !== "" ||
    (env["ConEmuANSI"] ?? "").trim().toUpperCase() === "ON"
  );
}
