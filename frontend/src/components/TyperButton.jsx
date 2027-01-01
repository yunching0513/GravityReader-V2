import React, { useState } from 'react';

export default function TyperButton({ note, busy, write, showToast }) {
    const [opening, setOpening] = useState(false);
    if (!window.gr?.writeInTyper) return null;

    async function open() {
        setOpening(true);
        try {
            const saved = note.vaultPath ? { path: note.vaultPath, gr_id: note.grId } : await write(note);
            if (!saved) return; // writeNoteToVault already reported the failure
            const error = await window.gr.writeInTyper(saved.path, saved.gr_id);
            if (error) showToast(error, 'error');
        } catch { showToast('無法開啟 Typer。', 'error'); }
        finally { setOpening(false); }
    }

    return (
        <button className="gr-btn gr-typer" disabled={busy || opening} onClick={open}
            title={note.vaultPath ? '用 Typer 開啟這則筆記' : '先存進 Obsidian，再用 Typer 開啟'}>
            ✎ 用 Typer 開始寫
        </button>
    );
}
