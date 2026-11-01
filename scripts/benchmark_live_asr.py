"""Yerel ASR hizini olc; ses/metin yukleme ve otomatik model indirme yapma.

python -m scripts.benchmark_live_asr --model-dir MODEL --audio ORNEK.flac
Sonuc yakalama/ceviri/konusmaci gecikmesini olcmez. Yalniz izinli ses kullanin.
"""
import argparse
import hashlib
import json
from pathlib import Path
import statistics
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model-dir', type=Path, required=True)
    parser.add_argument('--audio', type=Path, required=True)
    parser.add_argument('--device', choices=('cpu', 'cuda'), default='cpu')
    parser.add_argument('--language', default='en')
    parser.add_argument('--repeats', type=int, default=5)
    parser.add_argument('--parts', type=int, default=1,
                        help='Ayni sesi N bitisik parcada isle; 1 ile cagri maliyetini karsilastir')
    args = parser.parse_args()
    if not args.model_dir.is_dir() or not args.audio.is_file():
        parser.error('Yerel model klasoru ve ses dosyasi gerekli')
    if not 1 <= args.repeats <= 30:
        parser.error('Tekrar sayisi 1–30 olmali')
    if not 1 <= args.parts <= 16:
        parser.error('Parca sayisi 1–16 olmali')
    import numpy as np
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    audio = decode_audio(str(args.audio), sampling_rate=16000)
    duration = len(audio) / 16000
    if duration <= 0:
        parser.error('Ses bos')
    if args.parts > len(audio):
        parser.error('Parca sayisi ses orneklerinden fazla olamaz')
    chunks = np.array_split(audio, args.parts)
    model = WhisperModel(str(args.model_dir.resolve()), device=args.device,
                         compute_type='float16' if args.device == 'cuda' else 'int8',
                         local_files_only=True)
    options = dict(beam_size=1, best_of=1, temperature=0,
                   condition_on_previous_text=False, language=args.language,
                   vad_filter=True, word_timestamps=True,
                   no_speech_threshold=.85,
                   vad_parameters=dict(min_silence_duration_ms=500, speech_pad_ms=400))
    # Ilk cikarsama isinir; olcum gercek generator tuketimini kapsar.
    for chunk in chunks:
        list(model.transcribe(chunk, **options)[0])
    elapsed = []
    text = ''
    for _ in range(args.repeats):
        started = time.perf_counter()
        segments = [segment for chunk in chunks
                    for segment in model.transcribe(chunk, **options)[0]]
        elapsed.append(time.perf_counter() - started)
        text = ' '.join(segment.text.strip() for segment in segments)
    median = statistics.median(elapsed)
    print(json.dumps(dict(audio_sha256=hashlib.sha256(args.audio.read_bytes()).hexdigest(),
                          duration_seconds=duration, repeats=args.repeats,
                          parts=args.parts, calls_per_round=len(chunks), input_samples=len(audio),
                          median_seconds=median, max_seconds=max(elapsed),
                          median_rtf=median / duration, nonempty=bool(text.strip()),
                          word_count=len(text.split()),
                          scope='offline ASR only; capture, translation and diarization excluded'), indent=2))


if __name__ == '__main__':
    main()
