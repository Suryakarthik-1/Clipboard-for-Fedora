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
        this._search = this._scroll = this._results = this._status = this._summary = this._pauseButton = null;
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
        const header = new St.BoxLayout({style_class: 'clipman-header'});
        header.add_child(new St.Icon({icon_name: 'edit-paste-symbolic', style_class: 'clipman-mark',
            y_align: Clutter.ActorAlign.CENTER}));
        header.add_child(new St.Label({text: 'Clipboard history', style_class: 'clipman-title',
            x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        this._status = new St.Label({style_class: 'clipman-status', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._status);
        this._pauseButton = this._iconButton('media-playback-pause-symbolic', 'Pause recording', () => {
            this._settings.set_boolean('paused', !this._settings.get_boolean('paused'));
        });
        header.add_child(this._pauseButton);
        header.add_child(this._iconButton('window-close-symbolic', 'Close clipboard history', () => this._dialog.close()));
        content.add_child(header);
        this._search = new St.Entry({hint_text: 'Search clips…', style_class: 'clipman-search',
            accessible_name: 'Search clipboard history', can_focus: true, x_expand: true,
            primary_icon: new St.Icon({icon_name: 'system-search-symbolic', style_class: 'clipman-icon'})});
        content.add_child(this._search);
        this._summary = new St.Label({style_class: 'clipman-summary'});
        content.add_child(this._summary);
        this._scroll = new St.ScrollView({style_class: 'clipman-scroll', overlay_scrollbars: true});
        this._scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        content.add_child(this._scroll);
        this._results = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clipman-results'});
        this._scroll.set_child(this._results);
        const footer = new St.BoxLayout({style_class: 'clipman-footer'});
        for (const [keys, verb] of [['↑ ↓', 'Select'], ['Enter', 'Copy'], ['Esc', 'Close']]) {
            footer.add_child(new St.Label({text: keys, style_class: 'clipman-key'}));
            footer.add_child(new St.Label({text: verb, style_class: 'clipman-hint', y_align: Clutter.ActorAlign.CENTER}));
        }
        footer.add_child(new St.Label({text: 'Ctrl+V to paste', style_class: 'clipman-paste-hint',
            x_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER}));
        content.add_child(footer);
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
            if (event.type() !== Clutter.EventType.KEY_PRESS)
                return Clutter.EVENT_PROPAGATE;
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._dialog.close();
                return Clutter.EVENT_STOP;
            }
            if (this._search.contains(global.stage.key_focus))
                return this._keyPress(event);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _iconButton(iconName, name, action) {
        const button = new St.Button({style_class: 'clipman-icon-button', accessible_name: name, can_focus: true,
            child: new St.Icon({icon_name: iconName, style_class: 'clipman-icon'})});
        button.connect('clicked', action);
        return button;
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
        this._pauseButton.accessible_name = paused ? 'Resume recording' : 'Pause recording';
        this._pauseButton.child.icon_name = paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic';
        const unsaved = this._loadFailed || this._saveFailed;
        this._status.set_text(unsaved ? 'Not saving' : paused ? 'Paused' : 'Recording');
        this._status.set_style_pseudo_class(paused || unsaved ? 'warning' : null);
    }

    _render() {
        this._updateStatus();
        const query = this._search.get_text();
        const searching = Boolean(query.trim());
        this._matches = this._history.search(query);
        const count = this._matches.length;
        const unit = searching ? (count === 1 ? 'match' : 'matches') : (count === 1 ? 'clip' : 'clips');
        this._summary.set_text(`${count} ${unit}`);
        this._results.destroy_all_children();
        this._rows = [];
        if (!count) {
            const empty = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clipman-empty'});
            empty.add_child(new St.Label({text: searching ? 'No matching clips' : 'No clips yet', style_class: 'clipman-empty-title'}));
            empty.add_child(new St.Label({text: searching ? 'Try a different search.' : 'Copy text in another app to see it here.'}));
            this._results.add_child(empty);
        }
        for (const item of this._matches) {
            const compact = item.text.replace(/\s+/g, ' ').trim();
            const row = new St.BoxLayout({style_class: 'clipman-row', x_expand: true});
            const face = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clipman-card-face', x_expand: true});
            const kind = /^https?:\/\/\S+$/i.test(compact) ? 'Link' : 'Text';
            face.add_child(new St.Label({text: item.pinned ? `Pinned · ${kind}` : kind, style_class: 'clipman-clip-kind'}));
            face.add_child(new St.Label({text: compact, x_expand: true}));
            const copy = new St.Button({child: face, accessible_name: `Copy ${Array.from(compact).slice(0, 100).join('')}`,
                style_class: 'clipman-copy', can_focus: true, x_expand: true});
            copy.connect('clicked', () => this._restore(item));
            row.add_child(copy);
            const pin = this._iconButton(item.pinned ? 'starred-symbolic' : 'view-pin-symbolic',
                item.pinned ? 'Unpin clip' : 'Pin clip', () => this._editItem(item, true));
            if (item.pinned)
                pin.add_style_pseudo_class('pinned');
            row.add_child(pin);
            const remove = this._iconButton('user-trash-symbolic', 'Delete clip', () => this._editItem(item, false));
            remove.add_style_class_name('clipman-delete');
            row.add_child(remove);
            // Tab can focus buttons outside the scroll viewport; show their clip before activation.
            const index = this._rows.length;
            for (const button of [copy, pin, remove])
                button.connect('key-focus-in', () => this._select(index, true));
            this._results.add_child(row);
            this._rows.push(row);
        }
        this._select(this._selected);
    }

    _editItem(item, pin) {
        if (this._results.contains(global.stage.key_focus))
            this._search.clutter_text.grab_key_focus();
        if (!(pin ? this._history.togglePin(item.text) : this._history.remove(item.text)))
            return;
        this._changed();
        if (pin)
            this._select(this._matches.indexOf(item), true);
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
            if (item)
                this._editItem(item, key === Clutter.KEY_p);
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }
}
