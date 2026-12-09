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


class _CudaDllMissingModel:
    """CUDA'da kurulur ama ilk hesaplamada cuBLAS DLL'i bulunamaz."""
    def __init__(self, name, device='cpu', **_kw):
        self.name = name
        self.device = device
        self.calls = 0

    def transcribe(self, *_a, **_kw):
        self.calls += 1
        if self.device == 'cuda':
            raise RuntimeError('Library cublas64_12.dll is not found or cannot be loaded')
        return iter([]), None


class _FakeTorch:
    class cuda:
        @staticmethod
        def is_available():
            return True

        @staticmethod
        def empty_cache():
            pass

    @staticmethod
    def zeros(*_a, **_kw):
        return None


class TestGpuProbeAndStaleWarmup:
    def test_gpu_compute_failure_falls_back_to_cpu(self, monkeypatch, tmp_path):
        import sys
        monkeypatch.setattr(faster_whisper, 'WhisperModel', _CudaDllMissingModel)
        monkeypatch.setitem(sys.modules, 'torch', _FakeTorch)
        t = buyedektir.WhisperWebTranscriber()
        t.models_dir = str(tmp_path / 'models')
        result = t.load_model('tiny')
        assert result['success'] and result['device'] == 'CPU'
        assert result['gpu_fallback'] is True
        assert t.current_model.device == 'cpu'

    def test_stale_warmup_does_not_run_old_model(self, fresh_transcriber):
        t = fresh_transcriber
        old, new = _CudaDllMissingModel('eski'), _CudaDllMissingModel('yeni')
        t.current_model = new
        t._warmup_model(old)
        assert old.calls == 0
        t._warmup_model(new)
        assert new.calls == 1
