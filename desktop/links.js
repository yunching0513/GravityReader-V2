const fs = require('node:fs');
const path = require('node:path');

const invalidText = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;

// Keep the two trust boundaries independent. The renderer checks the raw URL again.
function parseReaderLink(raw) {
    if (typeof raw !== 'string' || raw.length > 2048 || /[\s+#]/.test(raw)
        || !/^yunsreader:\/\/open\?/i.test(raw)) return null;
    const fields = new Map();
    try {
        for (const part of raw.slice(raw.indexOf('?') + 1).split('&')) {
            const match = /^(paper|page)=(.+)$/.exec(part);
            if (!match || fields.has(match[1])) return null;
            fields.set(match[1], decodeURIComponent(match[2]));
        }
    } catch { return null; }
    const paper = fields.get('paper');
    const page = fields.get('page');
    if (!paper || paper !== paper.trim() || invalidText.test(paper)) return null;
    if (page !== undefined && (!/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)))) return null;
    return { paper, page: page ? Number(page) : null };
}

function externalAllowed(url) {
    try { return ['https:', 'http:', 'mailto:'].includes(new URL(url).protocol); }
    catch { return false; }
}

// Only used on macOS. Match backend/vault.py without trusting a renderer-supplied root.
function findVault(home, env = process.env) {
    const exists = (dir) => {
        try { return typeof dir === 'string' && fs.statSync(dir).isDirectory(); }
        catch { return false; }
    };
    if (env.GR_VAULT_DIR !== undefined) return exists(env.GR_VAULT_DIR) ? env.GR_VAULT_DIR : null;
    for (const base of [path.join(home, 'Library', 'Application Support'), env.APPDATA,
        env.XDG_CONFIG_HOME || path.join(home, '.config')].filter(Boolean)) {
        try {
            const { vaults } = JSON.parse(fs.readFileSync(path.join(base, 'obsidian', 'obsidian.json'), 'utf8'));
            const ts = (v) => typeof v.ts === 'number' ? v.ts : 0;
            const [first] = Object.values(vaults).filter((v) => exists(v?.path))
                .sort((a, b) => (b.open === true) - (a.open === true) || ts(b) - ts(a));
            if (first) return first.path;
        } catch { /* try the next config */ }
    }
    return null;
}

function isReaderNote(head, id) {
    const lines = head.split(/\r?\n/);
    const end = lines.indexOf('---', 1);
    if (lines[0] !== '---' || end < 1 || typeof id !== 'string' || !id.trim()) return false;
    const fields = new Map();
    for (const line of lines.slice(1, end)) {
        const m = /^(gr_id|gr_app|gr_kind)\s*:\s*(.*)$/.exec(line);
        if (!m) continue;
        if (fields.has(m[1])) return false;
        fields.set(m[1], m[2].trim().replace(/^(['"])(.*)\1$/, '$2'));
    }
    return fields.get('gr_id') === id && fields.get('gr_app') === "Yun's Reader"
        && (!fields.has('gr_kind') || fields.get('gr_kind') === 'reading-note');
}

function typerLink(vault, seed, id) {
    if (!vault) throw new Error('找不到 Obsidian vault。');
    if (typeof seed !== 'string' || seed.length > 2048 || invalidText.test(seed) || /^[a-z]:/i.test(seed)
        || path.win32.isAbsolute(seed) || seed.includes('\\') || seed.split('/').some((s) => !s || s === '.' || s === '..')
        || path.extname(seed) !== '.md') throw new Error('筆記路徑無效。');
    const root = fs.realpathSync(vault);
    const file = fs.realpathSync(path.join(root, seed));
    const rel = path.relative(root, file);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel) || path.extname(file) !== '.md'
        || !fs.statSync(file).isFile()) throw new Error('筆記必須是 vault 內的 .md 檔。');
    const fd = fs.openSync(file, 'r');
    try {
        const buf = Buffer.alloc(16384);
        const size = fs.readSync(fd, buf, 0, buf.length, 0);
        if (!isReaderNote(buf.toString('utf8', 0, size), id)) throw new Error('無法確認是這則 Reader 筆記。');
    } finally { fs.closeSync(fd); }
    const link = 'typer://write?seed=' + encodeURIComponent(rel.split(path.sep).join('/'));
    if (link.length > 2048) throw new Error('筆記連結過長。');
    return link;
}

// The loading page also fires did-finish-load. Wait for both the document
// and the React listener, regardless of which becomes ready first.
function delivery(send) {
    const queue = [];
    let loaded = false;
    let listening = false;
    function flush() {
        while (loaded && listening && queue.length) send(queue.shift());
    }
    return {
        navigate() { loaded = listening = false; },
        loaded() { loaded = true; flush(); },
        listening() { listening = true; flush(); },
        enqueue(url) { queue.push(url); flush(); },
        drain() { return queue.splice(0); },
    };
}

module.exports = { parseReaderLink, externalAllowed, findVault, isReaderNote, typerLink, delivery };
