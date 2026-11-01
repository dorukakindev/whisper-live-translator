<div align="center">

![Whisper Pro — follow the conversation, find your next words](docs/media/readme-hero.svg)

# Whisper Pro

**Live transcription. Optional translation. Replies you can read aloud.**

A Windows conversation assistant with **Turkish-readable pronunciation** for speaking across languages.

[![Windows desktop](https://img.shields.io/badge/Windows-desktop-7296ff?style=flat-square)](docs/INSTALLATION.md)
[![Local speech recognition](https://img.shields.io/badge/speech_recognition-local-63c4b2?style=flat-square)](docs/PRIVACY.md)
[![MIT License](https://img.shields.io/badge/license-MIT-c4b5fd?style=flat-square)](LICENSE)

**[Get started](#get-started)** · [See it in action](#see-it-in-action) · [User guide](docs/USAGE.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Türkçe başlangıç](BAŞLAT.md)

</div>

---

## From listening to answering

Follow a call, video, or game through Windows system audio, or capture a microphone. Whisper transcribes locally; optional cloud services translate the text and help you compose a reply.

| 01 · Follow | 02 · Understand | 03 · Answer |
| :--- | :--- | :--- |
| Read the live transcript while speech arrives. | Translate a line when you need it, or enable continuous translation. | Pick a reply, check its Turkish meaning, and read its pronunciation aloud. |

The pronunciation line is the distinctive part: **native wording + Turkish meaning + a Turkish-friendly way to say it**. Open Reading mode for large text, or listen to the native sentence before speaking.

## See it in action

![The live conversation workspace with reply suggestions](docs/media/whisper-pro-conversation.png)

<p align="center"><sub>Reply choices and read-aloud pronunciation alongside the live conversation.</sub></p>

<table>
  <tr>
    <td width="50%"><img src="docs/media/whisper-pro-reading-mode.png" alt="Reading mode with a large Turkish-readable pronunciation line" width="100%" /></td>
    <td width="50%"><img src="docs/media/whisper-pro-game-mode.png" alt="Compact Game Mode overlay showing original speech and translation" width="100%" /></td>
  </tr>
  <tr>
    <td><strong>Read it aloud</strong><br />A focused pronunciation view with native-speech playback.</td>
    <td><strong>Keep the conversation in view</strong><br />A movable, resizable overlay for windowed or borderless games.</td>
  </tr>
</table>

<details>
<summary><strong>Watch the short interaction demo</strong></summary>

![Reply selection and Reading mode demonstration](docs/media/whisper-pro-demo.gif)

[Open the MP4](docs/media/whisper-pro-demo.mp4) · [Overlay appearance controls](docs/media/whisper-pro-game-mode-settings.png)

</details>

<sub>Screenshots and demo use the real Electron renderer with synthetic conversation data. The header illustration explains the workflow; it is not an app screenshot. The interface starts in English and can be switched to Türkçe.</sub>

## Get started

**Windows 64-bit · Git · Node.js/npm · compatible 64-bit Python**

Install from source. A prebuilt installer is not currently published in this repository's Releases.

```powershell
git clone https://github.com/dorukakindev/whisper-live-translator.git
Set-Location whisper-live-translator
.\kur.bat
```

Then start the desktop app:

```powershell
.\başlat.bat
```

1. Open **Settings**, choose **System audio** or **Microphone**, and select the expected spoken language.
2. Select and load a Whisper model. The first load may download files; start with a smaller model if your computer struggles.
3. Start listening. Add provider credentials locally only for the optional translation or reply features you use.

**Local transcription does not require an Anthropic or OpenAI API key.** Cloud-assisted replies and translation require the selected provider's credentials and may incur charges. Configure them in the app or your ignored `.env`; never put them in an issue or commit.

For prerequisites, manual installation, native-library checks, and updating, follow the **[installation guide](docs/INSTALLATION.md)**. Preserve an existing `.env` when updating.

## A workspace for the whole conversation

| Tool | What it adds |
| :--- | :--- |
| **Live preview** | Partial transcription before an utterance is finalized. |
| **Discord conversation mode** | A system-audio profile with shorter speech buffers and visible queue/processing pressure. [Behavior and measured limits](docs/DISCORD-MODE.md). |
| **Reply suggestions** | Target-language replies with Turkish meaning and readable pronunciation; Anthropic and OpenAI are supported. |
| **Your own reply** | Type or use push-to-talk to compose something yourself. |
| **Quick phrases & saved replies** | Reuse common phrases without generating a new AI answer each time. |
| **Conversation tools** | Search, correct text, summarize, and ask about the conversation. AI tools require a configured provider. |
| **TXT · JSON · SRT** | Export records returned by the transcript API for review or subtitle use. |
| **Game Mode** | An always-on-top, optionally click-through overlay; `Ctrl+Shift+O` toggles it and `Ctrl+Shift+L` locks it. |
| **Optional speaker labels** | Voice matching across clips, speaker turns within a transcript, and editable names. Requires pyannote model access; attribution remains experimental. |

[Explore the complete user guide →](docs/USAGE.md)

## What runs where?

| On your computer | Optional external services |
| :--- | :--- |
| Audio capture, Whisper transcription, conversation view, and local saved data. | Transcript text for translation, replies, summaries, or questions when those features are enabled. |
| Backend bound to `127.0.0.1` by default. | Anthropic, OpenAI, DeepL, or the compatible provider you configure. |

Local transcription does **not** make every feature offline. Local transcripts and speaker profiles can persist on disk; being ignored by Git does not delete them. [Read the privacy and data-flow guide](docs/PRIVACY.md).

## Before you rely on it

- **Active development.** Transcripts, translations, pronunciation guides, and speaker labels can be wrong.
- **Discord and group calls.** System-audio capture receives mixed playback, not Discord user identities. Current speaker labels are experimental; short exchanges and overlapping voices are not reliably attributed.

- **Performance depends on hardware.** CPU transcription is supported; larger models can lag. NVIDIA acceleration requires compatible drivers and packages.
- **Overlay limits.** Exclusive fullscreen and some anti-cheat systems may hide overlays. Game Mode does not start audio capture by itself.
- **History limits.** The current transcript API returns at most 5,000 records; export is not an unlimited archive.
- **Source and package are separate.** An existing `dist` copy does not update when source changes. Build and test a new package when needed.

Speaker matching keeps voice vectors in memory while the backend runs. Pausing or stopping capture preserves the matching memory; **Reset speakers** or closing the backend clears it. Names and attributed transcript turns can remain in local history. After a backend restart, old names are not automatically assigned to newly heard voices. Uncertain turns appear as **Speaker unclear** rather than being forced onto a known person. See the [speaker setup and usage guide](docs/INSTALLATION.md#speaker-identities-in-discord-and-group-calls).

## Documentation & contributing

| I want to… | Start here |
| :--- | :--- |
| Install or update | [Installation](docs/INSTALLATION.md) · [Türkçe başlatma](BAŞLAT.md) |
| Learn the controls | [Usage](docs/USAGE.md) |
| Fix audio, model, or startup problems | [Troubleshooting](docs/TROUBLESHOOTING.md) |
| Understand data handling | [Privacy](docs/PRIVACY.md) · [Security policy](SECURITY.md) |
| Work on the code | [Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [CI checks](https://github.com/dorukakindev/whisper-live-translator/actions) |
| Report a bug or suggest an improvement | [Open an issue](https://github.com/dorukakindev/whisper-live-translator/issues/new/choose) |

Use synthetic or redacted examples in issues. For vulnerabilities, follow [SECURITY.md](SECURITY.md) rather than posting sensitive details.

<details>
<summary><strong>Developer commands & packaging</strong></summary>

After installing dependencies:

```powershell
npm start
.venv\Scripts\python.exe buyedektir.py  # Backend only; run separately from Electron
npm run scan
git diff --check
```

Choose tests relevant to your change; commands and contribution rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

`npm run build` writes `dist/Whisper-Pro-win32-x64/`. It packages the Electron source; it does not turn a project-local Python environment into a standalone portable runtime. Retest on the target Windows machine.

</details>

---

<p align="center">Built with Electron · Flask · faster-whisper<br /><a href="LICENSE">MIT License</a> · <a href="THIRD_PARTY_NOTICES.md">Third-party notices</a></p>
