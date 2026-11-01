# Installation

For system-audio calls, [Discord conversation mode](DISCORD-MODE.md) provides a shorter-buffer profile and queue/processing diagnostics. It uses the selected Windows audio device.

Speaker quality measurements and their limits are documented in the [speaker benchmark](SPEAKER-BENCHMARK.md).
In speaker settings, model readiness now distinguishes missing access, loading and a ready pipeline. The diagnostic download contains only aggregate counters and fixed status codes.
Use **Konuşmacıyı düzelt** on a transcript or an individual speaker turn to choose a known person or leave it unknown. **Geri al** restores the previous assignment once. These edits affect transcript attribution, not the person's voice embedding. Text editing clears the previous attribution undo. Speaker assignment conflicts require refreshing and trying again.

## Prerequisites

Install Git, Node.js/npm, and a compatible 64-bit Python on Windows. Python 3.12 is a reasonable starting point, not a strict lock. Native packages such as Torch, torchaudio, PyAudioWPatch, and pyannote must support the selected Python version.

## Install

On Windows, `kur.bat` in the project root automates the first-time setup below (checks `npm`, tries working interpreters in order: `py -3.12` → `py -3.11` → `py -3` → `python`, creates `.venv`, installs requirements, copies `.env.example` to `.env`). Run it by double-click or from `cmd`.

For a manual install, clone the repository and run the commands below from the repository root:

```bash
git clone https://github.com/dorukakindev/whisper-live-translator.git
cd whisper-live-translator
```

Windows (PowerShell):

```powershell
npm ci --no-audit --no-fund
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m pip install pyflakes
if (-not (Test-Path -LiteralPath .env)) {
    Copy-Item -LiteralPath .env.example -Destination .env
}
notepad .env
```

Linux/macOS (development setup only — backend and UI work; the supported end-user workflow, WASAPI system-audio loopback capture, `.bat` launchers, and the packaged exe, is Windows):

```bash
npm ci --no-audit --no-fund
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip install pyflakes
[ -f .env ] || cp .env.example .env
$EDITOR .env
```

If Python 3.12 is unavailable, use another compatible interpreter. Recreate the virtual environment after moving to a new Windows installation; do not copy an old `.venv`.

Claude support uses the official Anthropic API. Set `ANTHROPIC_API_KEY` in `.env`, or select **Claude (Anthropic)** under **AI provider** and enter the key in the local settings panel. OpenAI remains available separately; the two credentials are never forwarded to each other.

Add only credentials for features you use. Never paste credentials into Git commands, remote URLs, documentation, issues, logs, or screenshots. Leave `HOST=127.0.0.1`.

## Validate native imports

```powershell
.venv\Scripts\python.exe -c "import torch; print(torch.__version__)"
.venv\Scripts\python.exe -c "import faster_whisper; print('faster-whisper import OK')"
```

For DLL failures, confirm that Python and native packages are 64-bit and compatible. Use official package sources, never third-party DLL download sites. For NVIDIA acceleration, follow the official PyTorch selector and rerun validation.

## Start

On Windows, `başlat.bat` in the project root is the normal double-click launcher (checks that the environment exists, then runs the app); it is equivalent to `npm start`, which starts Electron plus the Python backend. Use the project Python executable (`python buyedektir.py`) for backend-only work.

Speaker diarization is optional and lazy-loaded. It requires an appropriate Hugging Face token and acceptance of model-specific access terms.

### Speaker identities in Discord and group calls

Enable speaker recognition in Settings and configure Hugging Face model access there. The existing `pyannote/speaker-diarization-3.1` pipeline requires access to its segmentation model as well. The supported library range is `pyannote.audio>=3.1.1,<5`; rerun the normal installer if an older library is installed.

Whisper Pro matches voice embeddings across audio clips, keeps up to 32 voice identities in backend memory, and displays speaker changes within a transcript when word timing is available. Rename a person in the speaker list to update their visible turns and saved history. Stop/start capture keeps matching memory. **Reset speakers** or restarting the backend clears voice matching; historical names are not automatically linked to new voices after a restart. Voice vectors are not written to speaker profiles or transcripts.

Short, overlapping, or ambiguous speech can remain **Speaker unclear**. Playback is a mixed signal, so labels are estimates rather than Discord account identities. Accurate words and timing still depend on both models; synthetic test results are not a live Discord accuracy guarantee.

## Update

```powershell
git pull --ff-only
npm ci --no-audit --no-fund
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Preserve `.env` and local data. Restart after Python/template changes. Rebuild `dist` if using a packaged copy.
