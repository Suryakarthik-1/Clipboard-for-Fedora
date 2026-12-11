import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {MAX_CLIP_BYTES, MAX_ENTRIES} from './history.js';

// JSON escaping can use six bytes per input byte (for example, a control character).
const MAX_FILE_BYTES = MAX_ENTRIES * (MAX_CLIP_BYTES * 6 + 64) + 64;

export class Storage {
    constructor(directory = GLib.build_filenamev([GLib.get_user_data_dir(), 'clipman-shell'])) {
        this.directory = directory;
        this.file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'history.json']));
    }

    load() {
        try {
            const info = this.file.query_info('standard::type,standard::size',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_FILE_BYTES)
                throw new Error('Invalid history file type or size');
            const [, bytes] = this.file.load_contents(null);
            const data = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
            if (data?.version !== 1 || !Array.isArray(data.entries))
                throw new Error('Unsupported history format');
            return data.entries;
        } catch (error) {
            if (error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return [];
            throw error;
        }
    }

    save(entries) {
        if (GLib.mkdir_with_parents(this.directory, 0o700) !== 0)
            throw new Error('Cannot create the history directory');
        const bytes = new TextEncoder().encode(JSON.stringify({version: 1, entries}));
        // Atomic replacement; never copy the old file's permissions or follow its symlink.
        this.file.replace_contents(bytes, null, false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    }
}
