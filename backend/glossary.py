"""Shared phrasebook (片語本) backed by a Markdown file in the user's Obsidian vault.

Yun's Reader and Typer both read/write the same `<vault>/Glossary.md`, so a
中文 ↔ 英文 pair you look up in one app shows up in the other. The file is plain
Markdown so you can also edit it directly in Obsidian when neither app is open.

Line format (human-readable, Obsidian-searchable):

    - 退讓於環境 → deferring to the environment  · ×4 · 最近 2026-06-05

The vault is the source of truth; this module only parses/upserts that one file.
"""

import os
import re
import datetime
import stat
import tempfile
import threading

# ── Obsidian vault detection ──────────────────────────────────────────
# Shared with the associative-notes module. It used to live here and only
# knew the macOS config path, so the Windows build could never find a vault.
from vault import find_vault  # noqa: E402


def glossary_path():
    """Path to `<vault>/Glossary.md`, or None when no vault is found."""
    vault = find_vault()
    return os.path.join(vault, "Glossary.md") if vault else None


_HEADER = (
    "# Glossary · 共用片語本\n\n"
    "> Yun's Reader 與 Typer 共用。翻譯命中既有中文就 +1,新中文追加一行。\n"
    "> 純 Markdown,你也可以直接在 Obsidian 編修。\n\n"
)

# Tolerant: arrow may be → or ->, the `· ×N · 最近 DATE` tail is optional
# (so hand-typed `- zh → en` lines still parse).
_LINE_RE = re.compile(
    r"^- (?P<zh>.+?)\s*(?:→|->)\s*(?P<en>.+?)"
    r"(?: +· ×(?P<count>\d+)(?:\s+·\s*最近\s*(?P<last>\d{4}-\d{2}-\d{2}))?)?\s*$"
)


def _today():
    return datetime.date.today().isoformat()


def _entry(line):
    m = _LINE_RE.fullmatch(line.rstrip())
    if not m:
        return None
    zh, en = m["zh"].strip(), m["en"].strip()
    if not zh or not en or " · ×" in en:
        return None
    try:
        count = int(m["count"] or 1)
    except ValueError:
        return None
    return {"zh": zh, "en": en, "count": count, "last": m["last"] or ""}


def parse(text):
    return [entry for entry in map(_entry, text.splitlines()) if entry]


def _format_line(e):
    return f"- {e['zh']} → {e['en']}  · ×{e['count']} · 最近 {e['last']}"


_lock = threading.Lock()


class GlossaryError(RuntimeError):
    pass


def _read(path):
    # Only a missing directory entry means "new". Never follow a symlink.
    try:
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            return None
        if not stat.S_ISREG(info.st_mode):
            raise GlossaryError("Glossary.md 不是一般檔案，已停止讀寫。")
        with open(path, encoding="utf-8", newline="") as f:
            return f.read()
    except UnicodeDecodeError as exc:
        raise GlossaryError("Glossary.md 不是有效的 UTF-8，未寫入。") from exc
    except OSError as exc:
        raise GlossaryError("無法讀取 Glossary.md，請檢查檔案權限。") from exc


def load():
    path = glossary_path()
    return parse(_read(path) or "") if path else []


def status():
    path = glossary_path()
    if not path:
        return {"available": False}
    return {"available": True, "vault": os.path.dirname(path), "path": path,
            "count": len(parse(_read(path) or ""))}


def _replace(path, text, original):
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="",
                                         dir=os.path.dirname(path), delete=False) as f:
            tmp = f.name
            f.write(text)
        # Typer and Obsidian are outside the process lock. Refuse a stale edit.
        if _read(path) != original:
            raise GlossaryError("Glossary.md 已變更，請重新收錄。")
        os.replace(tmp, path)
        tmp = None
    except (OSError, UnicodeError) as exc:
        raise GlossaryError("無法寫入 Glossary.md，原檔已保留。") from exc
    finally:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def record(zh, en):
    if not all(isinstance(s, str) and s.strip() for s in (zh, en)):
        raise ValueError("請填寫中英文。")
    if (re.search(r"[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]", zh + en)
            or "→" in zh or "->" in zh or " · ×" in en):
        raise ValueError("片語含換行或保留符號。")
    zh, en = zh.strip(), en.strip()
    with _lock:
        path = glossary_path()
        if not path:
            raise RuntimeError("找不到 Obsidian vault，無法寫入片語本。")
        original = _read(path)
        text = _HEADER if original is None else original
        result = {"zh": zh, "en": en, "count": 1, "last": _today()}
        lines = text.splitlines(keepends=True)
        for i, line in enumerate(lines):
            hit = _entry(line)
            if hit and hit["zh"] == zh:
                result["count"] = hit["count"] + 1
                ending = line[len(line.splitlines()[0]):]
                lines[i] = _format_line(result) + ending
                text = "".join(lines)
                break
        else:
            newline = "\r\n" if "\r\n" in text else "\n"
            if text and not text.endswith(("\r", "\n")):
                text += newline
            text += _format_line(result) + newline
        _replace(path, text, original)
        return result
