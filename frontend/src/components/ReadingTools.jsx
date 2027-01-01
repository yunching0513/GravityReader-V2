import React, { useEffect, useRef, useState } from 'react';
import { getNotes } from '../utils/db';
import { snapshots, yesterday } from '../utils/readingHistory';
import { useVisibility } from '../utils/useVisibility';
import './ReadingTools.css';

export function Briefing({ files, resume }) {
    const [rows, setRows] = useState([]);
    useEffect(() => {
        let active = true;
        let history = [];
        try { history = snapshots(localStorage); } catch { /* use library timestamps */ }
        const list = yesterday(files, history, Date.now());
        Promise.all(list.map(async (row) => ({
            ...row, count: row.countNotes(await getNotes(row.fileId)),
        }))).then((result) => { if (active) setRows(result); }).catch(() => {});
        return () => { active = false; };
    }, [files]);
    if (!rows.length) return null;
    return (
        <section className="gr-briefing">
            <strong>今日簡報</strong>
            {rows.map((row) => (
                <div key={row.fileId}>
                    <p>昨天讀了《{row.name}》 · {row.count} 則筆記 · 停在 p.{row.page}</p>
                    <button className="gr-btn" onClick={() => resume(row)}>從 {row.name} p.{row.page} 繼續</button>
                </div>
            ))}
        </section>
    );
}

function NoteReminder({ paused }) {
    const visible = useVisibility();
    const remaining = useRef(25 * 60000);
    const [due, setDue] = useState(false);
    useEffect(() => {
        if (paused || !visible || due) return;
        const start = performance.now();
        const timer = setTimeout(() => setDue(true), remaining.current);
        return () => {
            remaining.current -= performance.now() - start;
            clearTimeout(timer);
        };
    }, [paused, visible, due]);
    return due ? (
        <span className="gr-reminder" tabIndex={0} role="img" aria-label="也許該記一筆？">
            <span role="tooltip">也許該記一筆？</span>
        </span>
    ) : null;
}

export function ReadingTools({ history, reading, onBreak }) {
    return (
        <>
            <button className="gr-btn gr-rewind" disabled={!history.target}
                title="↺ 回到 2 小時前" aria-label="↺ 回到 2 小時前"
                onClick={history.rewind}>↺<span> 回到 2 小時前</span></button>
            {reading && <NoteReminder key={history.lastNote} paused={onBreak} />}
        </>
    );
}
