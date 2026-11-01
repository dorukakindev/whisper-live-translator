"""Açık lisanslı insan seslerinde embedding ölçümü; yalnız açıkça çalıştırılınca indirir.

python -m scripts.run_speaker_audio_benchmark --work-dir artifacts/speaker-benchmark
Gerekli: proje pyannote/torch kurulumu ve PATH üzerinde FFmpeg (libopus).
Sesler/embedding'ler Git'e eklenmez. Tam segmentasyon veya gerçek Discord testi değildir.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time

import numpy as np

from scripts.speaker_benchmark import score_assignments
from speaker_identity import SessionSpeakerTracker


def ffmpeg(audio, *args):
    return subprocess.run(['ffmpeg', '-v', 'error', *args], input=audio,
                          capture_output=True, check=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work-dir', type=Path, required=True)
    parser.add_argument('--device', choices=('cpu', 'cuda'), default='cpu')
    args = parser.parse_args()
    args.work_dir.mkdir(parents=True, exist_ok=True)
    # Kimlik doğrulaması kullanılmaz; model indirmesi açıkça public/token=False.
    import requests
    import torch
    from huggingface_hub import hf_hub_download
    from pyannote.audio.pipelines.speaker_verification import PretrainedSpeakerEmbedding
    spec = json.loads((Path(__file__).resolve().parents[1] /
                       'docs/speaker-benchmark-manifest.json').read_text(encoding='utf-8'))
    model_path = hf_hub_download('pyannote/wespeaker-voxceleb-resnet34-LM',
                                 'pytorch_model.bin', revision=spec['model_revision'],
                                 token=False, cache_dir=str(args.work_dir / 'hf'))
    if hashlib.sha256(Path(model_path).read_bytes()).hexdigest() != spec['model_sha256']:
        raise ValueError('Model checksum uyuşmuyor')
    model = PretrainedSpeakerEmbedding(model_path, device=torch.device(args.device),
                                       token=False, cache_dir=str(args.work_dir / 'hf'))
    session = requests.Session()
    manifest, vectors, timing = spec['manifest'], {}, []
    conditions = ('original', 'noise_10db', 'opus_16kbps', 'short_0.5sec')
    for index, sample in enumerate(manifest):
        path = args.work_dir / (sample['id'] + '.flac')
        if not path.exists():
            response = session.get(sample['source'], timeout=60)
            response.raise_for_status()
            path.write_bytes(response.content)
        if hashlib.sha256(path.read_bytes()).hexdigest() != sample['sha256']:
            raise ValueError('Ses checksum uyuşmuyor')
        raw = ffmpeg(None, '-i', str(path), '-f', 'f32le', '-ar', '16000', '-ac', '1', 'pipe:1')
        audio = np.frombuffer(raw, dtype='<f4').copy()
        noise = np.random.default_rng(spec['seed'] + index).standard_normal(len(audio)).astype('float32')
        noise *= np.sqrt(np.mean(audio * audio) / (10 * np.mean(noise * noise)))
        encoded = ffmpeg(audio.tobytes(), '-f', 'f32le', '-ar', '16000', '-ac', '1',
                         '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '16k', '-f', 'ogg', 'pipe:1')
        decoded = ffmpeg(encoded, '-i', 'pipe:0', '-f', 'f32le', '-ar', '16000', '-ac', '1', 'pipe:1')
        variants = (audio, audio + noise, np.frombuffer(decoded, dtype='<f4').copy(), audio[:8000])
        for condition, waveform in zip(conditions, variants):
            started = time.perf_counter()
            with torch.inference_mode():
                vector = model(torch.from_numpy(waveform)[None, None, :])[0]
            if args.device == 'cuda':
                torch.cuda.synchronize()
            timing.append(time.perf_counter() - started)
            vectors[sample['id'], condition] = vector
    speakers = list(dict.fromkeys(sample['speaker'] for sample in manifest))
    groups = [[s for s in manifest if s['speaker'] == person] for person in speakers]
    enrollment = [group[0] for group in groups]
    heldout = [group[i] for i in range(1, len(groups[0])) for group in groups]
    results = {}
    for condition in conditions:
        tracker, assignments = SessionSpeakerTracker(), []
        for sample in enrollment:
            predicted = tracker.match({'local': vectors[sample['id'], 'original']},
                                      {'local': sample['duration']})['local']
            assignments.append((sample['speaker'], predicted))
        if len({predicted for _, predicted in assignments} - {None}) != len(speakers):
            raise ValueError('Temiz kayıtlar ayrı referans kimlikleri kuramadı')
        for sample in heldout:
            predicted = tracker.match({'local': vectors[sample['id'], condition]},
                                      {'local': .5 if condition == 'short_0.5sec' else sample['duration']})['local']
            assignments.append((sample['speaker'], predicted))
        result = score_assignments(assignments)
        result['samples'] -= len(enrollment)
        result['correct'] -= len(enrollment)
        results[condition] = result
    report = dict(dataset_revision=spec['dataset_revision'], model_revision=spec['model_revision'],
                  seed=spec['seed'], heldout_per_condition=len(heldout), results=results,
                  embedding_seconds=dict(total=sum(timing), max=max(timing)),
                  scope='Five English audiobook speakers; direct embeddings, not full diarization/Discord')
    (args.work_dir / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
