import json
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import glossary
import vault


class GlossaryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "Glossary.md"
        for mock in (patch.dict(os.environ, GR_VAULT_DIR=tmp.name),
                     patch.object(glossary, "_today", return_value="2026-06-05"),
                     patch.object(vault, "_obsidian_configs", return_value=[self.root / "test.json"])):
            mock.start()
            self.addCleanup(mock.stop)

    def test_new_file_only(self):
        self.assertEqual(glossary.load(), [])
        glossary.record(" 詞 ", " phrase ")
        entry = "- 詞 → phrase  · ×1 · 最近 2026-06-05\n"
        self.assertEqual(self.path.read_text(), "# Glossary · 共用片語本\n\n"
                         "> Yun's Reader 與 Typer 共用。翻譯命中既有中文就 +1,新中文追加一行。\n"
                         "> 純 Markdown,你也可以直接在 Obsidian 編修。\n\n" + entry)
        self.path.write_bytes(b"")
        glossary.record("詞", "phrase")
        self.assertEqual(self.path.read_text(), entry)

    def test_bare_arrow_and_lf_append(self):
        self.path.write_bytes("- 英 → English\n\n".encode())
        self.assertEqual(glossary.load(), [{"zh": "英", "en": "English", "count": 1, "last": ""}])
        glossary.record("中", "Chinese")
        self.assertEqual(self.path.read_bytes(),
                         "- 英 → English\n\n- 中 → Chinese  · ×1 · 最近 2026-06-05\n".encode())
        self.assertEqual(glossary.status()["count"], 2)

    def test_only_first_exact_line_changes(self):
        head = "\ufeff# 手寫  \r\n\n- 無法解析\r\n- 詞語 → term\n- 詞 → bad  · ×oops\n"
        tail = "\r\n- 詞 → duplicate\n\n段落  "
        self.path.write_bytes((head + "-   詞  -> old" + tail).encode())
        self.assertEqual(glossary.load()[1]["count"], 1)
        glossary.record(" 詞 ", "new")
        self.assertEqual(self.path.read_bytes(), (head + "- 詞 → new  · ×2 · 最近 2026-06-05" + tail).encode())

    def test_reread_and_endings(self):
        other = self.root / "keep.md"
        other.write_bytes(b"untouched")
        for end in ("", "\r\n", "\n"):
            self.path.write_bytes(b"earlier")
            glossary.load()
            self.path.write_bytes(("memo\r\n- 字 → word  · ×4 · 最近 2025-01-01" + end).encode())
            glossary.record("字", "character")
            expected = "memo\r\n- 字 → character  · ×5 · 最近 2026-06-05" + end
            self.assertEqual(self.path.read_bytes(), expected.encode())
            glossary.record("另", "another")
            self.assertEqual(self.path.read_bytes(), (expected + ("" if end else "\r\n")
                             + "- 另 → another  · ×1 · 最近 2026-06-05\r\n").encode())
        self.assertEqual(other.read_bytes(), b"untouched")
        self.assertEqual(set(self.root.iterdir()), {other, self.path})

    def test_invalid_input(self):
        for pair in [("", "a"), ("x", " "), ("x\n", "a"), ("x", "\ra"), ("x", "a\u2028b"),
                     ("x→", "a"), ("->x", "a"), ("x", "a · ×2")]:
            with self.assertRaises(ValueError):
                glossary.record(*pair)
        self.assertFalse(self.path.exists())

    def test_io_errors_never_truncate(self):
        self.path.write_bytes(b"\xff")
        for action in (glossary.status, glossary.load, lambda: glossary.record("詞", "new")):
            with self.assertRaisesRegex(glossary.GlossaryError, "UTF-8"):
                action()
            with patch("builtins.open", side_effect=PermissionError):
                with self.assertRaisesRegex(glossary.GlossaryError, "讀取"):
                    action()
        self.assertEqual(self.path.read_bytes(), b"\xff")
        self.path.write_bytes(b"old")
        with patch.object(os, "replace", side_effect=PermissionError):
            with self.assertRaises(glossary.GlossaryError):
                glossary.record("詞", "new")
        self.assertEqual(self.path.read_bytes(), b"old")
        self.assertEqual(list(self.root.iterdir()), [self.path])

    def test_concurrent_external_edit(self):
        self.path.write_bytes(b"before")
        def edit():
            self.path.write_bytes(b"edited by hand")
            return "2026-06-05"
        with patch.object(glossary, "_today", side_effect=edit):
            with self.assertRaisesRegex(glossary.GlossaryError, "已變更"):
                glossary.record("詞", "new")
        self.assertEqual(self.path.read_bytes(), b"edited by hand")
        self.assertEqual(list(self.root.iterdir()), [self.path])

    def test_symlink(self):
        self.path.symlink_to(self.root / "missing")
        with self.assertRaises(glossary.GlossaryError):
            glossary.record("詞", "new")
        self.assertTrue(self.path.is_symlink())

    def test_threads(self):
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(lambda i: glossary.record("詞", str(i)), range(30)))
        self.assertEqual(glossary.load()[0]["count"], 30)

    def test_vault_priority(self):
        for name in ("a", "b", "c"):
            (self.root / name).mkdir()
        cfg = self.root / "test.json"
        entries = {name: {"path": str(self.root / name), "open": name != "c", "ts": i}
                   for i, name in enumerate(["a", "b", "c", "missing"])}
        cfg.write_text(json.dumps({"vaults": entries}))
        self.assertEqual(vault.find_vault(), str(self.root))
        os.environ["GR_VAULT_DIR"] = str(self.root / "missing")
        self.assertIsNone(vault.find_vault())
        with self.assertRaises(RuntimeError):
            glossary.record("詞", "new")
        del os.environ["GR_VAULT_DIR"]
        self.assertEqual(vault.find_vault(), str(self.root / "b"))
        for entry in entries.values():
            entry["open"] = False
        cfg.write_text(json.dumps({"vaults": entries}))
        self.assertEqual(vault.find_vault(), str(self.root / "c"))
