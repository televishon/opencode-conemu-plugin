# opencode-conemu-plugin

A TUI-only plugin for [OpenCode](https://opencode.ai) that reports the active session's work state and working directory through the ConEmu OSC 9 extensions implemented by Windows Terminal and ConEmu.

It has no server part, adds no commands, and does not change the OpenCode interface. Its only job is to send two terminal control sequences:

- `OSC 9;4` for progress in the terminal tab/taskbar.
- `OSC 9;9` for the working directory used when duplicating a tab or pane.

Install it through your terminal:

```sh
opencode plugin add @televishon/opencode-conemu-plugin
```

## Requirements

- Windows 10 or Windows 11.
- OpenCode 2.x with TUI plugin support.
- One of:
  - Windows Terminal 1.6 or later.
  - ConEmu with ANSI X3.64 enabled (`ConEmuANSI=ON`).

The plugin detects these terminals automatically. It emits nothing in other terminals, where `OSC 9;4` or `OSC 9;9` may be interpreted as a desktop notification.

## Configuration

Options use the object form in `cli.json`:

```json
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": [
    {
      "package": "@televishon/opencode-conemu-plugin",
      "options": {
        "progress": true,
        "cwd": true,
        "terminal": "auto"
      }
    }
  ]
}
```

| Option     | Type                            | Default  | Description                                                                                      |
| ---------- | ------------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `progress` | `boolean`                       | `true`   | Enable `OSC 9;4` progress reporting.                                                             |
| `cwd`      | `boolean`                       | `true`   | Enable `OSC 9;9` working-directory reporting.                                                    |
| `terminal` | `"auto" \| "always" \| "never"` | `"auto"` | `auto` detects Windows Terminal and ConEmu; `always` forces output; `never` disables the plugin. |

Use `terminal: "always"` only if detection fails. Terminals that do not implement the ConEmu subcommands may show `OSC 9` payloads as notifications.

## Behavior and limitations

- There is no numeric percentage. OpenCode does not expose a reliable total for a turn, so the plugin uses the indeterminate progress state while a session is busy.
- A finished or failed turn keeps its final state visible for two to three seconds before the indicator clears.
- Only the session in the current route is reported. Switching tabs updates the indicator and working directory within about 500 ms.
- `OSC 9;9` requires a Windows path. If OpenCode runs in WSL or Cygwin and reports a POSIX path, the directory update is skipped.
- In `auto` mode the plugin requires `WT_SESSION` (Windows Terminal) or `ConEmuANSI=ON` (ConEmu) and stays silent in other terminals, where `OSC 9` may be shown as a desktop notification.
- The plugin writes only when `stdout` is a TTY, the OpenTUI renderer is alive and not suspended, and the renderer is not in `capture-stdout` mode. OpenCode uses passthrough mode, so writes reach the terminal directly.
- The progress indicator is cleared when the plugin is unloaded or the renderer is destroyed, even if the renderer is suspended at that moment.
- The plugin does not set the terminal title or print text.
