import assert from 'node:assert/strict';
import test from 'node:test';
import {History, MAX_CLIP_BYTES, isPrivateMime} from '../extension/history.js';

test('records newest first without duplicate text and retains pin state', () => {
    const history = new History();
    assert.equal(history.record('first'), true);
    history.togglePin('first');
    history.record('second');
    assert.equal(history.record('first'), true);
    assert.deepEqual(history.entries, [{text: 'first', pinned: true}, {text: 'second', pinned: false}]);
    assert.equal(history.record('first'), false);
});

test('evicts the oldest unpinned clip and does not evict an all-pinned list', () => {
    const history = new History([], 2);
    history.record('keep');
    history.togglePin('keep');
    history.record('old');
    history.record('new');
    assert.deepEqual(history.entries.map(({text}) => text), ['new', 'keep']);
    history.togglePin('new');
    assert.equal(history.record('overflow'), false);
    assert.equal(history.entries.length, 2);
});

test('searches full text case-insensitively and lists pinned first', () => {
    const history = new History();
    history.record('first NEEDLE');
    history.togglePin('first NEEDLE');
    history.record(`${'prefix '.repeat(50)}needle`);
    history.record('no match');
    assert.deepEqual(history.search(' NEEDLE ').map(({text}) => text),
        ['first NEEDLE', `${'prefix '.repeat(50)}needle`]);
});

test('deletes pinned clips explicitly', () => {
    const history = new History([{text: 'pinned', pinned: true}, {text: 'normal'}]);
    assert.equal(history.remove('pinned'), true);
    assert.equal(history.remove('absent'), false);
    assert.deepEqual(history.entries, [{text: 'normal', pinned: false}]);
});

test('rejects invalid content without trimming valid text or clipping Unicode', () => {
    const history = new History();
    for (const text of [null, '', '  ', 'with\0nul', 'é'.repeat(MAX_CLIP_BYTES)])
        assert.equal(history.record(text), false);
    assert.equal(history.record('  line\n'), true);
    assert.equal(history.entries[0].text, '  line\n');
});

test('validates loaded entries and retains only the first copy of each', () => {
    const history = new History([null, {text: 9}, {text: 'a', pinned: true}, {text: 'a'}, {text: 'b'}], 1);
    assert.deepEqual(history.entries, [{text: 'a', pinned: true}]);
});

test('recognizes clipboard MIME privacy hints case-insensitively', () => {
    assert.equal(isPrivateMime('x-kde-passwordManagerHint'), true);
    assert.equal(isPrivateMime('application/x-keepassxc'), true);
    assert.equal(isPrivateMime('text/plain;charset=utf-8'), false);
});
