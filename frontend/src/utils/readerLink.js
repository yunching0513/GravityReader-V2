import { sourceTitle } from './noteMarkdown.js';

const invalidText = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;

// Keep the two trust boundaries independent. The renderer checks the raw URL again.
export function parseReaderLink(raw) {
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

export function findPaper(files, paper) {
    return files.filter((f) => f.data instanceof Blob && sourceTitle(f.name) === paper)
        .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)[0];
}

export function clampPage(page, total) {
    return Math.max(1, Math.min(page || 1, total));
}
