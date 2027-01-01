const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseReaderLink, externalAllowed, findVault, isReaderNote, typerLink, delivery } = require('../links');

test('only well-formed local reader requests pass both boundaries', async () => {
    const renderer = await import('../../frontend/src/utils/readerLink.js');
    const base = 'yunsreader://open?paper=';
    for (const parse of [parseReaderLink, renderer.parseReaderLink]) {
        assert.deepEqual(parse(base + 'A%20B%2BC&page=42'), { paper: 'A B+C', page: 42 });
        assert.deepEqual(parse(base + '中文'), { paper: '中文', page: null });
        assert.ok(parse(base.padEnd(2048, 'x')));
        for (const arg of [null, 42, {}, ['x'], '', 'https://open?paper=x', 'yunsreader://x?paper=x',
            'yunsreader://me@open?paper=x', 'yunsreader://open:80?paper=x', 'yunsreader://open/?paper=x',
            'yunsreader://open?page=2', base, base.padEnd(2049, 'x'),
            ...['x#fragment', 'A+B', '%', '%ff', '%20', '%00', 'a%0ab', 'x&paper=y', 'x&extra=2',
                'x&page=2&page=3', 'x&page=0', 'x&page=-2', 'x&page=2.1', 'x&page=', 'x&page=1e3',
                'x&page=9007199254740992'].map((s) => base + s)]) {
            assert.equal(parse(arg), null, String(arg));
        }
    }
});

test('only web and mail open externally', () => {
    for (const url of ['https://example.org', 'http://localhost', 'mailto:a@example.org']) assert.ok(externalAllowed(url));
    for (const url of ['file:///x', 'javascript:alert(1)', 'typer://write?seed=a', 'data:,x', 'bad']) assert.ok(!externalAllowed(url));
});

test('loading, reload and duplicate subscriptions deliver once to the chosen window', () => {
    const sent = [];
    const inbox = delivery((raw) => sent.push(raw));
    inbox.enqueue('first');
    inbox.loaded(); // splash
    inbox.navigate();
    inbox.listening();
    inbox.listening();
    inbox.enqueue('second');
    assert.deepEqual(sent, []);
    inbox.loaded();
    inbox.loaded();
    inbox.enqueue('third');
    assert.deepEqual(sent, ['first', 'second', 'third']);
    inbox.navigate();
    inbox.loaded();
    inbox.enqueue('fourth');
    assert.deepEqual(inbox.drain(), ['fourth']);
    inbox.listening();
    assert.equal(sent.length, 3);
});

const head = "---\ngr_id: abc\ngr_app: Yun's Reader\ngr_kind: reading-note\n---\n";

test('ownership is confined to frontmatter and matches the requested note', () => {
    assert.ok(isReaderNote(head.replaceAll('\n', '\r\n'), 'abc'));
    assert.ok(isReaderNote(head.replace('abc', '"abc"'), 'abc'));
    assert.ok(!isReaderNote(head, 'other'));
    assert.ok(!isReaderNote(head, ''));
    for (const text of [head.replace('abc', ''), head.replace("Yun's Reader", 'other'),
        head.replace('reading-note', 'source-hub'), head.slice(0, -4), '---\n---\n' + head,
        head.replace('abc', 'abc\ngr_id: abc')]) assert.ok(!isReaderNote(text, 'abc'));
});

test('vault override, valid configured folders, and confined encoded seed', (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const vault = path.join(home, 'vault');
    const other = path.join(home, 'vault-2');
    const config = path.join(home, 'Library', 'Application Support', 'obsidian');
    for (const dir of [config, vault, other]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(config, 'obsidian.json'), JSON.stringify({ vaults: {
        a: { path: vault, open: true, ts: 2 }, b: { path: other, ts: 3 },
        c: { path: home + '/missing', open: true, ts: 4 }, d: { path: other, open: true, ts: 1 },
    } }));
    assert.equal(findVault(home, {}), vault);
    assert.equal(findVault(home, { GR_VAULT_DIR: other }), other);
    assert.equal(findVault(home, { GR_VAULT_DIR: home + '/missing' }), null);
    const seed = '我的 note & #.md';
    fs.writeFileSync(path.join(vault, seed), head);
    assert.equal(typerLink(vault, seed, 'abc'), 'typer://write?seed=' + encodeURIComponent(seed));
    fs.writeFileSync(path.join(other, 'x.md'), head);
    fs.writeFileSync(path.join(vault, 'x.txt'), head);
    fs.symlinkSync(other, path.join(vault, 'out'));
    fs.symlinkSync('x.txt', path.join(vault, 'x.md'));
    for (const bad of [null, {}, '/a.md', '../vault-2/x.md', 'out/x.md', 'x.txt', 'x.md', 'a\n.md', 'a'.repeat(2049)]) {
        assert.throws(() => typerLink(vault, bad, 'abc'));
    }
    assert.throws(() => typerLink(vault, seed, 'other'));
});
