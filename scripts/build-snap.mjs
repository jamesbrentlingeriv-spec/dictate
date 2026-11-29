import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const snapArch = process.arch === 'arm64' ? 'arm64' : 'amd64';

const unpackedDir = path.join(rootDir, 'release', process.arch === 'arm64' ? 'linux-arm64-unpacked' : 'linux-unpacked');
if (!fs.existsSync(unpackedDir)) {
  console.error(`Expected unpacked Electron directory at ${unpackedDir}. Run "npm run dist:dir" first.`);
  process.exit(1);
}

const stageDir = path.join(rootDir, 'release', 'snap-stage');
fs.rmSync(stageDir, { recursive: true, force: true });

const dirsToCreate = [
  'app',
  'bin',
  'meta/gui',
  'snap/command-chain',
  'gnome-platform',
  'gpu-2404',
  'data-dir/themes',
  'data-dir/icons',
  'data-dir/sounds'
];

for (const rel of dirsToCreate) {
  fs.mkdirSync(path.join(stageDir, rel), { recursive: true });
}

console.log(`Staging Electron bundle from ${unpackedDir}...`);
fs.cpSync(unpackedDir, path.join(stageDir, 'app'), {
  recursive: true,
  verbatimSymlinks: true,
  filter: (src) => path.basename(src) !== 'chrome-sandbox'
});

// Copy native X11 paste helper into $SNAP/bin/linux-paste as well as app/resources/bin/linux-paste
const pasteHelperSrc = path.join(rootDir, 'build', 'bin', 'linux-paste');
if (fs.existsSync(pasteHelperSrc)) {
  const pasteHelperDst = path.join(stageDir, 'bin', 'linux-paste');
  fs.copyFileSync(pasteHelperSrc, pasteHelperDst);
  fs.chmodSync(pasteHelperDst, 0o755);
}

// Copy application icon for desktop entry
const iconSrc = path.join(rootDir, 'public', 'android-chrome-512x512.png');
fs.copyFileSync(iconSrc, path.join(stageDir, 'meta', 'gui', 'vox-scribe.png'));

// Command-chain helpers matching Canonical's core24 + gnome-46-2404 + mesa-2404 convention
const runHelper = `#!/bin/bash

if [ -z "$1" ]; then
    echo "run <command>"
    exit 1
fi

if [ -z "\${SNAP}" ]; then
    echo "Not running inside a snap context: SNAP not declared"
    exit 2
fi

if [ ! -f "$1" ]; then
    echo "Content snap command-chain for $1 not found: ensure slot is connected"
    exit 3
fi

BASH_ARGV0=$1
shift
source "$0"
`;

const gpuWrapper = `#!/bin/bash

GPU_WRAPPER="\${SNAP}/gpu-2404/bin/gpu-2404-provider-wrapper"

if [ -z "$1" ]; then
    echo "Usage: gpu-2404-wrapper <command>"
    exit 1
fi

if [ -z "\${SNAP}" ]; then
    echo "Not running inside a snap context: SNAP not declared"
    exit 2
fi

if [ ! -f "\${GPU_WRAPPER}" ]; then
    echo "Content snap GPU wrapper '\${GPU_WRAPPER}' not found: ensure slot is connected"
    exit 3
fi

BASH_ARGV0="\${GPU_WRAPPER}"
source "\${GPU_WRAPPER}"
`;

const desktopLaunch = `#!/bin/bash

set -- "\${SNAP}/gnome-platform/command-chain/desktop-launch" "$@"
source "\${SNAP}/snap/command-chain/run"
`;

const launcher = `#!/bin/bash
set -euo pipefail

export SNAP_DESKTOP_RUNTIME="\${SNAP}/gnome-platform"
export ELECTRON_IS_DEV=0
# Clear host desktop GTK_MODULES (e.g. xapp-gtk3-module / atk-bridge) not present in strict Snap confinement
unset GTK_MODULES

# Ensure shared libraries from Electron, core24, and gnome-46-2404 are discoverable
ARCH_TRIPLET="x86_64-linux-gnu"
if [ "$(uname -m)" = "aarch64" ]; then
  ARCH_TRIPLET="aarch64-linux-gnu"
fi

export LD_LIBRARY_PATH="\${SNAP}/app:\${SNAP}/gnome-platform/usr/lib/\${ARCH_TRIPLET}:\${SNAP}/gnome-platform/lib/\${ARCH_TRIPLET}\${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# Chromium's userns/SUID sandbox conflicts with strict Snap AppArmor confinement;
# Snap itself provides the OS-level sandbox.
exec "\${SNAP}/app/vox-scribe" --no-sandbox "$@"
`;

