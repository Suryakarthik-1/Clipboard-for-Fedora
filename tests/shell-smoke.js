import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

const UUID = 'clipman@suryakarthik-1.github.io';
const clipboard = St.Clipboard.get_default();
const type = St.ClipboardType.CLIPBOARD;

const assert = (condition, what) => { if (!condition) throw new Error(what); };
const sleep = () => Scripting.sleep(75);


async function until(predicate, what) {
    for (let i = 0; i < 30; i++) {
        if (predicate())
            return;
        await sleep();
    }
    throw new Error(what);
}

export async function run() {
    await until(() => Main.extensionManager.lookup(UUID)?.stateObj?._selectionId,
        `Clipman did not enable: ${Main.extensionManager.lookup(UUID)?.error ?? ''}`);
    const ext = Main.extensionManager.lookup(UUID).stateObj;
    const selection = global.display.get_selection();
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const clipboardSelection = Meta.SelectionType.SELECTION_CLIPBOARD;
    const memoryOffer = (text, mime = 'text/plain;charset=utf-8') =>
        Meta.SelectionSourceMemory.new(mime, GLib.Bytes.new(new TextEncoder().encode(text)));
    // Headless fixtures are memory owners. Bypass only the owner-kind check to
    // exercise Mutter's real transfer, then verify the owner-kind check separately.
    function offer(text) {
        const source = memoryOffer(text);
        selection.set_owner(clipboardSelection, source);
        ext._captureOffer(clipboardSelection, source);
    }
    offer('clipman smoke old');
    await until(() => ext._history.entries.length === 1, 'Clipboard change was not recorded');
    offer('clipman smoke newest');
    await until(() => ext._history.entries.length === 2, 'Second clipboard change was not recorded');
    assert(ext._storage.load()[0].text === 'clipman smoke newest', 'History was not persisted');

    offer('x'.repeat(32 * 1024));
    await until(() => ext._read === null, 'Oversized clipboard transfer did not finish');
    assert(ext._history.entries.length === 2, 'Oversized clipboard was recorded');

    const settings = new Gio.Settings({schema_id: 'org.gnome.shell.keybindings'});
    settings.set_strv('toggle-message-tray', []); // Isolated test settings; free the default Super+V.
    await sleep();
    const key = (symbol, down) => keyboard.notify_keyval(GLib.get_monotonic_time(), symbol,
        down ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    function chord(mod, symbol) {
        key(mod, true);
        key(symbol, true);
        key(symbol, false);
        key(mod, false);
    }
    const physical = (code, down) => keyboard.notify_key(GLib.get_monotonic_time(), code,
        down ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    const hotkey = () => {
        // Linux evdev keycodes for Left Meta and V. Feed the modifier through XKB.
        physical(125, true);
        physical(47, true);
        physical(47, false);
        physical(125, false);
    };
    hotkey();
    await until(() => ext._dialog.state === ModalDialog.State.OPENED, 'Super+V did not open');
    hotkey();
    await until(() => ext._dialog.state === ModalDialog.State.CLOSED, 'Super+V did not close');
    hotkey();
    await until(() => ext._dialog.state === ModalDialog.State.OPENED, 'Super+V did not reopen');
    key(Clutter.KEY_Down, true);
    key(Clutter.KEY_Down, false);
    await until(() => ext._selected === 1, 'Down did not move selection');
    ext._search.set_text('smoke old');
    assert(ext._matches.length === 1, 'Search did not narrow the list');
    chord(Clutter.KEY_Control_L, Clutter.KEY_p);
    await until(() => ext._matches[0]?.pinned, 'Ctrl+P did not pin');
    key(Clutter.KEY_Return, true);
    key(Clutter.KEY_Return, false);
    await until(() => ext._dialog.state === ModalDialog.State.CLOSED, 'Enter did not close');
    const restored = await new Promise(resolve => clipboard.get_text(type, (_clipboard, text) => resolve(text)));
    assert(restored === 'clipman smoke old', 'Enter did not restore the selected text');

    hotkey();
    await until(() => ext._dialog.state === ModalDialog.State.OPENED, 'Super+V did not reopen after copy');
    chord(Clutter.KEY_Control_L, Clutter.KEY_Delete);
    await until(() => ext._history.entries.length === 1, 'Ctrl+Delete did not remove the pinned item');
    key(Clutter.KEY_Escape, true);
    key(Clutter.KEY_Escape, false);
    await until(() => ext._dialog.state === ModalDialog.State.CLOSED, 'Escape did not close');

    Main.extensionManager.disableExtension(UUID);
    await until(() => !ext._selectionId, 'Extension did not disconnect when disabled');
    clipboard.set_text(type, 'must remain private when disabled');
    Main.extensionManager.enableExtension(UUID);
    await until(() => ext._selectionId, 'Extension did not re-enable');
    assert(ext._history.entries.length === 1 && ext._history.entries[0].text === 'clipman smoke newest',
        'Re-enabled extension did not reload the saved deletion');
    const hiddenBytes = GLib.Bytes.new(new TextEncoder().encode('copied while disabled'));
    const disabledCache = Meta.SelectionSourceMemory.new('text/plain;charset=utf-8', hiddenBytes);
    selection.set_owner(Meta.SelectionType.SELECTION_CLIPBOARD, disabledCache);
    await until(() => ext._read === null, 'Disabled clipboard cache did not settle');
    assert(ext._history.entries.length === 1, 'Saved a cached offer from before enable');
    ext._settings.set_boolean('paused', true);
    offer('must remain private during pause');
    await sleep();
    assert(ext._history.entries.length === 1, 'Recording continued while paused');
    ext._settings.set_boolean('paused', false);
    clipboard.set_text(type, 'must remain private during pause');
    await until(() => ext._read === null, 'Paused clipboard cache did not settle');
    assert(ext._history.entries.length === 1, 'Saved a cached offer after resuming');

    // Simulate a secret MIME offer followed by Mutter's plain-text memory owner.
    const secret = memoryOffer('clipman private fixture', 'x-kde-passwordManagerHint');
    selection.set_owner(clipboardSelection, secret);
    ext._captureOffer(clipboardSelection, secret);
    assert(ext._read === null, 'Secret hint started a transfer');
    selection.set_owner(clipboardSelection, memoryOffer('clipman private fixture'));
    await until(() => ext._read === null, 'Clipboard transfer did not settle');
    assert(ext._history.entries.length === 1, 'Compositor handoff recorded secret-marked text');
    print('PASS: GNOME Shell clipboard, persistence, pause, limit, Super+V, search, pin, restore, delete and reload');
}
