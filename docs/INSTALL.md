# Install Clipman v1.0.0

Clipman is a user-installed GNOME Shell extension. This release is for **GNOME Shell 51 on Wayland** and was tested on Fedora with GNOME Shell 51.1. KDE, X11, and other GNOME Shell versions are not supported by this release. You do not need Python, Node.js, `make`, or `sudo` to install the release ZIP.

## 1. Check your desktop

Open Terminal in the GNOME session where you want to use Clipman:

```bash
gnome-shell --version
printf 'Session type: %s\n' "$XDG_SESSION_TYPE"
```

Look for `GNOME Shell 51.x` and `Session type: wayland`. If you're upgrading from the old Python app, quit it and, **if you installed its user service**, run `systemctl --user disable --now clipman.service`. Remove the old Clipman shortcut under **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**. Existing SQLite history is not imported or deleted.

## 2. Download and install the extension ZIP

On the [v1.0.0 release page](https://github.com/Suryakarthik-1/Clipboard-for-Fedora/releases/tag/v1.0.0), download **`clipman@suryakarthik-1.github.io.shell-extension.zip`** from **Assets**. Do not use GitHub's automatically generated **Source code (zip)**. Keep the extension ZIP intact.

If you saved it to Downloads, run:

```bash
cd "$(xdg-user-dir DOWNLOAD)"
gnome-extensions install './clipman@suryakarthik-1.github.io.shell-extension.zip'
```

If you saved it elsewhere, pass its full path to `gnome-extensions install`. For an update to an existing Clipman extension, use `gnome-extensions install --force` with the same ZIP, then sign out and back in. If you downloaded `SHA256SUMS`, save it next to the ZIP and run `sha256sum -c SHA256SUMS`; expect `OK`.

## 3. Enable Clipman

**Save your work, sign out of GNOME, then sign back in.** Locking and unlocking isn't enough: the running Wayland session may not discover a newly installed extension until the next login.

```bash
gnome-extensions enable clipman@suryakarthik-1.github.io
gnome-extensions info clipman@suryakarthik-1.github.io
```

Look for `Enabled: Yes` and `State: ACTIVE`. You can also turn on **Clipman** in GNOME's **Extensions** app. Enabling Clipman starts local history recording unless it is paused. History is stored as unencrypted text on your device; pause before copying sensitive information. See the [privacy notes](../README.md#clipboard-privacy).

## 4. Try it

1. Open a text editor and copy a short line with `Ctrl+C` **after** enabling Clipman.
2. Press `Super+V` (the Windows or logo key plus V), then click the clip or press `Enter` to copy it back to the system clipboard.
3. Press `Ctrl+V` in the editor to paste it. Clipman does not paste automatically.

## 5. Troubleshoot or uninstall

- **`Super+V` does nothing:** Check the state with `gnome-extensions info` above. If GNOME says the extension doesn't exist, sign out and back in, then re-run the enable command. If user extensions are switched off globally, turn them on in the Extensions app.
- **`Super+V` opens GNOME notifications or another app:** Reassign the conflicting shortcut in GNOME Keyboard settings, or set Clipman to `Super+Shift+V`:

  ```bash
  gsettings --schemadir "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/clipman@suryakarthik-1.github.io/schemas" \
    set org.gnome.shell.extensions.clipman clipman-toggle "['<Super><Shift>v']"
  ```

- **The panel is empty:** Resume recording if paused, then copy plain text in another app. Clips copied before enablement are not imported.
- **Remove Clipman:** Run `gnome-extensions disable clipman@suryakarthik-1.github.io` and then `gnome-extensions uninstall clipman@suryakarthik-1.github.io`. This leaves your saved history in `${XDG_DATA_HOME:-$HOME/.local/share}/clipman-shell/history.json`. Delete that file separately only if you want to erase it.
