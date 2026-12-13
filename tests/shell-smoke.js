import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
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

async function saveScreenshot(path) {
    const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.PRIVATE, null);
    const screenshot = new Shell.Screenshot();
    try {
        await new Promise((resolve, reject) => screenshot.screenshot(false, stream, (source, result) => {
            try {
                source.screenshot_finish(result);
                resolve();
            } catch (error) {
                reject(error);
            }
        }));
    } finally {
        stream.close(null);
    }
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
    assert(ext._summary.text === '2 clips', 'History count is not visible');
    const firstRow = ext._rows[0];
    const [, pin, remove] = firstRow.get_children();
    assert(pin.accessible_name === 'Pin clip' && remove.accessible_name === 'Delete clip',
        'Row actions must have accessible names');
    pin.emit('clicked', 1);
    assert(ext._history.entries[0].pinned, 'Visible pin action did not pin');
    ext._rows[0].get_children()[1].emit('clicked', 1);
    assert(!ext._history.entries[0].pinned, 'Visible pin action did not unpin');
    ext._pauseButton.emit('clicked', 1);
    assert(ext._status.text === 'Paused', 'Header did not announce pause');
    ext._pauseButton.emit('clicked', 1);
    assert(ext._status.text === 'Recording', 'Header did not announce resume');
    ext._search.set_text('no match expected');
    assert(ext._summary.text === '0 matches', 'Search did not show the empty result count');
    ext._search.set_text('');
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

    const fixtures = [
        'Replace the old GNOME shortcut before enabling Clipman.',
        'Meet on Thursday at 10:30 to review the desktop build.',
        'https://docs.fedoraproject.org/en-US/quick-docs/gnome-shell-extensions/',
        `Release notes: ${'long clipboard preview '.repeat(60)}`,
        'make test && make shell-test',
    ];
    for (const text of fixtures) {
        offer(text);
        await until(() => ext._history.entries[0].text === text, 'Preview fixture was not saved');
    }
    ext._history.togglePin(fixtures[0]);
    hotkey();
    await until(() => ext._dialog.state === ModalDialog.State.OPENED, 'Preview did not open');
    await sleep();
    assert(ext._rows.every(row => row.width <= 460 && row.height >= 32), 'Rows did not fit the palette');
    const previewPath = GLib.getenv('CLIPMAN_TEST_SCREENSHOT');
    if (previewPath) {
        await saveScreenshot(previewPath);
        for (const query of ['T', 'Th', 'Thu', 'Thurs', 'Thursday']) {
            ext._search.set_text(query);
            await sleep();
            await saveScreenshot(`${previewPath}.${query}.png`);
        }
        assert(ext._matches.length === 1, 'Screenshot search should find one clip');
        await saveScreenshot(`${previewPath}.search.png`);
        ext._search.set_text('');
    }
    const selectedText = ext._matches[0].text;
    ext._rows[0].get_children()[2].emit('clicked', 1);
    assert(!ext._history.entries.some(item => item.text === selectedText), 'Visible delete action did not remove the clip');

    for (let i = 0; i < 5; i++) {
        const text = `Scrolling fixture ${i}`;
        offer(text);
        await until(() => ext._history.entries[0].text === text, 'Scrolling fixture was not saved');
    }
    await sleep();
    const adjustment = ext._scroll.vadjustment;
    assert(adjustment.upper > adjustment.page_size, 'Test did not create an overflowing list');
    ext._search.clutter_text.grab_key_focus();
    const lastRow = ext._rows.at(-1);
    const lastDelete = lastRow.get_children()[2];
    for (let i = 0; i < ext._rows.length * 3 + 4 && global.stage.key_focus !== lastDelete; i++) {
        key(Clutter.KEY_Tab, true);
        key(Clutter.KEY_Tab, false);
        await sleep();
    }
    assert(global.stage.key_focus === lastDelete, 'Tab did not reach the last delete button');
    const {y1, y2} = lastRow.get_allocation_box();
    assert(y1 >= adjustment.value - 1 && y2 <= adjustment.value + adjustment.page_size + 1,
        'Focused delete button is not scrolled into view');

    // Click a clip with Mutter's virtual pointer, then read the actual selection.
    adjustment.value = 0;
    await sleep();
    const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    async function clickClip(beforeClick = null) {
        const copyButton = ext._rows[0].get_children()[0];
        const [x, y] = copyButton.get_transformed_position();
        const [width, height] = copyButton.get_transformed_size();
        const targetX = x + width / 2;
        const targetY = y + height / 2;
        // The test seat starts outside the headless monitor. Enter it before picking.
        pointer.notify_absolute_motion(GLib.get_monotonic_time(), targetX, targetY);
        await sleep();
        pointer.notify_absolute_motion(GLib.get_monotonic_time(), targetX, targetY);
        await sleep();
        const [px, py] = global.get_pointer();
        const target = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, px, py);
        assert(copyButton.contains(target), `Pointer at ${px},${py} hit ${target} rather than the clip at ${x},${y} (${width}×${height})`);
        if (beforeClick)
            await beforeClick();
        pointer.notify_button(GLib.get_monotonic_time(), 1, Clutter.ButtonState.PRESSED);
        await sleep();
        pointer.notify_button(GLib.get_monotonic_time(), 1, Clutter.ButtonState.RELEASED);
        await until(() => ext._dialog.state === ModalDialog.State.CLOSED, 'Clicking a clip did not close the panel');
    }
    const expectedClip = ext._matches[0].text;
    await clickClip();
    const clickedText = await new Promise(resolve => clipboard.get_text(type, (_clipboard, text) => resolve(text)));
    assert(clickedText === expectedClip, 'Clicking a clip did not copy its full text');
    if (previewPath) {
        // Keep the demo on the same search result through clicking and pasting.
        hotkey();
        await until(() => ext._dialog.state === ModalDialog.State.OPENED, 'Demo palette did not open');
        ext._search.set_text('Thursday');
        await sleep();
        await clickClip(() => saveScreenshot(`${previewPath}.click.png`));

        const pasteDialog = new ModalDialog.ModalDialog({shouldFadeIn: false, shouldFadeOut: false});
        pasteDialog.contentLayout.add_child(new St.Label({text: 'Paste test · Ctrl+V'}));
        const pasteEntry = new St.Entry({hint_text: 'Paste the copied clip here', style: 'width: 410px;'});
        pasteDialog.contentLayout.add_child(pasteEntry);
        pasteDialog.setInitialKeyFocus(pasteEntry);
        assert(pasteDialog.open(), 'Paste test did not open');
        pasteEntry.clutter_text.grab_key_focus();
        await sleep();
        await saveScreenshot(`${previewPath}.before-paste.png`);
        chord(Clutter.KEY_Control_L, Clutter.KEY_v);
        await until(() => pasteEntry.get_text() === fixtures[1], 'The searched clip was not pasted');
        await sleep();
        await saveScreenshot(`${previewPath}.pasted.png`);
        pasteDialog.close();
    }
    print('PASS: GNOME Shell clipboard, persistence, pause, limit, Super+V, search, pin, restore, delete, reload and click-to-copy');
}
