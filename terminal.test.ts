/// <reference types="bun" />
import { afterEach, describe, expect, test } from "bun:test";
import {
  cwdSequence,
  firstDirectory,
  isWindowsPath,
  parseTerminalMode,
  progressSequence,
  sanitizeDirectory,
  terminalSupported,
  unwrapQuotes,
} from "./terminal.ts";

const BEL = "\u{7}";
const OSC_PROGRESS_CLEAR = `\u{1B}]9;4;0;0${BEL}`;
const OSC_PROGRESS_BUSY = `\u{1B}]9;4;3;0${BEL}`;
const OSC_PROGRESS_DONE = `\u{1B}]9;4;1;100${BEL}`;

describe("progressSequence", () => {
  test("encodes the state and a clamped, rounded value", () => {
    expect(progressSequence(0, 0)).toBe(OSC_PROGRESS_CLEAR);
    expect(progressSequence(3, 0)).toBe(OSC_PROGRESS_BUSY);
    expect(progressSequence(1, 100)).toBe(OSC_PROGRESS_DONE);
    expect(progressSequence(2, -10)).toBe(`\u{1B}]9;4;2;0${BEL}`);
    expect(progressSequence(3, 150)).toBe(`\u{1B}]9;4;3;100${BEL}`);
    expect(progressSequence(3, 49.4)).toBe(`\u{1B}]9;4;3;49${BEL}`);
    expect(progressSequence(3, 49.6)).toBe(`\u{1B}]9;4;3;50${BEL}`);
  });
});

test("cwdSequence emits OSC 9;9 with the given path", () => {
  expect(cwdSequence("C:\\src")).toBe(`\u{1B}]9;9;C:\\src${BEL}`);
});

describe("unwrapQuotes", () => {
  test("only strips a matching pair of quotes", () => {
    expect(unwrapQuotes("")).toBe("");
    expect(unwrapQuotes('"')).toBe('"');
    expect(unwrapQuotes('"C:\\x"')).toBe("C:\\x");
    expect(unwrapQuotes("C:\\x")).toBe("C:\\x");
    expect(unwrapQuotes('"C:\\x')).toBe('"C:\\x');
  });
});

describe("sanitizeDirectory", () => {
  test("rejects non-strings and empty results", () => {
    expect(sanitizeDirectory(undefined)).toBeUndefined();
    expect(sanitizeDirectory(42)).toBeUndefined();
    expect(sanitizeDirectory('""')).toBeUndefined();
    expect(sanitizeDirectory("\u0001 \u0002")).toBeUndefined();
  });

  test("strips control characters, spaces and wrapping quotes", () => {
    expect(sanitizeDirectory("  C:\\src  ")).toBe("C:\\src");
    expect(sanitizeDirectory(' "C:\\src" ')).toBe("C:\\src");
    expect(sanitizeDirectory("\u001B]0;title\u0007")).toBe("]0;title");
  });
});

describe("firstDirectory", () => {
  test("returns the first usable candidate", () => {
    expect(firstDirectory("", "D:\\a")).toBe("D:\\a");
    expect(firstDirectory("\u0001", "D:\\b")).toBe("D:\\b");
    expect(firstDirectory("D:\\a", "D:\\b")).toBe("D:\\a");
    expect(firstDirectory(undefined, "\u0002")).toBeUndefined();
  });
});

describe("isWindowsPath", () => {
  test("accepts drive and UNC paths only", () => {
    expect(isWindowsPath("C:\\")).toBe(true);
    expect(isWindowsPath("c:/src")).toBe(true);
    expect(isWindowsPath("\\\\server\\share")).toBe(true);
    expect(isWindowsPath("/home/x")).toBe(false);
    expect(isWindowsPath("C:")).toBe(false);
    expect(isWindowsPath("C:relative")).toBe(false);
    expect(isWindowsPath("\\\\")).toBe(false);
  });
});

describe("parseTerminalMode", () => {
  test("keeps known modes and defaults to auto", () => {
    expect(parseTerminalMode("always")).toBe("always");
    expect(parseTerminalMode("never")).toBe("never");
    expect(parseTerminalMode("auto")).toBe("auto");
    expect(parseTerminalMode(undefined)).toBe("auto");
    expect(parseTerminalMode("ALWAYS")).toBe("auto");
    expect(parseTerminalMode(1)).toBe("auto");
  });
});

describe("terminalSupported", () => {
  const saved = {
    wt: process.env["WT_SESSION"],
    conemu: process.env["ConEmuANSI"],
  };

  afterEach(() => {
    delete process.env["WT_SESSION"];
    delete process.env["ConEmuANSI"];
    if (saved.wt !== undefined) {
      process.env["WT_SESSION"] = saved.wt;
    }
    if (saved.conemu !== undefined) {
      process.env["ConEmuANSI"] = saved.conemu;
    }
  });

  test("never disables and always forces", () => {
    expect(terminalSupported("never")).toBe(false);
    expect(terminalSupported("always")).toBe(true);
  });

  test("auto requires Windows Terminal or ConEmu markers", () => {
    delete process.env["WT_SESSION"];
    delete process.env["ConEmuANSI"];
    expect(terminalSupported("auto")).toBe(false);

    process.env["WT_SESSION"] = "";
    expect(terminalSupported("auto")).toBe(false);

    process.env["WT_SESSION"] = "session";
    expect(terminalSupported("auto")).toBe(true);

    delete process.env["WT_SESSION"];
    process.env["ConEmuANSI"] = " on ";
    expect(terminalSupported("auto")).toBe(true);

    process.env["ConEmuANSI"] = "OFF";
    expect(terminalSupported("auto")).toBe(false);
  });
});
