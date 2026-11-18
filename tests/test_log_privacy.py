"""Y7: buyedektir.log gizlilik — _SecretScrubFormatter sozlesmesi.

Log dosyasi makinede durur ve destek icin kopyalanabilir; mesaj veya
traceback icine karisan API anahtari/token benzeri degerler maskelenmeli.
Konuşma metni tur-1'den beri loglanmiyor; bu katman secret bicimlerini
mesaj + exc_text dahil tum ciktida yakalar."""
import io
import logging

import buyedektir as b


def _fmt():
    return b._SecretScrubFormatter('%(levelname)s %(message)s')


def _record(msg, *args, exc_info=None):
    rec = logging.LogRecord('buyedektir', logging.ERROR, __file__, 1,
                            msg, args, exc_info)
    return rec


def test_handler_uses_scrub_formatter():
    """buyedektir logger'ina bagli handler'lar scrub formatter tasimali;
    aksi halde dosya konsol kadar korunmaz."""
    logger = logging.getLogger('buyedektir')
    fmts = {type(h.formatter).__name__ for h in logger.handlers}
    assert fmts == {'_SecretScrubFormatter'}, fmts


def test_sk_and_hf_tokens_masked():
    for secret in ('sk-abcdef1234567890', 'sk-ant-api03-xyzXYZ123',
                   'hf_AbCdEfGh12345678'):
        out = _fmt().format(_record('istek hatasi: %s', secret))
        assert secret not in out
        assert '***' in out


def test_deepl_and_jwt_masked():
    deepl = 'a1b2c3d4e5f6a7b8:fx'
    jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c'
    out = _fmt().format(_record('deepl=%s jwt=%s', deepl, jwt))
    assert deepl not in out and jwt not in out
    assert '***:fx' in out and '<jwt>' in out


def test_bearer_and_key_value_masked():
    # 'Authorization:' anahtar adi + 'Bearer <token>' iki katman da maskeler;
    # cikti '*** ***' olabilir — onemli olan secret'in cikmamasi.
    out = _fmt().format(_record('hata: Authorization: Bearer tokensecretvalue123'))
    assert 'tokensecretvalue123' not in out
    assert 'Bearer tokensecretvalue123' not in out
    out = _fmt().format(_record('hata: Bearer tokensecretvalue123'))
    assert 'Bearer ***' in out
    out = _fmt().format(_record('cfg {"api_key": "gizli-deger-12345"}'))
    assert 'gizli-deger-12345' not in out


def test_exception_text_masked():
    """exc_info traceback'i de ayni taramadan gecmeli."""
    try:
        raise RuntimeError('provider rejected key sk-live9876543210')
    except RuntimeError:
        import sys
        rec = _record('istek patladi', exc_info=sys.exc_info())
    out = _fmt().format(rec)
    assert 'sk-live9876543210' not in out
    assert 'provider rejected key' in out


def test_normal_messages_untouched():
    """Siradan log metni (uzunluklar, yollar, model adlari) degismemeli —
    asiri maskeleme log'un teshis degerini korur."""
    msg = ('Model yuklendi: small (cuda); Halusinasyon filtrelendi '
           '(128 karakter); Ses akisi aciliyor: device_id=2')
    out = _fmt().format(_record(msg))
    assert msg in out
    # Kisa degerler ve yaygin kelimeler yanlislikla maskelenmemeli
    out = _fmt().format(_record('key=value token=a vad_level=2'))
    assert 'token=a' in out or 'token=***' in out  # 6+ kurali: 'a' kalir
    out = _fmt().format(_record('token=kisa12'))
    assert 'token=kisa12' in out


def test_real_log_line_shape():
    """Gercek logger uzerinden giden satir dosya handler'i biciminde maskeli cikar."""
    buf = io.StringIO()
    h = logging.StreamHandler(buf)
    h.setFormatter(b._SecretScrubFormatter('%(message)s'))
    logger = logging.getLogger('buyedektir-test-y7')
    logger.addHandler(h)
    logger.setLevel(logging.DEBUG)
    logger.error('API hatasi: %s', 'HF_TOKEN=hf_secretToken123456')
    assert 'hf_secretToken123456' not in buf.getvalue()
    logger.removeHandler(h)
