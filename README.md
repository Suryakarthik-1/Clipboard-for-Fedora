# Clipman for Fedora

![Clipman demo: open history, search for a clip, click to copy, and press Ctrl+V to paste](docs/screenshots/demo.gif)

[Download the MP4 demo](docs/screenshots/demo.mp4)

Press **Super+V** to search and reuse recent clipboard text. Clipman is a GNOME Shell extension for **GNOME Shell 51 on Wayland**, tested on Fedora. It does not need a Python daemon, systemd service, input injection or `wl-clipboard`.

<details>
<summary>See static screenshots</summary>

![Clipman history showing pinned and recent clipboard clips](docs/screenshots/history.png)

![Clipman search showing one matching clipboard clip](docs/screenshots/search.png)

</details>

## Install

Download the ready-to-install extension ZIP from [**Clipman v1.0.0**](https://github.com/Suryakarthik-1/Clipboard-for-Fedora/releases/tag/v1.0.0). No build tools or system-wide installation are needed.

Follow the [step-by-step installation guide](docs/INSTALL.md) to check compatibility, install, sign out and back in, enable Clipman, and test `Super+V`. It also covers upgrades from the Python version, shortcut conflicts, and uninstalling.

## Controls

| Button or key | Action |
|---|---|
| Super+V / Escape | Toggle / close the panel |
| Type / ↑ ↓ | Search full text / move selection |
| Enter / click an item | Restore the text to the clipboard and close |
| Pin button / Ctrl+P | Pin or unpin a clip |
| Trash button / Ctrl+Delete | Delete a clip |
| Pause button | Stop recording until you resume; existing history stays available |

## Clipboard privacy

Clipman records **new plain-text copies while enabled and unpaused**. Text stays on your device in a plaintext history file under `$XDG_DATA_HOME/clipman-shell/` (default `~/.local/share/clipman-shell/`), with owner-only filesystem permissions. It is not encrypted. The extension skips known secret MIME hints and does not record while the session is locked. Hints are not a guarantee: **pause before copying passwords, tokens or other sensitive text**. Pausing does not erase history or clear the OS clipboard. To erase all saved history, disable Clipman and remove `history.json` from that folder before re-enabling it.

The history holds up to 50 entries, with a 16 KiB limit per clip. When full, it evicts the oldest unpinned entry; if all entries are pinned, new copies aren't saved. Images, X11 support, and automatic paste are outside this version's scope.

## Development

- `extension/extension.js` — selection-change handling, shortcut, and native Shell dialog.
- `extension/history.js` — bounded history, deduplication, pinning, deletion, and search.
- `extension/storage.js` — local JSON persistence with atomic replacement.

```bash
make test        # Node.js 22+, GJS and glib-compile-schemas
make shell-test  # GNOME Shell 51 test tool; separate D-Bus session and headless compositor
make pack        # create the installable ZIP under dist/
```

The Shell smoke test installs the ZIP into a disposable profile and exercises the real GNOME shortcut and clipboard APIs without installing into your live session. Disable Clipman with `gnome-extensions disable clipman@suryakarthik-1.github.io`.
