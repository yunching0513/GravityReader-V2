import { useEffect, useRef } from 'react';
import { getFiles } from './db';
import { findPaper, parseReaderLink } from './readerLink';

export function useReaderLinks(open, showToast) {
    const latest = useRef(open);
    latest.current = open;
    const received = useRef(false);
    // Keep a few already-opened blobs. A URL must never fetch a Zotero attachment.
    const zotero = useRef(new Map());
    function remember(file) {
        const cache = zotero.current;
        cache.delete(file.id);
        cache.set(file.id, file);
        if (cache.size > 5) cache.delete(cache.keys().next().value);
    }

    useEffect(() => {
        let active = true;
        let queue = Promise.resolve();
        const off = window.gr?.onOpen?.((raw) => {
            const link = parseReaderLink(raw);
            if (!link) { showToast('原文連結無效。', 'error'); return; }
            received.current = true;
            queue = queue.then(async () => {
                const file = findPaper(await getFiles(), link.paper)
                    || findPaper([...zotero.current.values()].reverse(), link.paper);
                if (!active) return;
                if (!file) { showToast(`書庫裡找不到《${link.paper}》`); return; }
                latest.current(file, { quiet: true, page: link.page || file.lastPage || 1 });
            }).catch(() => showToast('無法讀取書庫。', 'error'));
        });
        return () => { active = false; off?.(); };
    }, [showToast]);
    return { received, remember };
}
