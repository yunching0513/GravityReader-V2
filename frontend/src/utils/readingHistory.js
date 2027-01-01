export const HISTORY = 'gr.reading.v1';
const MAX_SNAPSHOTS = 360;
const TWO_HOURS = 120 * 60000;

export const draftKey = (id) => `gr.draft.v1.${id}`;

// An asynchronous save can finish after switching files or typing more.
export async function submitDraft(id, draft, save, read, write) {
    const saved = await save();
    if (read(id) === draft) write(id, '');
    return saved;
}

export function snapshots(storage) {
    const list = JSON.parse(storage.getItem(HISTORY) || '[]');
    return list.filter((s) => s && Number.isFinite(s.time) && typeof s.draft === 'string'
        && Number.isSafeInteger(s.page) && s.page > 0 && typeof s.name === 'string'
        && (Number.isSafeInteger(s.fileId) || (typeof s.fileId === 'string' && /^zotero:[A-Za-z0-9]+$/.test(s.fileId))));
}

export function remember(storage, entry, force = false) {
    const list = snapshots(storage);
    const prev = list.at(-1);
    // Coalesce rapid page turns and edits. Never replace a pre-restore checkpoint.
    if (!force && prev && !prev.keep && prev.fileId === entry.fileId
        && Math.floor(prev.time / 60000) === Math.floor(entry.time / 60000)) list.pop();
    list.push(force ? { ...entry, keep: true } : entry);
    const recent = list.slice(-MAX_SNAPSHOTS);
    let chars = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
        chars += recent[i].draft.length;
        if (chars > 1000000) {
            if (force || i === recent.length - 1) throw new Error('快照容量不足');
            recent.splice(0, i + 1);
            break;
        }
    }
    storage.setItem(HISTORY, JSON.stringify(recent));
}

export function rewindTarget(list, now) {
    return list.reduce((best, item) => item.time <= now - TWO_HOURS && (!best || item.time >= best.time)
        ? item : best, null);
}

export function yesterday(files, history, now) {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 1);
    const inDay = (ts) => ts >= start && ts < today;
    const rows = new Map();
    for (const file of files) {
        if (file.lastPage && inDay(file.timestamp)) {
            rows.set(file.id, { fileId: file.id, name: file.name, page: file.lastPage, time: file.timestamp });
        }
    }
    for (const item of history) {
        if (!inDay(item.time) || rows.get(item.fileId)?.time > item.time) continue;
        if (typeof item.fileId === 'number' && !files.some((f) => f.id === item.fileId)) continue;
        rows.set(item.fileId, item);
    }
    return [...rows.values()].sort((a, b) => b.time - a.time).map((row) => ({
        ...row, countNotes: (notes) => notes.filter((n) => inDay(n.createdAt)).length,
    }));
}
