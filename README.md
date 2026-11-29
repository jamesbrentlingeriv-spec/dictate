# Vox Scribe (Linux Desktop)

AI-driven system-wide voice dictation and cleanup desktop application built with React, Vite, and Electron — packaged for Linux as a **Snap** (`core24`) and **Debian (`.deb`)** package.

## Linux Features

- **Native X11 auto-paste (`linux-paste`)**: Self-contained X11/XTest helper bundled with the app (no external `xdotool` install required). Automatically sends `Ctrl+Shift+V` when a Linux terminal emulator is focused and `Ctrl+V` for all other applications, while preserving your existing clipboard.
- **Wayland support**: Uses `wtype` or `ydotool` when installed, or falls back to XWayland / safe clipboard copy. Also supports `--toggle` so you can bind a native GNOME/KDE/Hyprland/Cinnamon shortcut to `vox-scribe --toggle`.
- **Global shortcuts & system tray**: System-wide recording hotkey (default `Super+H` — press once to start recording, press again to stop and transcribe), floating always-on-top dictation widget, and native desktop tray menu.
- **OpenRouter Whisper + LLM cleanup**: Records microphone audio via Chromium/Electron `MediaRecorder`, transcribes via OpenRouter Whisper, and optionally refines filler words/grammar via OpenRouter LLMs.

## Installing the Built Packages

### Snap (Preferred — `core24`, strict confinement)

```bash
sudo snap install --dangerous ./release/vox-scribe_1.0.0_amd64.snap
sudo snap connect vox-scribe:audio-record
```

Launch from your application menu or terminal:

```bash
vox-scribe            # Open settings window
vox-scribe --widget   # Launch directly in floating widget mode
vox-scribe --toggle   # Toggle dictation in the running instance without stealing focus
```

### Debian / Ubuntu / Linux Mint (`.deb`)

```bash
sudo apt install ./release/vox-scribe_1.0.0_amd64.deb
```

## Building from Source (Linux)

Requires **Node.js 20+** (Node 22 LTS recommended), `gcc`, and `snap` (for `.snap` packing).

```bash
npm install

# Build both Snap (.snap) and Debian (.deb) packages into release/
npm run dist:linux

# Or build individually:
npm run dist:snap
npm run dist:deb
```

A standard Snapcraft 8 manifest is also provided at `snap/snapcraft.yaml` if you prefer building with `snapcraft`.

## Development

```bash
npm run dev           # Start Vite dev server (127.0.0.1:5899)
npm run electron:dev  # Launch Electron pointing at Vite dev server
npm run lint          # Run ESLint
```
