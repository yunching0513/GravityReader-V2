import { useEffect, useRef, useState } from 'react';
import { draftKey, HISTORY, remember, rewindTarget, snapshots, submitDraft } from './readingHistory';
import { getFiles } from './db';
import { zoteroFile } from './apiClient';

function readHistory() {
    try { return snapshots(localStorage); }
    catch { return []; }
}

export function useReadingHistory(fileId, name, page, open, showToast) {
    const fallback = useRef(new Map());
    const [, refresh] = useState(0);
    const [target, setTarget] = useState(() => rewindTarget(readHistory(), Date.now()));
    const [lastNote, setLastNote] = useState(0);
    const [saving, setSaving] = useState(false);

    function read(id) {
        if (fallback.current.has(id)) return fallback.current.get(id);
        try { return localStorage.getItem(draftKey(id)) || ''; }
        catch { return ''; }
    }

    function write(id, value) {
        try {
            if (value) localStorage.setItem(draftKey(id), value);
            else localStorage.removeItem(draftKey(id));
            fallback.current.delete(id);
        } catch {
            if (!fallback.current.has(id)) showToast('草稿只能暫存在這個視窗。', 'warn');
            fallback.current.set(id, value);
        }
        refresh((v) => v + 1);
    }

    const draft = fileId == null ? '' : read(fileId);
    const current = useRef(null);
    current.current = fileId && page ? { fileId, name, page, draft } : null;
    function capture(force = false) {
        if (current.current) remember(localStorage, { ...current.current, time: Date.now() }, force);
    }

    useEffect(() => {
        const check = () => setTarget(rewindTarget(readHistory(), Date.now()));
        function tick() {
            if (!document.hidden) {
                try { capture(); } catch { /* drafts have priority over history */ }
            }
            check();
        }
        function onStorage(e) {
            if (e.key === HISTORY) check();
            if (e.key === draftKey(fileId)) refresh((v) => v + 1);
        }
        const timer = setInterval(tick, 60000);
        window.addEventListener('storage', onStorage);
        document.addEventListener('visibilitychange', tick);
        tick();
        return () => {
            clearInterval(timer);
            window.removeEventListener('storage', onStorage);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [fileId, !!page]);

    useEffect(() => {
        if (!fileId || !page) return;
        const entry = { fileId, name, page, draft };
        const save = () => {
            try { remember(localStorage, { ...entry, time: Date.now() }); } catch { /* optional history */ }
        };
        const timer = setTimeout(save, 500);
        window.addEventListener('pagehide', save);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('pagehide', save);
        };
    }, [fileId, name, page, draft]);

    async function submit(save) {
        if (saving) return null;
        setSaving(true);
        try {
            return await submitDraft(fileId, draft, save, read, write);
        } catch {
            showToast('筆記未送出，草稿已保留。', 'error');
            return null;
        } finally { setSaving(false); }
    }

    function rewind() {
        const item = rewindTarget(readHistory(), Date.now());
        setTarget(item);
        if (item) resume(item, true);
    }

    async function resume(item, restoreDraft = false) {
        try {
            // Only an explicit toolbar/welcome click can request a local Zotero file.
            const file = typeof item.fileId === 'number'
                ? (await getFiles()).find((f) => f.id === item.fileId)
                : { id: item.fileId, name: item.name, data: await zoteroFile(item.fileId.slice(7)) };
            if (fileId !== (current.current?.fileId ?? null)) return;
            if (!file) { showToast(`書庫裡找不到《${item.name}》`); return; }
            if (restoreDraft) {
                try {
                    capture(true);
                    // Also preserve any newer draft on the destination document.
                    const other = read(file.id);
                    if (current.current?.fileId !== file.id && other && other !== item.draft) {
                        remember(localStorage, { fileId: file.id, name: file.name,
                            page: file.lastPage || 1, draft: other, time: Date.now() }, true);
                    }
                } catch { showToast('無法保存現況，已取消還原。', 'error'); return; }
                write(file.id, item.draft);
            }
            open(file, { quiet: true, page: item.page });
        } catch { showToast('無法開啟這份文件。', 'error'); }
    }

    return { draft, setDraft: (text) => write(fileId, text), submit, saving, target: (!fileId || page) && target, rewind, resume,
        lastNote, noted: () => setLastNote((n) => n + 1) };
}
