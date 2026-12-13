export const MAX_CLIP_BYTES = 16 * 1024;
export const MAX_ENTRIES = 50;
const encoder = new TextEncoder();

export function isPrivateMime(mime) {
    return ['x-kde-passwordmanagerhint', 'application/x-keepassxc',
        'application/x-nspasteboard-concealed-type'].includes(mime.toLowerCase());
}

function validText(text) {
    return typeof text === 'string' && text.length <= MAX_CLIP_BYTES &&
        Boolean(text.trim()) && !text.includes('\0') && encoder.encode(text).length <= MAX_CLIP_BYTES;
}

export class History {
    constructor(entries = [], limit = MAX_ENTRIES) {
        this.limit = limit;
        this.entries = [];
        for (const entry of entries) {
            if (this.entries.length === limit)
                break;
            if (validText(entry?.text) && !this.entries.some(item => item.text === entry.text))
                this.entries.push({text: entry.text, pinned: entry.pinned === true});
        }
    }

    record(text) {
        if (!validText(text) || this.entries[0]?.text === text)
            return false;
        const existing = this.entries.findIndex(item => item.text === text);
        if (existing >= 0) {
            this.entries.unshift(...this.entries.splice(existing, 1));
            return true;
        }
        if (this.entries.length === this.limit) {
            const evict = this.entries.findLastIndex(item => !item.pinned);
            if (evict === -1)
                return false;
            this.entries.splice(evict, 1);
        }
        this.entries.unshift({text, pinned: false});
        return true;
    }

    togglePin(text) {
        const item = this.entries.find(entry => entry.text === text);
        if (!item)
            return false;
        item.pinned = !item.pinned;
        return true;
    }

    remove(text) {
        const index = this.entries.findIndex(item => item.text === text);
        if (index < 0)
            return false;
        this.entries.splice(index, 1);
        return true;
    }

    search(query) {
        const needle = query.trim().toLowerCase();
        return this.entries.filter(item => item.text.toLowerCase().includes(needle))
            .sort((a, b) => Number(b.pinned) - Number(a.pinned));
    }
}
