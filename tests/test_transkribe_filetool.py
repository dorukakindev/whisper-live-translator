# -*- coding: utf-8 -*-
"""Bağımsız dosya aracı (transkribe.py) regresyonları: B17 güvenli çıktı
yazımı ve B18 zamana dayalı tekrar silme. Tk penceresi açılmaz; _run sahte
model ve SimpleNamespace 'self' ile doğrudan çalıştırılır."""

import os
import queue
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import transkribe  # noqa: E402

OLD_SRT = "1\n00:00:00,000 --> 00:00:01,000\neski srt\n\n"
OLD_TXT = "[eski txt]\n"
CUES = [(0.0, 1.0, "Birinci cümle."), (2.0, 3.0, "İkinci cümle.")]


def _seg(start, end, text):
    return types.SimpleNamespace(start=start, end=end, text=text)


def _fake_app(segments, cancel=False):
    info = types.SimpleNamespace(duration=20, language="en", language_probability=1)
    events = queue.Queue()
    noop = lambda *a, **k: None  # noqa: E731
    cancel_event = threading.Event()
    if cancel:
        cancel_event.set()
    return types.SimpleNamespace(
        _models={"fake": "fake"}, _loaded_model_key=("fake", "cpu"),
        _model=types.SimpleNamespace(transcribe=lambda *a, **k: (iter(segments), info)),
        _ui_events=events, _log=noop, _set_status=noop, _set_progress=noop,
        _set_time=noop, _cancel_event=cancel_event, _last_output_paths=[],
    )


def _run(app, media, srt=True, txt=True, merge=False):
    transkribe.App._run(app, media, {
        "model": "fake", "device": "CPU", "lang": "en", "merge": merge,
        "max_chars": 120, "srt": srt, "txt": txt,
    })
    done = [v for e, v in list(app._ui_events.queue) if e == "done"]
    return done[-1]


def _srt_cues(path):
    cues = []
    for block in Path(path).read_text(encoding="utf-8").strip().split("\n\n"):
        lines = block.splitlines()
        cues.append((lines[1], lines[2]))
    return cues


