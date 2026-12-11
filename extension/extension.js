import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import {History, MAX_CLIP_BYTES, isPrivateMime} from './history.js';
import {Storage} from './storage.js';

const KEYBINDING = 'clipman-toggle';
const TEXT_MIMES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain'];

export default class Clipman extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._storage = new Storage();
        this._read = null;
        this._loadFailed = false;
        this._saveFailed = false;
        try {
            this._history = new History(this._storage.load());
        } catch {
            // An unreadable file stays intact. The UI makes this session's memory-only mode visible.
            this._loadFailed = true;
            this._history = new History();
        }
        this._createDialog();
        this._selection = global.display.get_selection();
        this._selectionId = this._selection.connect('owner-changed',
            (_selection, type, source) => this._onOwnerChanged(type, source));
        this._settingsId = this._settings.connect('changed::paused', () => {
            this._cancelRead();
            this._updateStatus();
        });
        this._modeId = Main.sessionMode.connect('updated', () => {
            if (Main.sessionMode.isLocked) {
                this._cancelRead();
                this._dialog.close();
            }
        });
        Main.wm.addKeybinding(KEYBINDING, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._toggle());
    }

    disable() {
        Main.wm.removeKeybinding(KEYBINDING);
        this._cancelRead();
        if (this._selectionId)
            this._selection.disconnect(this._selectionId);
        if (this._settingsId)
            this._settings.disconnect(this._settingsId);
        if (this._modeId)
            Main.sessionMode.disconnect(this._modeId);
        this._selectionId = this._settingsId = this._modeId = 0;
        this._dialog?.close();
        this._dialog?.destroy();
        this._dialog = this._settings = this._selection = this._storage = this._history = null;
        this._search = this._scroll = this._results = this._status = this._pauseButton = null;
        this._rows = this._matches = null;
    }

    _cancelRead() {
        this._read?.cancel();
        this._read = null;
    }

    _onOwnerChanged(type, source) {
        if (type !== Meta.SelectionType.SELECTION_CLIPBOARD)
            return;
        // A newer clipboard owner, pause or lock invalidates any pending transfer.
        this._cancelRead();
        // A cached owner can lack the original privacy MIME or contain text from before enable.
        if (!source || source instanceof Meta.SelectionSourceMemory)
            return;
        this._captureOffer(type, source);
    }

    _captureOffer(type, source) {
        if (this._settings.get_boolean('paused') || Main.sessionMode.isLocked)
            return;
        const formats = source.get_mimetypes();
        if (formats.some(isPrivateMime))
            return;
        const mime = TEXT_MIMES.find(candidate => formats.includes(candidate));
        if (!mime)
            return;

        const read = new Gio.Cancellable();
        this._read = read;
        const output = Gio.MemoryOutputStream.new_resizable();
        // Read at most one byte past the cap, so a huge selection is not loaded into GNOME Shell.
        this._selection.transfer_async(type, mime, MAX_CLIP_BYTES + 1, output, read, (selection, result) => {
            let bytes;
            try {
                selection.transfer_finish(result);
                output.close(null);
                bytes = output.steal_as_bytes().get_data();
            } catch {
                // The source app can disappear mid-transfer. Do not log clipboard details.
            }
            if (this._read !== read)
                return;
            this._read = null;
            if (!bytes || bytes.length > MAX_CLIP_BYTES)
                return;
            let text;
            try {
                text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
            } catch {
                return;
            }
            if (this._history.record(text))
                this._changed();
        });
    }

    _changed() {
        if (!this._loadFailed) {
            try {
                this._storage.save(this._history.entries);
                this._saveFailed = false;
            } catch {
                this._saveFailed = true;
            }
        }
        if (this._dialog.state !== ModalDialog.State.CLOSED)
            this._render();
    }

    _createDialog() {
        this._dialog = new ModalDialog.ModalDialog({
            actionMode: Shell.ActionMode.POPUP,
            destroyOnClose: false,
            shouldFadeIn: false,
            shouldFadeOut: false,
        });
        const content = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clipman-content'});
        this._dialog.contentLayout.add_child(content);
        content.add_child(new St.Label({text: 'Clipboard history', style_class: 'clipman-title'}));
        this._status = new St.Label();
        content.add_child(this._status);
        this._search = new St.Entry({hint_text: 'Search clipboard history',
            accessible_name: 'Search clipboard history', can_focus: true, x_expand: true});
        content.add_child(this._search);
        this._scroll = new St.ScrollView({style_class: 'clipman-scroll', overlay_scrollbars: true});
        this._scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        content.add_child(this._scroll);
        this._results = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clipman-results'});
        this._scroll.set_child(this._results);
        content.add_child(new St.Label({text: '↑ ↓ Select  ·  Enter Copy  ·  Ctrl+P Pin  ·  Ctrl+Delete Remove'}));
        this._pauseButton = this._dialog.addButton({label: 'Pause recording', action: () => {
            this._settings.set_boolean('paused', !this._settings.get_boolean('paused'));
        }});
        this._dialog.addButton({label: 'Close', key: Clutter.KEY_Escape, action: () => this._dialog.close()});
        this._dialog.setInitialKeyFocus(this._search);
        this._search.clutter_text.connect('text-changed', () => {
            this._selected = 0;
            this._render();
        });
        this._search.clutter_text.connect('activate', () => {
            const item = this._matches[this._selected];
            if (item)
                this._restore(item);
        });
        // Claim list shortcuts before the search widget handles editing keys like Ctrl+Delete.
        this._dialog.connect('captured-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.KEY_PRESS &&
                this._search.contains(global.stage.key_focus))
                return this._keyPress(event);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _toggle() {
        if (Main.sessionMode.isLocked)
            return;
        if (this._dialog.state !== ModalDialog.State.CLOSED) {
            this._dialog.close();
            return;
        }
        this._selected = 0;
        this._search.set_text('');
        this._render();
        this._scroll.vadjustment.value = 0;
        if (this._dialog.open())
            this._search.clutter_text.grab_key_focus();
    }

    _updateStatus() {
        const paused = this._settings.get_boolean('paused');
        this._pauseButton.label = paused ? 'Resume recording' : 'Pause recording';
        let text = paused ? 'Recording paused' : 'Recording local text';
        if (this._loadFailed || this._saveFailed)
            text += ' · History cannot be saved';
        this._status.set_text(text);
    }

    _render() {
        this._updateStatus();
        this._matches = this._history.search(this._search.get_text());
        this._results.destroy_all_children();
        this._rows = [];
        if (!this._matches.length) {
            const text = this._search.get_text().trim() ? 'No matches' : 'Copy some text to get started';
            this._results.add_child(new St.Label({text}));
        }
        for (const item of this._matches) {
            const compact = item.text.replace(/\s+/g, ' ').trim();
            const preview = Array.from(compact).slice(0, 58).join('');
            const label = `${item.pinned ? '★ ' : ''}${preview}${preview.length < compact.length ? '…' : ''}`;
            const row = new St.Button({label, style_class: 'clipman-row', can_focus: true, x_expand: true});
            row.connect('clicked', () => this._restore(item));
            this._results.add_child(row);
            this._rows.push(row);
        }
        this._select(this._selected);
    }

    _select(index, scroll = false) {
        this._rows[this._selected]?.remove_style_pseudo_class('selected');
        this._selected = Math.max(0, Math.min(index, this._rows.length - 1));
        const row = this._rows[this._selected];
        row?.add_style_pseudo_class('selected');
        if (scroll && row) {
            const {y1, y2} = row.get_allocation_box();
            this._scroll.vadjustment.clamp_page(y1, y2);
        }
    }

    _restore(item) {
        this._dialog.close();
        // Shell-owned clipboard writes are ignored by the watcher, so promote here.
        if (!this._settings.get_boolean('paused') && this._history.record(item.text))
            this._changed();
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, item.text);
    }

    _keyPress(event) {
        const key = event.get_key_symbol();
        const ctrl = Boolean(event.get_state() & Clutter.ModifierType.CONTROL_MASK);
        const item = this._matches[this._selected];
        if (key === Clutter.KEY_Up || key === Clutter.KEY_Down) {
            this._select(this._selected + (key === Clutter.KEY_Up ? -1 : 1), true);
        } else if (ctrl && (key === Clutter.KEY_p || key === Clutter.KEY_Delete)) {
            if (item && (key === Clutter.KEY_p ? this._history.togglePin(item.text) : this._history.remove(item.text)))
                this._changed();
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }
}
