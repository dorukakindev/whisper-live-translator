"""Kaydedilmiş embedding sırasıyla kimlik takibini çevrimdışı ölç; ses/ağ yükleme yok.

Çalıştırma: python -m scripts.speaker_benchmark manifest.json --output report.json
Manifest: {"samples": [{"expected": "a", "embedding": [1, 0], "clean_seconds": 2}]}
expected=null, ayrıştırmanın belirsiz bırakması gereken örnekleri belirtir.
Embedding ve referanslar yalnız yerelde okunur; rapora alınmaz.
"""
import argparse
import json
from pathlib import Path
import time

from speaker_identity import SessionSpeakerTracker


def score_assignments(assignments):
    """İlk güvenli atama referanstır; sonradan çoğunlukla hataları gizleme."""
    owners, primary = {}, {}
    counts = dict(samples=0, correct=0, wrong_assignments=0, fragmentations=0,
                  unknown=0, false_known=0, correct_rejections=0)
    for expected, predicted in assignments:
        if expected is not None and (not isinstance(expected, str) or not expected.strip()):
            raise ValueError('Referans kimliği boş olmayan metin veya null olmalı')
        if predicted is not None and (not isinstance(predicted, str) or not predicted):
            raise ValueError('Tahmin kimliği metin veya null olmalı')
        counts['samples'] += 1
        if expected is None:
            counts['correct_rejections' if predicted is None else 'false_known'] += 1
        elif predicted is None:
            counts['unknown'] += 1
        elif predicted in owners and owners[predicted] != expected:
            counts['wrong_assignments'] += 1
        else:
            owners.setdefault(predicted, expected)
            primary.setdefault(expected, predicted)
            counts['correct' if primary[expected] == predicted else 'fragmentations'] += 1
    counts['identities'] = len(owners)
    return counts


def evaluate(samples):
    tracker = SessionSpeakerTracker()
    assignments, elapsed = [], []
    for sample in samples:
        started = time.perf_counter()
        prediction = tracker.match({'local': sample['embedding']},
                                   {'local': sample['clean_seconds']})['local']
        elapsed.append(time.perf_counter() - started)
        assignments.append((sample['expected'], prediction))
    report = score_assignments(assignments)
    durations = sorted(elapsed)
    report['matching_seconds'] = {
        'total': sum(elapsed), 'max': max(elapsed, default=0),
        'p95': durations[min(len(durations) - 1, int(len(durations) * .95))] if durations else 0,
    }
    report['scope'] = 'embedding identity tracking; not segmentation, ASR or Discord end-to-end'
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.manifest.resolve() == args.output.resolve():
        parser.error('Girdi dosyasının üzerine rapor yazılamaz')
    manifest = json.loads(args.manifest.read_text(encoding='utf-8'))
    report = evaluate(manifest['samples'])
    args.output.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