class OutputWriteTests(unittest.TestCase):
    """B17: hata/iptal durumunda eski çıktı korunur, geçici dosya kalmaz."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = self._tmp.name
        self.srt = os.path.join(self.dir, "audio.srt")
        self.txt = os.path.join(self.dir, "audio.txt")
        self.media = os.path.join(self.dir, "audio.wav")

    def tearDown(self):
        self._tmp.cleanup()

    def _seed(self, srt=True, txt=True):
        if srt:
            Path(self.srt).write_text(OLD_SRT, encoding="utf-8")
        if txt:
            Path(self.txt).write_text(OLD_TXT, encoding="utf-8")

    def _assert_old(self, srt=True, txt=True):
        if srt:
            self.assertEqual(Path(self.srt).read_text(encoding="utf-8"), OLD_SRT)
        if txt:
            self.assertEqual(Path(self.txt).read_text(encoding="utf-8"), OLD_TXT)

    def _assert_no_scratch(self, *extra_allowed):
        allowed = {"audio.srt", "audio.txt", *extra_allowed}
        leftovers = set(os.listdir(self.dir)) - allowed
        self.assertEqual(leftovers, set(), f"geçici dosya kaldı: {leftovers}")

    def _failing_mkstemp(self, fail_on):
        real = tempfile.mkstemp
        calls = {"n": 0}

        def fake(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == fail_on:
                raise PermissionError("kilitli hedef")
            return real(*args, **kwargs)
        return fake

    def _failing_replace(self, should_fail):
        real = os.replace

        def fake(src, dst):
            if should_fail(src, dst):
                raise PermissionError(f"başka süreç kilitledi: {dst}")
            return real(src, dst)
        return fake

    def test_success_overwrites_existing_and_cleans_up(self):
        self._seed()
        written = transkribe.write_outputs(CUES, self.srt, self.txt)
        self.assertEqual(written, [self.srt, self.txt])
        self.assertIn("İkinci cümle.", Path(self.srt).read_text(encoding="utf-8"))
        self.assertEqual(
            Path(self.txt).read_text(encoding="utf-8"),
            "[00:00:00,000 --> 00:00:01,000] Birinci cümle.\n"
            "[00:00:02,000 --> 00:00:03,000] İkinci cümle.\n")
        self._assert_no_scratch()

    def test_first_output_open_failure_keeps_both(self):
        self._seed()
        with patch.object(tempfile, "mkstemp", self._failing_mkstemp(1)):
            with self.assertRaises(OSError) as ctx:
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self.assertIn("dokunulmadı", str(ctx.exception))
        self._assert_old()
        self._assert_no_scratch()

    def test_second_output_open_failure_keeps_existing_srt(self):
        # Rapordaki senaryo: TXT açılamaz; eski SRT 0 bayta düşmemeli.
        self._seed()
        with patch.object(tempfile, "mkstemp", self._failing_mkstemp(2)):
            with self.assertRaises(OSError):
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self._assert_old()
        self._assert_no_scratch()

    def test_second_output_open_failure_through_run(self):
        self._seed()
        app = _fake_app([_seg(0, 1, "Hello there.")])
        with patch.object(tempfile, "mkstemp", self._failing_mkstemp(2)):
            success, message = _run(app, self.media)
        self.assertFalse(success)
        self.assertIn("kilitli hedef", message)
        self.assertEqual(app._last_output_paths, [])
        self._assert_old()
        self._assert_no_scratch()

    def test_backup_creation_failure_keeps_both(self):
        self._seed()
        # 1-2: geçici çıktılar, 3: ilk yedek başarısız.
        with patch.object(tempfile, "mkstemp", self._failing_mkstemp(3)):
            with self.assertRaises(OSError):
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self._assert_old()
        self._assert_no_scratch()

    def test_mid_write_failure_in_first_output(self):
        self._seed()
        bad = CUES + [("bozuk", 4.0, "üçüncü")]
        with self.assertRaises(OSError):
            transkribe.write_outputs(bad, self.srt, self.txt)
        self._assert_old()
        self._assert_no_scratch()

    def test_mid_write_failure_in_second_output(self):
        self._seed()
        real = transkribe.format_timestamp
        calls = {"n": 0}

        def flaky(seconds):
            calls["n"] += 1
            # SRT 2 cue x 2 çağrı = 4; TXT'nin ikinci cue'sunda düş.
            if calls["n"] == 7:
                raise OSError("disk dolu")
            return real(seconds)
        with patch.object(transkribe, "format_timestamp", flaky):
            with self.assertRaises(OSError) as ctx:
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self.assertIn("disk dolu", str(ctx.exception))
        self._assert_old()
        self._assert_no_scratch()

    def test_second_replace_failure_rolls_back_first(self):
        self._seed()
        fail = self._failing_replace(lambda src, dst: dst == self.txt)
        with patch.object(os, "replace", fail):
            with self.assertRaises(OSError) as ctx:
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self.assertIn("geri yüklendi", str(ctx.exception))
        self._assert_old()
        self._assert_no_scratch()

    def test_first_replace_failure_keeps_both(self):
        self._seed()
        fail = self._failing_replace(lambda src, dst: dst == self.srt and src.endswith(".tmp"))
        with patch.object(os, "replace", fail):
            with self.assertRaises(OSError):
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self._assert_old()
        self._assert_no_scratch()

    def test_replace_failure_removes_new_file_that_did_not_exist(self):
        # Önceden hiç çıktı yoksa yarım kalan tek dosya da bırakılmaz.
        fail = self._failing_replace(lambda src, dst: dst == self.txt)
        with patch.object(os, "replace", fail):
            with self.assertRaises(OSError):
                transkribe.write_outputs(CUES, self.srt, self.txt)
        self.assertEqual(os.listdir(self.dir), [])

    def test_rollback_failure_keeps_backup_and_reports_it(self):
        self._seed()
        # TXT yerine konamaz; SRT'yi yedekten geri getirme de düşer.
        fail = self._failing_replace(
            lambda src, dst: dst == self.txt or src.endswith(".bak"))
        with patch.object(os, "replace", fail):
            with self.assertRaises(OSError) as ctx:
                transkribe.write_outputs(CUES, self.srt, self.txt)
        message = str(ctx.exception)
        self.assertIn("geri alma tamamlanamadı", message)
        backups = [n for n in os.listdir(self.dir) if n.endswith(".bak")]
        self.assertEqual(len(backups), 1)
        backup = os.path.join(self.dir, backups[0])
        self.assertIn(backup, message)
        self.assertEqual(Path(backup).read_text(encoding="utf-8"), OLD_SRT)
        self._assert_old(srt=False)  # TXT hiç değişmedi
        self._assert_no_scratch(backups[0])

    def test_only_srt_leaves_txt_untouched(self):
        self._seed()
        app = _fake_app([_seg(0, 1, "Hello there.")])
        success, message = _run(app, self.media, srt=True, txt=False)
        self.assertTrue(success)
        self.assertEqual(message, "audio.srt")
        self.assertEqual(_srt_cues(self.srt), [("00:00:00,000 --> 00:00:01,000", "Hello there.")])
        self._assert_old(srt=False)
        self.assertEqual(app._last_output_paths, [self.srt])
        self._assert_no_scratch()

    def test_only_txt_leaves_srt_untouched(self):
        self._seed()
        app = _fake_app([_seg(0, 1, "Hello there.")])
        success, _ = _run(app, self.media, srt=False, txt=True)
        self.assertTrue(success)
        self.assertEqual(Path(self.txt).read_text(encoding="utf-8"),
                         "[00:00:00,000 --> 00:00:01,000] Hello there.\n")
        self._assert_old(txt=False)
        self._assert_no_scratch()

    def test_only_srt_without_existing_file_creates_single_output(self):
        app = _fake_app([_seg(0, 1, "Hello there.")])
        success, _ = _run(app, self.media, srt=True, txt=False)
        self.assertTrue(success)
        self.assertEqual(os.listdir(self.dir), ["audio.srt"])

    def test_user_cancel_keeps_existing_outputs(self):
        self._seed()
        app = _fake_app([_seg(0, 1, "Hello there.")], cancel=True)
        success, _ = _run(app, self.media)
        self.assertIsNone(success)
        self._assert_old()
        self._assert_no_scratch()


class OverlapTests(unittest.TestCase):
    """B18: tekrar silme kararı zaman örtüşmesine bağlı."""

    def test_distant_identical_sentences_kept(self):
        history = [(0.0, 1.0, "Please continue.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "Please continue.", 10.0, 11.0),
            "Please continue.")

    def test_adjacent_genuine_repeat_kept(self):
        history = [(0.0, 1.0, "Please continue.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "Please continue.", 1.0, 2.0),
            "Please continue.")

    def test_overlapping_window_duplicate_dropped(self):
        history = [(0.0, 5.0, "Please continue.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "Please continue.", 4.0, 5.0), "")

    def test_overlapping_window_prefix_trimmed(self):
        history = [(0.0, 5.0, "Bugün hava çok güzel.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "çok güzel bir gün.", 4.0, 7.0),
            "bir gün.")

    def test_overlap_checks_each_history_entry_by_time(self):
        # Eski ve uzak kayıt aynı metni taşısa da yalnız örtüşen kayıt sayılır.
        history = [(0.0, 1.0, "Please continue."), (5.0, 8.0, "Something else.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "Please continue.", 7.5, 9.0),
            "Please continue.")

    def test_punctuation_variance(self):
        history = [(0.0, 2.0, "Please continue.")]
        self.assertEqual(
            transkribe.remove_overlap(history, "please, continue!", 1.0, 2.0), "")
        self.assertEqual(
            transkribe.remove_overlap(history, "please, continue!", 10.0, 11.0),
            "please, continue!")

    def test_different_sentences_with_shared_words_kept(self):
        history = [(0.0, 2.0, "Bugün hava çok güzel.")]
        for start, end in ((1.5, 3.0), (10.0, 12.0)):
            with self.subTest(start=start):
                self.assertEqual(
                    transkribe.remove_overlap(history, "Hava yarın da güzel olacak.", start, end),
                    "Hava yarın da güzel olacak.")

    def test_untimed_history_keeps_legacy_behavior(self):
        self.assertEqual(transkribe.remove_overlap(["Please continue."], "Please continue."), "")
        self.assertEqual(transkribe.remove_overlap(["bir iki üç"], "iki üç dört"), "dört")
        self.assertEqual(transkribe.remove_overlap(["I am ready."], "I agree."), "I agree.")


class OverlapRunTests(unittest.TestCase):
    """B18 uçtan uca: _run çıktısında gerçek tekrarlar zamanlarıyla kalır."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.media = os.path.join(self._tmp.name, "audio.wav")
        self.srt = os.path.join(self._tmp.name, "audio.srt")

    def tearDown(self):
        self._tmp.cleanup()

    def test_distant_repeat_kept_with_both_timings(self):
        app = _fake_app([_seg(0, 1, "Please continue."), _seg(10, 11, "Please continue.")])
        success, _ = _run(app, self.media, txt=False)
        self.assertTrue(success)
        self.assertEqual(_srt_cues(self.srt), [
            ("00:00:00,000 --> 00:00:01,000", "Please continue."),
            ("00:00:10,000 --> 00:00:11,000", "Please continue."),
        ])

    def test_distant_repeat_kept_in_merge_mode(self):
        sentence = "Could you please continue with the explanation?"
        app = _fake_app([_seg(0, 3, sentence), _seg(10, 13, sentence)])
        success, _ = _run(app, self.media, txt=False, merge=True)
        self.assertTrue(success)
        self.assertEqual(_srt_cues(self.srt), [
            ("00:00:00,000 --> 00:00:03,000", sentence),
            ("00:00:10,000 --> 00:00:13,000", sentence),
        ])

    def test_overlapping_window_duplicate_still_removed(self):
        app = _fake_app([
            _seg(0, 3, "Please continue."),
            _seg(2, 3, "Please continue."),          # pencere sınırında yeniden çözüm
            _seg(3, 5, "Thank you very much."),
        ])
        success, _ = _run(app, self.media, txt=False)
        self.assertTrue(success)
        self.assertEqual([text for _, text in _srt_cues(self.srt)],
                         ["Please continue.", "Thank you very much."])

    def test_two_different_sentences_kept(self):
        app = _fake_app([_seg(0, 1, "I want to go home."), _seg(5, 6, "I want to stay here.")])
        success, _ = _run(app, self.media, txt=False)
        self.assertTrue(success)
        self.assertEqual([text for _, text in _srt_cues(self.srt)],
                         ["I want to go home.", "I want to stay here."])


if __name__ == "__main__":
    unittest.main()
