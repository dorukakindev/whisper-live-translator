# Speaker identity quality benchmark

This measures embedding identity tracking, not full Discord diarization accuracy. The production embedding model and unchanged SessionSpeakerTracker defaults were evaluated on 2026-11-01.

## Reproduce

Requires the project Python environment and FFmpeg with libopus on PATH. Downloads occur only when explicitly running this command; no authentication is used:

```powershell
.venv/Scripts/python.exe -m scripts.run_speaker_audio_benchmark --work-dir artifacts/speaker-benchmark --device cuda
```

Use --device cpu without a GPU. Output is report.json; audio and model caches stay in the ignored work directory. The checked-in [manifest](speaker-benchmark-manifest.json) records pinned dataset/model revisions, unsigned source URLs, SHA256 checksums and the noise seed. No audio, transcripts or embeddings are committed. Codec output may vary between FFmpeg versions.

Attribution: Vassil Panayotov, Guoguo Chen, Daniel Povey and Sanjeev Khudanpur, [OpenSLR LibriSpeech](https://www.openslr.org/12), [official Hugging Face distribution](https://huggingface.co/datasets/openslr/librispeech_asr), CC BY 4.0. Modifications: deterministic 10 dB white noise, FFmpeg Opus 16 kbps encode/decode, and truncation to the first 0.5 seconds. Five human English audiobook readers, three recordings each, 15 samples total (3.285–15.77 seconds).

## Protocol and results

Each condition starts with clean enrollment: one recording establishes each of five distinct reference identities. These recordings are excluded from evaluation. The remaining two per person are interleaved, totaling 10 held-out samples per condition. This controlled protocol does not measure first encounters in noisy calls.

| Condition | Correct | Wrong person | Fragmentation | Unknown |
| --- | ---: | ---: | ---: | ---: |
| Clean | 10 | 0 | 0 | 0 |
| Opus 16 kbps | 10 | 0 | 0 | 0 |
| Noise 10 dB | 8 | 0 | 1 | 1 |
| Short, 0.5 seconds | 0 | 0 | 0 | 10 |

Fragmentation counts samples assigned a new identity belonging to the same reference person, instead of their initial identity. Wrong-person assignments use an identity belonging to a different reference person. Unknown samples count separately, not as correct. Short samples are rejected by the existing one-second clean-speech guard.

The actual CUDA command succeeded: 60 embedding extractions took approximately 1.27 seconds total; the slowest, first extraction took approximately 0.68 seconds. This excludes model loading, network downloads, Whisper and segmentation; timings depend on hardware. Environment: torch 2.10.0+cu130, pyannote.audio 4.0.4, FFmpeg 9.0.1. A Torchcodec DLL warning occurred; FFmpeg decoded audio into tensors successfully.

## Structural stress and limitations

- Permanent tests/test_speaker_benchmark.py: 10,000 interleaved samples with five orthogonal synthetic identities, without identity loss or wrong assignments. This fast structural test is not an hours-long real-call memory benchmark.
- Capacity probe: 33 orthogonal synthetic voices produce 32 profiles and one unknown. This is not a human accuracy measurement.
- Full gated pyannote segmentation, overlapping speech, similar human voices, real Discord/WASAPI, VAD and sustained GPU workloads remain unverified. Anonymous gated model access returned HTTP 401.
- Five English audiobook readers are insufficient for threshold optimization. Defaults were not tuned against this small evaluation set. Future evaluation needs independent speakers and data.

For a local embedding sequence without model downloads, use python -m scripts.speaker_benchmark manifest.json --output report.json; its module docstring defines the schema. That command makes no network/provider calls and does not copy embeddings or reference identities into its report.
