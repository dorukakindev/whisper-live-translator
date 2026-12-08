"""Okunuş/cevap seçeneği otomatik denetimleri (ortak).

Hem ücretli canlı değerlendirme (test_cevap_onerisi.py) hem kredisiz fixture
testi (tests/test_okunus_fixtures.py) aynı kuralları kullanır; böylece iki
test birbirinden kaymaz.
"""
import re

# 'translation' hedef dilde olmalı; bu kelimeler Türkçeye özgü ve hedef dildeki
# gerçek bir cümlede rastlantıyla geçmesi son derece olasılık dışı.
_TR_TELLS = (
    'değil', 'çok', 'teşekkür', 'merhaba', 'nasılsın', 'evet', 'hayır',
    'iyiyim', 'görüşürüz', 'lütfen', 'tamam mı', 'ne haber',
)

# Yunanca script aralığı: _detect_script_lang bunu KAPSAMIYOR, ayrı kontrol.
_GREEK_RE = re.compile(r'[Ͱ-Ͽ]')

SCRIPT_LANGS = {'ja', 'zh', 'ar', 'ko', 'ru', 'el', 'ka'}


def turkish_leak_words(text):
    low = str(text or '').lower()
    return [w for w in _TR_TELLS if w in low]


def foreign_script_lang(transcriber, text):
    """Metinde baskın yabancı script varsa dil kodu, yoksa None.
    Üretim kodunun kendi tespitini (_detect_script_lang) kullanır."""
    detected = transcriber._detect_script_lang(text)
    if detected:
        return detected
    if _GREEK_RE.search(str(text or '')):
        return 'el'
    return None


def option_problems(transcriber, lang, translation, romanized):
    """Tek seçenek için bulunan sorunların listesi (boşsa sorun yok)."""
    problems = []
    if not str(translation or '').strip():
        problems.append('translation boş')
    if not str(romanized or '').strip():
        problems.append('romanized boş')
    # Tire yalnız Japonca'da serbest.
    if lang != 'ja' and '-' in romanized:
        problems.append(f'tire kuralı ihlal edildi (ja değil): {romanized!r}')
    leaked = foreign_script_lang(transcriber, romanized)
    if leaked is not None:
        problems.append(f'okunuşta yabancı script kaldı ({leaked}): {romanized!r}')
    if re.search(r'[↗↘→]|[0-9](?=[a-zA-Zçşğıöü])', romanized):
        problems.append(f'okunuşta ton işareti/rakamı kaldı: {romanized!r}')
    tr_words = turkish_leak_words(translation)
    if tr_words:
        problems.append(f'translation Türkçe sızıntısı içeriyor {tr_words}: {translation!r}')
    if lang in SCRIPT_LANGS and foreign_script_lang(transcriber, translation) is None:
        problems.append(f'translation {lang} yazısında görünmüyor: {translation!r}')
    return problems
