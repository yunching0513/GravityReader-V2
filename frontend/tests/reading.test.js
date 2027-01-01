import test from 'node:test';
import assert from 'node:assert/strict';
import { renderNote, sourceTitle } from '../src/utils/noteMarkdown.js';
import { findPaper, parseReaderLink, clampPage } from '../src/utils/readerLink.js';
import { draftKey, submitDraft, snapshots, remember, rewindTarget, yesterday } from '../src/utils/readingHistory.js';

test('Markdown preserves note fields and links back to the exact title', () => {
    const docName = '中文 & C++ (A)/B.pdf';
    const md = renderNote({ docName, page: 42, grId: 'id', text: '想法', en: 'hello' });
    assert.match(md, /^---\ngr_id: id\ngr_app: Yun's Reader\ngr_kind: reading-note/);
    assert.ok(md.includes('source: "[[Sources/中文 & C++ (A) B]]"\npage: 42'));
    assert.ok(md.includes('> [!quote] p.42\n> hello\n\n想法\n\n## 出處'));
    const url = md.match(/\[回到原文\]\(([^)]+)\)/)[1];
    assert.ok(url.includes('%20') && !url.includes('+'));
    assert.deepEqual(parseReaderLink(url), { paper: sourceTitle(docName), page: 42 });
    assert.doesNotThrow(() => renderNote({ docName: 'A'.repeat(79) + '📒.pdf' }));
    assert.ok(renderNote({ docName: 'a.pdf' }).includes('(yunsreader://open?paper=a)'));
});

test('local title matches are exact, most recent first, pages clamped to actual PDF', () => {
    const files = [1, 7, 2].map((timestamp) => ({ name: 'A.pdf', data: new Blob(), timestamp }));
    files.push({ name: 'A.pdf', data: 'https://example.org', timestamp: 8 });
    assert.equal(findPaper(files, 'A'), files[1]);
    for (const s of ['a', 'A.pdf', ' A']) assert.equal(findPaper(files, s), undefined);
    assert.equal(clampPage(999, 5), 5);
    assert.equal(clampPage(0, 5), 1);
    assert.equal(clampPage(3, 5), 3);
});

test('renderer refuses malformed links', () => {
    for (const url of [null, 'typer://open?paper=x', 'yunsreader://delete?paper=x',
        'yunsreader://open?paper=x&page=0', 'yunsreader://open?paper=%ZZ', 'yunsreader://open?paper=' + 'x'.repeat(2048)]) {
        assert.equal(parseReaderLink(url), null);
    }
});

test('draft submission only clears the unchanged draft of the committed document', async () => {
    const values = new Map();
    const read = (id) => values.get(draftKey(id));
    const write = (id, text) => values.set(draftKey(id), text);
    write(1, 'A');
    write('zotero:B', 'B');
    await assert.rejects(submitDraft(1, 'A', async () => { throw new Error('abort'); }, read, write));
    assert.equal(read(1), 'A');
    const pending = submitDraft(1, 'A', async () => true, read, write);
    write(1, 'new');
    await pending;
    assert.equal(read(1), 'new');
    await submitDraft(1, 'new', async () => true, read, write);
    assert.equal(read(1), '');
    assert.equal(read('zotero:B'), 'B');
});

test('bounded snapshots, inclusive two-hour cutoff and protected checkpoint', () => {
    const store = new Map();
    const storage = { getItem: store.get.bind(store), setItem: store.set.bind(store) };
    const entry = { fileId: 2, name: 'A', page: 7, draft: 'writing' };
    for (let i = 0; i < 400; i++) remember(storage, { ...entry, time: i * 60000 });
    const list = snapshots(storage);
    assert.equal(list.length, 360);
    assert.equal(rewindTarget(list, 120 * 60000), null);
    assert.equal(rewindTarget(list, 400 * 60000).time, 280 * 60000);
    assert.equal(rewindTarget(list.reverse(), 400 * 60000 - 1).time, 279 * 60000);
    remember(storage, { ...entry, time: 400 * 60000 }, true);
    remember(storage, { ...entry, time: 400 * 60000 + 1, draft: '' });
    assert.equal(snapshots(storage).at(-2).draft, 'writing');
    assert.equal(snapshots(storage).at(-1).draft, '');
});

test('briefing uses local calendar days, last pages and only yesterday’s notes', () => {
    const now = new Date(2026, 0, 1, 8);
    const start = new Date(2025, 11, 31).getTime();
    const files = [{ id: 1, name: 'A', timestamp: start, lastPage: 4 }, { id: 2, name: 'B', timestamp: +now }];
    assert.deepEqual(yesterday([], [], now), []);
    assert.equal(yesterday(files, [], now)[0].page, 4);
    const rows = yesterday(files, [{ fileId: 1, page: 6, time: start + 50 }, { fileId: 3, time: start }], now);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].page, 6);
    assert.equal(rows[0].countNotes([start - 1, start, start + 5, +new Date(2026, 0, 1)].map((createdAt) => ({ createdAt }))), 2);
});
