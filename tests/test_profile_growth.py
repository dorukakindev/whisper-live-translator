"""Konusmaci profil dosyasi her acilista buyumesin: otomatik adli gecici
kimlikler kalici yazilmaz, buyumus dosya yuklenince kuculur."""
import json

import buyedektir as b


def _diarizer(tmp_path, monkeypatch, names):
    path = tmp_path / 'sp.json'
    path.write_text(json.dumps({'names': names}), encoding='utf-8')
    monkeypatch.setenv('WHISPER_SPEAKER_PROFILE_FILE', str(path))
    return b.SpeakerDiarizer(), path


def test_grown_file_shrinks_on_load_keeps_named(tmp_path, monkeypatch):
    names = {f'session_x_{i}': f'Konuşmacı {i}' for i in range(500)}
    names['session_y_1'] = 'Ayşe'
    d, path = _diarizer(tmp_path, monkeypatch, names)
    assert d.speaker_names == {'session_y_1': 'Ayşe'}
    assert json.loads(path.read_text(encoding='utf-8'))['names'] == {'session_y_1': 'Ayşe'}


def test_auto_named_not_persisted_and_cap(tmp_path, monkeypatch):
    d, path = _diarizer(tmp_path, monkeypatch, {})
    d.speaker_names['session_a_1'] = 'Konuşmacı 1'
    for i in range(250):
        d.speaker_names[f'k{i}'] = f'Kişi {i}'
    assert d.save_profiles()
    saved = json.loads(path.read_text(encoding='utf-8'))['names']
    assert 'session_a_1' not in saved
    assert len(saved) == 200 and 'k249' in saved and 'k0' not in saved
    assert 'session_a_1' in d.speaker_names  # bellekte kalir
