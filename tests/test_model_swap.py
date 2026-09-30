"""Y9: model degisiminde eski model gercekten serbest kaliyor mu?

Swap '_model_lock' altinda yapilir ama 'del' yalniz referansi dusurur;
dongusel referans yakalanan ctranslate2 nesnesi GC'ye kalirdi ve RAM/VRAM
belirsiz sure tutulurdu. load_model artik kilit disinda gc.collect() +
torch.cuda.empty_cache() cagirir — bu dosya eski modelin swap sonrasi
geri alinabildigini weakref ile kilitler.
"""
import gc
import weakref

import pytest

import buyedektir
import faster_whisper


class _FakeModel:
    """WhisperModel yerine gecen hafif sahte; dongusel referans tutabilir."""
    def __init__(self, name, **_kw):
        self.name = name
        self.self_loop = self  # bilincli dongu: yalniz del yeterli olmazdi

    def transcribe(self, *_a, **_kw):
        return iter([]), None


@pytest.fixture
def fresh_transcriber(monkeypatch, tmp_path):
    # load_model icinde tembel import edilir: from faster_whisper import
    # WhisperModel — modul seviyesinde patch'lenmeli.
    monkeypatch.setattr(faster_whisper, 'WhisperModel', _FakeModel)
    t = buyedektir.WhisperWebTranscriber()
    t.models_dir = str(tmp_path / 'models')
    return t


class TestModelSwapFree:
    def test_old_model_collectable_after_swap(self, fresh_transcriber):
        t = fresh_transcriber
        assert t.load_model('eski-model', force_cpu=True)['success']
        old_ref = weakref.ref(t.current_model)
        assert t.load_model('yeni-model', force_cpu=True)['success']
        gc.collect()
        assert old_ref() is None, 'eski model hala referansli — bellek tutuluyor'
        assert t.current_model_name == 'yeni-model'

    def test_old_model_self_cycle_released(self, fresh_transcriber):
        """Dongusel ref tutan model de swap'ta serbest kalmali (gc.collect kaniti)."""
        t = fresh_transcriber
        t.load_model('dongulu', force_cpu=True)
        old = t.current_model
        assert old.self_loop is old  # dongu gercekten var
        old_ref = weakref.ref(old)
        del old  # testin kendi referansi olcumu bozmasin
        t.load_model('ikinci', force_cpu=True)
        assert old_ref() is None

    def test_swap_under_first_model_none(self, fresh_transcriber):
        t = fresh_transcriber
        assert t.current_model is None
        assert t.load_model('ilk', force_cpu=True)['success']
        assert t.current_model is not None
