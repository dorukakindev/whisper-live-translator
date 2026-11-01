"""Konuşma boyunca yalnız RAM'de tutulan, temkinli ses kimliği eşleştirmesi."""
from dataclasses import dataclass, field
import math
from uuid import uuid4

import numpy as np


@dataclass
class SpeakerIdentification:
    speaker_id: str | None = None
    speaker_name: str | None = None
    turns: list = field(default_factory=list)
    generation: int = 0

    def __iter__(self):
        # Eski iki değerli çağıranların açılım sözleşmesini koru.
        yield self.speaker_id
        yield self.speaker_name


class SessionSpeakerTracker:
    """Yerel klip etiketlerini, süre ve kosinüs güveniyle oturum kimliğine bağla."""

    def __init__(self, match_threshold=.65, new_threshold=.50,
                 min_margin=.08, min_duration=1.0, max_speakers=32):
        values = (match_threshold, new_threshold, min_margin, min_duration)
        if not all(isinstance(value, (int, float)) and math.isfinite(value)
                   for value in values):
            raise ValueError('Eşikler sonlu sayı olmalı')
        if not (-1 <= new_threshold < match_threshold <= 1):
            raise ValueError('Yeni kimlik eşiği eşleştirme eşiğinden küçük olmalı')
        if not (0 <= min_margin <= 2 and min_duration > 0):
            raise ValueError('Güven aralığı ve süre geçersiz')
        if isinstance(max_speakers, bool) or not isinstance(max_speakers, int) or max_speakers < 1:
            raise ValueError('Konuşmacı kapasitesi pozitif tam sayı olmalı')
        self.match_threshold = match_threshold
        self.new_threshold = new_threshold
        self.min_margin = min_margin
        self.min_duration = min_duration
        self.max_speakers = max_speakers
        self._prefix = uuid4().hex
        self._counter = 0
        self.reset()

    def reset(self):
        """Ses belleğini sil; önceki satırların kimliklerini yeniden kullanma."""
        self._centroids = {}
        self._dimension = None

    @staticmethod
    def _normalize(vector):
        try:
            vector = np.asarray(vector, dtype=np.float64)
            if vector.ndim != 1 or not vector.size or not np.isfinite(vector).all():
                return None
            scale = np.max(np.abs(vector))
            if scale <= 0:
                return None
            vector = vector / scale
            return vector / np.linalg.norm(vector)
        except (TypeError, ValueError, OverflowError):
            return None

    def match(self, embeddings: dict, clean_durations: dict) -> dict:
        """Her klipte bire bir atama yap; belirsizliği yeni kimliğe dönüştürme."""
        result = dict.fromkeys(embeddings)
        valid = {}
        for label, embedding in embeddings.items():
            try:
                duration = float(clean_durations.get(label, 0))
            except (TypeError, ValueError, OverflowError):
                continue
            if not math.isfinite(duration) or duration < self.min_duration:
                continue
            vector = self._normalize(embedding)
            if vector is None or (self._dimension is not None and vector.size != self._dimension):
                continue
            valid[label] = vector

        # Aynı klibin güncellemeleri diğer yerel etiketlerin kararını değiştirmesin.
        previous = dict(self._centroids)
        proposals = {}
        novel = []
        for label, vector in valid.items():
            ranked = sorted(((float(vector @ centroid), speaker_id)
                             for speaker_id, centroid in previous.items()), reverse=True)
            if not ranked or ranked[0][0] < self.new_threshold:
                novel.append(label)
                continue
            score, speaker_id = ranked[0]
            second = ranked[1][0] if len(ranked) > 1 else -1.0
            if score >= self.match_threshold and score - second >= self.min_margin:
                proposals.setdefault(speaker_id, []).append((score, label))

        for speaker_id, candidates in proposals.items():
            candidates.sort(key=lambda item: (-item[0], str(item[1])))
            if len(candidates) > 1 and candidates[0][0] - candidates[1][0] < self.min_margin:
                continue
            score, label = candidates[0]
            result[label] = speaker_id
            # Tek uzun klip belleği devralamaz; yalnız güçlü örneklerle yavaş güncelle.
            if score >= min(1.0, self.match_threshold + .10):
                centroid = self._normalize(.9 * previous[speaker_id] + .1 * valid[label])
                self._centroids[speaker_id] = centroid

        for label in sorted(novel, key=str):
            vector = valid[label]
            if self._dimension is not None and vector.size != self._dimension:
                continue
            if len(self._centroids) >= self.max_speakers:
                continue
            # Yeni yerel etiketler kendi aralarında da kopya kimlik üretmesin.
            if any(float(vector @ centroid) >= self.new_threshold
                   for centroid in self._centroids.values()):
                continue
            self._counter += 1
            speaker_id = f'session_{self._prefix}_{self._counter}'
            self._centroids[speaker_id] = vector.copy()
            self._dimension = vector.size
            result[label] = speaker_id
        return result


def _interval(item):
    try:
        start, end = float(item.get('start')), float(item.get('end'))
        if math.isfinite(start) and math.isfinite(end) and end > start:
            return start, end
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def _word_identity(word, turns):
    interval = _interval(word)
    if interval is None:
        return None, None
    start, end = interval
    overlaps = []
    totals = {}
    names = {}
    for turn, (turn_start, turn_end) in turns:
        left, right = max(start, turn_start), min(end, turn_end)
        if right <= left:
            continue
        speaker_id = turn.get('speaker_id')
        overlaps.append((left, right, speaker_id))
        totals[speaker_id] = totals.get(speaker_id, 0) + right - left
        names[speaker_id] = turn.get('speaker_name') if speaker_id is not None else None
    # Eşzamanlı farklı sesler varsa daha uzun olanı kesin konuşmacı sayma.
    for index, (left, right, speaker_id) in enumerate(overlaps):
        for other_left, other_right, other_id in overlaps[index + 1:]:
            if speaker_id != other_id and min(right, other_right) > max(left, other_left):
                return None, None
    ranked = sorted(totals.items(), key=lambda item: item[1], reverse=True)
    if not ranked or (len(ranked) > 1 and math.isclose(ranked[0][1], ranked[1][1], abs_tol=1e-7)):
        return None, None
    speaker_id = ranked[0][0]
    return speaker_id, names[speaker_id]


def align_words(words: list, turns: list) -> list:
    """Her kelimeyi sırasını ve metnini koruyarak tek kimlik bloğuna yerleştir."""
    valid_turns = [(turn, interval) for turn in turns if (interval := _interval(turn))]
    blocks = []
    for word in words:
        speaker_id, speaker_name = _word_identity(word, valid_turns)
        if blocks and blocks[-1]['speaker_id'] == speaker_id:
            blocks[-1]['text'] += word.get('text', '')
            blocks[-1]['end'] = word.get('end')
        else:
            blocks.append({'start': word.get('start'), 'end': word.get('end'),
                           'text': word.get('text', ''), 'speaker_id': speaker_id,
                           'speaker_name': speaker_name})
    return blocks
