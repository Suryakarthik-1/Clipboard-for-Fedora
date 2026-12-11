import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Storage} from '../extension/storage.js';

const base = GLib.dir_make_tmp('clipman-test-XXXXXX');
const storage = new Storage(`${base}/data`);
const assert = (condition, what) => { if (!condition) throw new Error(what); };
try {
    assert(storage.load().length === 0, 'Missing history was not empty');
    const entries = [{text: ' α \n', pinned: true}];
    storage.save(entries);
    assert(JSON.stringify(storage.load()) === JSON.stringify(entries), 'History did not round-trip');
    const mode = file => file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
        .get_attribute_uint32('unix::mode') & 0o777;
    assert(mode(storage.file) === 0o600, 'History is not owner-only');
    assert(mode(Gio.File.new_for_path(storage.directory)) === 0o700, 'Directory is not owner-only');
    storage.save([]);
    assert(storage.load().length === 0, 'Deletion did not survive reopening');
    GLib.file_set_contents(storage.file.get_path(), '{corrupt');
    let rejected = false;
    try { storage.load(); } catch { rejected = true; }
    assert(rejected, 'Corrupt history was silently accepted');
    print('PASS: GJS history persistence, permissions, deletion and corrupt data');
} finally {
    if (storage.file.query_exists(null))
        storage.file.delete(null);
    GLib.rmdir(storage.directory);
    GLib.rmdir(base);
}