const desktopEntry = `[Desktop Entry]
Name=Vox Scribe
Comment=AI-driven system-wide voice dictation and cleanup
Exec=vox-scribe %U
Icon=\${SNAP}/meta/gui/vox-scribe.png
Terminal=false
Type=Application
Categories=Utility;AudioVideo;Audio;Accessibility;
Keywords=dictation;voice;speech;whisper;ai;transcription;
StartupWMClass=vox-scribe
Actions=toggle-dictation;widget-mode;

[Desktop Action toggle-dictation]
Name=Toggle Dictation
Exec=vox-scribe --toggle

[Desktop Action widget-mode]
Name=Open Floating Widget
Exec=vox-scribe --widget
`;

const snapYaml = `name: vox-scribe
title: Vox Scribe
version: '${version}'
summary: AI-driven system-wide voice dictation and cleanup
description: |
  Vox Scribe is an AI voice dictation desktop application for Linux.
  Record your speech with a global shortcut or floating widget, transcribe
  with OpenRouter Whisper, optionally clean up filler words and grammar with
  an LLM, and automatically paste directly into your active Linux application.

  Tip: Grant microphone access after local installation with:
    sudo snap connect vox-scribe:audio-record
license: MIT
architectures:
- ${snapArch}
base: core24
confinement: strict
grade: stable
assumes:
- command-chain
- snapd2.43
environment:
  SNAP_DESKTOP_RUNTIME: $SNAP/gnome-platform
  GTK_USE_PORTAL: '1'
  DISABLE_WAYLAND: '0'
apps:
  vox-scribe:
    command: bin/vox-scribe
    command-chain:
    - snap/command-chain/gpu-2404-wrapper
    - snap/command-chain/desktop-launch
    plugs:
    - desktop
    - desktop-legacy
    - wayland
    - x11
    - opengl
    - gsettings
    - home
    - network
    - audio-playback
    - audio-record
    - browser-support
    - unity7
    - screen-inhibit-control
plugs:
  gnome-46-2404:
    interface: content
    target: $SNAP/gnome-platform
    default-provider: gnome-46-2404
  gpu-2404:
    interface: content
    target: $SNAP/gpu-2404
    default-provider: mesa-2404
  gtk-3-themes:
    interface: content
    target: $SNAP/data-dir/themes
    default-provider: gtk-common-themes
  icon-themes:
    interface: content
    target: $SNAP/data-dir/icons
    default-provider: gtk-common-themes
  sound-themes:
    interface: content
    target: $SNAP/data-dir/sounds
    default-provider: gtk-common-themes
layout:
  /usr/lib/x86_64-linux-gnu/libproxy:
    bind: $SNAP/gnome-platform/usr/lib/x86_64-linux-gnu/libproxy
  /usr/share/libdrm:
    bind: $SNAP/gpu-2404/libdrm
  /usr/share/drirc.d:
    symlink: $SNAP/gpu-2404/drirc.d
  /usr/share/X11/XErrorDB:
    symlink: $SNAP/gpu-2404/X11/XErrorDB
`;

function writeExecutable(relPath, content) {
  const fullPath = path.join(stageDir, relPath);
  fs.writeFileSync(fullPath, content, 'utf8');
  fs.chmodSync(fullPath, 0o755);
}

writeExecutable('snap/command-chain/run', runHelper);
writeExecutable('snap/command-chain/gpu-2404-wrapper', gpuWrapper);
writeExecutable('snap/command-chain/desktop-launch', desktopLaunch);
writeExecutable('bin/vox-scribe', launcher);

fs.writeFileSync(path.join(stageDir, 'meta', 'gui', 'vox-scribe.desktop'), desktopEntry, 'utf8');
fs.writeFileSync(path.join(stageDir, 'meta', 'snap.yaml'), snapYaml, 'utf8');
fs.chmodSync(path.join(stageDir, 'meta', 'gui', 'vox-scribe.desktop'), 0o644);
fs.chmodSync(path.join(stageDir, 'meta', 'gui', 'vox-scribe.png'), 0o644);
fs.chmodSync(path.join(stageDir, 'meta', 'snap.yaml'), 0o644);

console.log('Validating Snap metadata skeleton...');
execFileSync('snap', ['pack', '--check-skeleton', stageDir], { stdio: 'inherit' });

const outputFile = path.join(rootDir, 'release', `vox-scribe_${version}_${snapArch}.snap`);
console.log(`Packing Snap package -> ${outputFile}`);
execFileSync('snap', ['pack', stageDir, path.join(rootDir, 'release'), '--filename', path.basename(outputFile)], {
  stdio: 'inherit'
});

fs.rmSync(stageDir, { recursive: true, force: true });
console.log(`Successfully built Snap package: ${outputFile}`);
