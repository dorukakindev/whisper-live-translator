"""Testler kullanicinin gercek transkriptine ve konusmaci dosyasina DOKUNMAZ.

buyedektir bu yollari import aninda okur; bu dosya her test modulunden once
yuklendigi icin degerler burada zorla gecici klasore cevrilir. Alt surecler
(smoke'un calistirdigi paketler) ayni ortami devralir.
"""
import os
import tempfile

_STATE_DIR = tempfile.mkdtemp(prefix='wlt-tests-')
os.environ['WHISPER_SKIP_DOTENV'] = '1'
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
# Kalip deposu da gecici yolda; WHISPER_SAID_PHRASES_DEFAULTED verilmedigi
# icin gercek depo eski konumdan TASINMAZ.
os.environ.pop('WHISPER_SAID_PHRASES_DEFAULTED', None)
for _name, _file in (('WHISPER_TRANSCRIPT_FILE', 'transcriptions.txt'),
                     ('WHISPER_TRANSCRIPT_STATE_FILE', 'transcriptions.state.jsonl'),
                     ('WHISPER_SPEAKER_PROFILE_FILE', 'speaker_profiles.json'),
                     ('WHISPER_SAID_PHRASES_FILE', 'said_phrases.json')):
    os.environ[_name] = os.path.join(_STATE_DIR, _file)


import sys as _sys

import pytest as _pytest


@_pytest.fixture(autouse=True)
def _drain_data_writer():
    """Arka plan yazici kuyrugundaki isler bir testin yol/yama ayarini asip
    sonrakine sizmasin: her testten once ve sonra kuyruk bosaltilir."""
    def _flush():
        mod = _sys.modules.get('buyedektir')
        if mod is not None and hasattr(mod, '_flush_data_writer'):
            mod._flush_data_writer(30.0)
    _flush()
    yield
    _flush()
