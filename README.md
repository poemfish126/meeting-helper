# Meeting Helper

A desktop AI assistant for meetings and calls. Meeting Helper transcribes the conversation, can read your screen, and shows answers, summaries and suggestions in a small floating window. You choose the AI provider and the speech-to-text service, or run everything on your own computer.

Meeting Helper is based on [Cheating Daddy](https://github.com/sohzm/cheating-daddy) by sohzm and is released under the same license, [GPL-3.0](LICENSE).

## Features

- **Any AI provider:** Claude, Gemini, OpenAI, Grok, Mistral, Cohere, Perplexity, Groq and OpenRouter, a local Ollama server or any OpenAI-compatible server, a custom REST API, or a command-line tool such as Claude Code, Codex, Gemini CLI or Qwen Code.
- **Your choice of transcription:** Whisper on your own computer (downloaded on first use), or Groq, OpenAI, Gemini or any OpenAI-compatible server.
- **Fully local mode:** Local AI runs both transcription and answers on your machine, with no API key.
- **Prompts and files:** pick a preset (General, Interview, Coding, Meeting, Sales call, Translation) or write your own, and attach documents for context.
- **Screen questions:** ask about the whole screen or a region you select.
- **History:** sessions are saved locally, with meeting notes generated from the transcript.
- **Window controls:** adjustable opacity, click-through, keyboard-driven positioning, and an optional setting to hide the window from screenshots and screen sharing.

## Getting started

```bash
git clone https://github.com/poemfish126/meeting-helper.git
cd meeting-helper
npm install
npm start
```

1. Open **Providers** and choose an AI provider and model, add its API key, and choose a transcription service.
2. Optionally open **Prompts and files** to pick a prompt or attach documents.
3. Press **Start** on **Home**.

To run without any API key, choose **Use local AI** on Home instead.

On macOS, allow microphone and screen recording access when asked. The app checks these permissions at startup and links to the right System Settings page.

## Keyboard shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Start session / ask about screen | `Cmd` `Ctrl` `Shift` `1` | `Ctrl` `Alt` `Shift` `1` |
| Capture a region | `Cmd` `Ctrl` `Shift` `2` | `Ctrl` `Alt` `Shift` `2` |
| Push to talk | `Cmd` `Ctrl` `Shift` `5` | `Ctrl` `Alt` `Shift` `5` |
| Previous / next response | `Cmd` `Ctrl` `Shift` `6` / `7` | `Ctrl` `Alt` `Shift` `6` / `7` |
| Scroll response | `Cmd` `Ctrl` `Shift` `Up` / `Down` | `Ctrl` `Alt` `Shift` `Up` / `Down` |
| Show or hide the window | `Cmd` `Option` `Shift` `1` | `Ctrl` `Shift` `1` |
| Toggle click-through | `Cmd` `Option` `Shift` `2` | `Ctrl` `Shift` `2` |
| Toggle see-through | `Cmd` `Option` `Shift` `3` | `Ctrl` `Shift` `3` |
| Move the window | `Cmd` `Option` `Shift` + arrow keys | `Ctrl` `Shift` + arrow keys |
| Erase all data and quit | `Cmd` `Option` `Shift` `E` | `Ctrl` `Shift` `E` |

Every shortcut can be changed in **Settings**.

## Development

- `npm start` runs the app in development mode.
- `npm test` runs the test suite.
- `npm run make` builds installers with Electron Forge.

Audio capture uses [SystemAudioDump](https://github.com/Mohammed-Yasin-Mulla/Sound) on macOS and loopback capture on Windows. Linux support is experimental and uses microphone input only.

Settings, API keys and history are stored in `~/Library/Application Support/meeting-helper-config` on macOS, `%APPDATA%\meeting-helper-config` on Windows and `~/.config/meeting-helper-config` on Linux. Settings from an earlier Cheating Daddy install are moved there on first launch.

## License

[GPL-3.0](LICENSE). Based on [Cheating Daddy](https://github.com/sohzm/cheating-daddy).
