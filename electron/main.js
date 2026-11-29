import {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  clipboard,
  shell,
  screen,
  Menu,
  Tray,
  nativeImage,
  session
} from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec, execFile, spawn } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal');
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

let mainWindow = null;
let widgetWindow = null;
let tray = null;
let currentHotkey = 'Super+H';
let wakeWordProcess = null;
let isWidgetModeActive = false;
let lastWidgetState = {
  isRecording: false,
  status: 'idle',
  statusText: 'Ready',
  hotkey: 'Super+H'
};

function resolveAssetPath(filename) {
  const candidates = [
    path.join(__dirname, '../dist', filename),
    path.join(__dirname, '../public', filename),
    path.join(process.resourcesPath || '', filename)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.join(__dirname, '../public', filename);
}

function resolveLinuxPasteHelper() {
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'bin', 'linux-paste') : null,
    path.join(__dirname, '../build/bin/linux-paste'),
    process.env.SNAP ? path.join(process.env.SNAP, 'bin', 'linux-paste') : null
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function detectLinuxSessionType() {
  if (process.platform !== 'linux') return process.platform;
  const sessionType = (process.env.XDG_SESSION_TYPE || '').toLowerCase();
  if (sessionType === 'wayland' || sessionType === 'x11') {
    return sessionType;
  }
  if (process.env.WAYLAND_DISPLAY) return 'wayland';
  if (process.env.DISPLAY) return 'x11';
  return 'unknown';
}

function execFileAsync(command, args = [], timeoutMs = 4000) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        error: error ? error.message : null,
        stdout: stdout ? stdout.toString().trim() : '',
        stderr: stderr ? stderr.toString().trim() : ''
      });
    });
  });
}

function showSettingsMode() {
  isWidgetModeActive = false;
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.hide();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.setFocusable(true);
    mainWindow.focus();
    mainWindow.webContents.send('switch-view', 'settings');
  }
}

function createWidgetWindow() {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    return widgetWindow;
  }

  const iconPath = resolveAssetPath('favicon.png');
  const cursorPoint = screen.getCursorScreenPoint();
  const activeDisplay = screen.getDisplayNearestPoint(cursorPoint) || screen.getPrimaryDisplay();
  const { x: workX, y: workY, width: workWidth } = activeDisplay.workArea;
  const orbWindowSize = 68;
  const targetX = Math.floor(workX + (workWidth - orbWindowSize) / 2);
  const targetY = Math.floor(workY + 28);

  widgetWindow = new BrowserWindow({
    width: orbWindowSize,
    height: orbWindowSize,
    x: targetX,
    y: targetY,
    title: 'Vox Scribe',
    icon: iconPath,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false
    },
    show: false
  });

  const isDev = process.argv.includes('--dev') || (!app.isPackaged && process.env.NODE_ENV === 'development');
  const showOrb = () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) return;
    widgetWindow.setAlwaysOnTop(true, 'screen-saver');
    widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    widgetWindow.webContents.send('widget-state-update', {
      ...lastWidgetState,
      hotkey: currentHotkey
    });
    if (isWidgetModeActive) {
      widgetWindow.showInactive();
    }
  };

  widgetWindow.webContents.once('did-finish-load', showOrb);

  if (isDev) {
    widgetWindow.loadURL('http://127.0.0.1:5899/#widget-orb').catch(() => {
      widgetWindow.loadFile(path.join(__dirname, '../dist/index.html'), { hash: 'widget-orb' });
    });
  } else {
    widgetWindow.loadFile(path.join(__dirname, '../dist/index.html'), { hash: 'widget-orb' });
  }

  widgetWindow.on('closed', () => {
    widgetWindow = null;
  });

  return widgetWindow;
}

function showWidgetMode() {
  isWidgetModeActive = true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
  const win = createWidgetWindow();
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.send('widget-state-update', {
      ...lastWidgetState,
      hotkey: currentHotkey
    });
    win.showInactive();
  }
}

function updateTrayMenu() {
  if (!tray) return;

  const contextMenu = Menu.buildFromTemplate([
    {
      label: `Toggle Dictation (${currentHotkey})`,
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('hotkey-triggered');
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Open Settings',
      click: () => {
        showSettingsMode();
      }
    },
    {
      label: 'Floating Widget Mode',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('switch-view', 'widget');
        }
        showWidgetMode();
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Vox Scribe',
      click: () => {
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
}

function createTray() {
  if (tray) return;
  try {
    const iconPath = resolveAssetPath('favicon.png');
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) return;

    tray = new Tray(icon.resize({ width: 22, height: 22 }));
    tray.setToolTip('Vox Scribe — AI Voice Dictation');
    updateTrayMenu();

    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (isWidgetModeActive || !mainWindow.isVisible()) {
        showSettingsMode();
      } else {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  } catch (err) {
    console.warn('System tray unavailable in this desktop environment:', err.message);
  }
}

function registerHotkey(shortcut) {
  globalShortcut.unregisterAll();

  try {
    const success = globalShortcut.register(shortcut, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('hotkey-triggered');
      }
    });

    if (success) {
      currentHotkey = shortcut;
      lastWidgetState = { ...lastWidgetState, hotkey: currentHotkey };
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.webContents.send('widget-state-update', lastWidgetState);
      }
      updateTrayMenu();
      console.log(`Registered global hotkey: ${shortcut}`);
      return { success: true, shortcut: currentHotkey };
    }

    console.error(`Failed to register global hotkey: ${shortcut}`);
    return {
      success: false,
      shortcut: currentHotkey,
      error: `Could not register shortcut "${shortcut}" (it may be in use by your desktop environment).`
    };
  } catch (err) {
    console.error('Error registering global hotkey:', err);
    return { success: false, shortcut: currentHotkey, error: err.message };
  }
}

async function createWindow() {
  const iconPath = resolveAssetPath('favicon.png');

  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 820,
    height: 640,
    minWidth: 480,
    minHeight: 400,
    title: 'Vox Scribe',
    icon: iconPath,
    frame: true,
    autoHideMenuBar: true,
    transparent: false,
    alwaysOnTop: false,
    hasShadow: true,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false
    },
    show: false
  });

  mainWindow.setMenuBarVisibility(false);

  // Simple load retry mechanism for dev mode (waits for Vite server)
  const devUrl = 'http://127.0.0.1:5899';
  const maxRetries = 20;
  const retryDelay = 500;

  const showInitialWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (process.argv.includes('--widget')) {
      mainWindow.webContents.send('switch-view', 'widget');
      showWidgetMode();
    } else {
      mainWindow.show();
    }
  };

  const loadUrlWithRetry = async (url) => {
    for (let i = 0; i < maxRetries; i++) {
      try {
        await mainWindow.loadURL(url);
        showInitialWindow();
        return;
      } catch {
        console.log(`Vite dev server not ready yet. Retrying in ${retryDelay}ms... (${i + 1}/${maxRetries})`);
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      }
    }

    // Fallback to build index
    try {
      await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
      showInitialWindow();
    } catch (err) {
      console.error('Failed to load build fallback:', err);
    }
  };

  const isDev = process.argv.includes('--dev') || (!app.isPackaged && process.env.NODE_ENV === 'development');
  const openDebugTools = isDev || process.env.VOX_DEBUG === '1';

  if (isDev) {
    loadUrlWithRetry(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
      .then(() => {
        showInitialWindow();
        if (openDebugTools) {
          mainWindow.webContents.openDevTools();
        }
      })
      .catch((err) => {
        console.error('Failed to load production index.html:', err);
      });
  }

  // Register hotkey on load
  registerHotkey(currentHotkey);

  mainWindow.on('closed', () => {
    stopWakeWordListener();
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.destroy();
      widgetWindow = null;
    }
    mainWindow = null;
  });
}

// Ensure single instance
const additionalData = { myKey: 'VoxScribe' };
const isPrimaryInstance = app.requestSingleInstanceLock(additionalData);

if (!isPrimaryInstance) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    const isSilentToggle = Array.isArray(argv) && argv.includes('--toggle');
    const wantsWidget = Array.isArray(argv) && argv.includes('--widget');

    if (wantsWidget) {
      mainWindow.webContents.send('switch-view', 'widget');
      showWidgetMode();
      return;
    }

    // Toggle recording on second instance launch attempt
    mainWindow.webContents.send('hotkey-triggered');

    if (!isSilentToggle) {
      showSettingsMode();
    }
  });

  app.whenReady().then(() => {
    // Allow microphone & clipboard permissions in Electron renderer
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      const allowed = ['media', 'microphone', 'audioCapture', 'clipboard-read', 'clipboard-sanitized-write'];
      return allowed.includes(permission);
    });

    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      const allowed = ['media', 'microphone', 'audioCapture', 'clipboard-read', 'clipboard-sanitized-write'];
      callback(allowed.includes(permission));
    });

    createWindow();
    createTray();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopWakeWordListener();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

// IPC communication handlers
ipcMain.on('set-widget-mode', (_event, enabled) => {
  if (enabled) {
    showWidgetMode();
  } else {
    showSettingsMode();
  }
});

ipcMain.on('widget-state-sync', (_event, state) => {
  if (!state || typeof state !== 'object') return;
  lastWidgetState = {
    ...lastWidgetState,
    ...state,
    hotkey: state.hotkey || currentHotkey
  };
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget-state-update', lastWidgetState);
  }
});

ipcMain.on('widget-toggle-recording', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hotkey-triggered');
  }
});

ipcMain.on('widget-move-by', (_event, dx, dy) => {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  const [x, y] = widgetWindow.getPosition();
  const nextX = Math.round(x + Number(dx || 0));
  const nextY = Math.round(y + Number(dy || 0));
  widgetWindow.setPosition(nextX, nextY);
});

ipcMain.on('widget-context-menu', () => {
  const menu = Menu.buildFromTemplate([
    {
      label: lastWidgetState.isRecording
        ? `Stop & Transcribe (${currentHotkey})`
        : `Start Recording (${currentHotkey})`,
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('hotkey-triggered');
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Open Settings',
      click: () => {
        showSettingsMode();
      }
    },
    {
      label: 'Quit Vox Scribe',
      click: () => {
        app.quit();
      }
    }
  ]);
  menu.popup({ window: widgetWindow || mainWindow || undefined });
});

ipcMain.on('resize-window', (_event, width, height) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const isWidgetMode = width < 400 && height < 100;
  const cursorPoint = screen.getCursorScreenPoint();
  const activeDisplay = screen.getDisplayNearestPoint(cursorPoint) || screen.getPrimaryDisplay();
  const { x: workX, y: workY, width: workWidth, height: workHeight } = activeDisplay.workArea;

  if (isWidgetMode) {
    mainWindow.setMenuBarVisibility(false);
    mainWindow.setMinimumSize(width, height);
    mainWindow.setResizable(false);
    mainWindow.setContentSize(width, height);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    mainWindow.setFocusable(false);

    const targetX = Math.floor(workX + (workWidth - width) / 2);
    const targetY = Math.floor(workY + 48);
    mainWindow.setPosition(targetX, targetY);
  } else {
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(480, 400);
    mainWindow.setContentSize(width, height);
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setVisibleOnAllWorkspaces(false);
    mainWindow.setFocusable(true);

    const targetX = Math.floor(workX + (workWidth - width) / 2);
    const targetY = Math.floor(workY + Math.max(24, (workHeight - height) / 2));
    mainWindow.setPosition(targetX, targetY);
    mainWindow.focus();
  }
});

ipcMain.on('set-always-on-top', (_event, alwaysOnTop) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(alwaysOnTop, 'screen-saver');
    mainWindow.setVisibleOnAllWorkspaces(Boolean(alwaysOnTop), { visibleOnFullScreen: true });
  }
});

ipcMain.on('open-external', (_event, url) => {
  if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
    shell.openExternal(url);
  }
});

ipcMain.handle('update-hotkey', (_event, shortcut) => {
  return registerHotkey(shortcut);
});

ipcMain.handle('get-platform-info', () => {
  return {
    platform: process.platform,
    sessionType: detectLinuxSessionType(),
    isSnap: Boolean(process.env.SNAP),
    hasPasteHelper: Boolean(resolveLinuxPasteHelper()),
    hasWakeWord: process.platform === 'win32'
  };
});

async function simulateLinuxPaste() {
  const sessionType = detectLinuxSessionType();
  const pasteHelper = resolveLinuxPasteHelper();

  const attempts = [];

  if (sessionType === 'wayland') {
    attempts.push({ name: 'wtype', cmd: 'wtype', args: ['-M', 'ctrl', 'v', '-m', 'ctrl'] });
    attempts.push({ name: 'ydotool', cmd: 'ydotool', args: ['key', '29:1', '47:1', '47:0', '29:0'] });
    if (process.env.DISPLAY) {
      if (pasteHelper) {
        attempts.push({ name: 'linux-paste', cmd: pasteHelper, args: [] });
      }
      attempts.push({ name: 'xdotool', cmd: 'xdotool', args: ['key', '--clearmodifiers', 'ctrl+v'] });
    }
  } else {
    if (pasteHelper) {
      attempts.push({ name: 'linux-paste', cmd: pasteHelper, args: [] });
    }
    attempts.push({ name: 'xdotool', cmd: 'xdotool', args: ['key', '--clearmodifiers', 'ctrl+v'] });
  }

  let lastError = 'No Linux input simulation backend available';
  for (const attempt of attempts) {
    const res = await execFileAsync(attempt.cmd, attempt.args, 3000);
    if (res.ok) {
      return { success: true, method: attempt.name };
    }
    lastError = `${attempt.name}: ${res.stderr || res.error || 'failed'}`;
  }

  return { success: false, reason: lastError };
}

// Cross-platform keyboard simulation via clipboard & paste
ipcMain.handle('type-text', async (_event, text) => {
  if (typeof text !== 'string' || !text.length) {
    return { success: false, reason: 'Empty text' };
  }

  if (process.platform === 'linux') {
    try {
      const oldText = clipboard.readText();
      clipboard.writeText(text);

      // Give the X11/Wayland clipboard selection a moment to settle
      await new Promise((resolve) => setTimeout(resolve, 40));

      const pasteResult = await simulateLinuxPaste();
      if (pasteResult.success) {
        setTimeout(() => {
          if (oldText) {
            clipboard.writeText(oldText);
          } else {
            clipboard.clear();
          }
        }, 300);
        return { success: true, method: pasteResult.method };
      }

      // Keep transcribed text in clipboard if automatic paste failed
      return {
        success: false,
        copiedToClipboard: true,
        reason: pasteResult.reason
      };
    } catch (err) {
      console.error('Linux paste simulation error:', err);
      try {
        clipboard.writeText(text);
      } catch {
        // Ignore secondary clipboard errors
      }
      return { success: false, copiedToClipboard: true, reason: err.message };
    }
  }

  if (process.platform === 'darwin') {
    try {
      const oldText = clipboard.readText();
      clipboard.writeText(text);
      await new Promise((resolve) => setTimeout(resolve, 40));
      const res = await execFileAsync('osascript', [
        '-e',
        'tell application "System Events" to keystroke "v" using command down'
      ]);
      if (res.ok) {
        setTimeout(() => {
          if (oldText) clipboard.writeText(oldText);
          else clipboard.clear();
        }, 250);
        return { success: true, method: 'osascript' };
      }
      return { success: false, copiedToClipboard: true, reason: res.stderr || res.error };
    } catch (err) {
      return { success: false, copiedToClipboard: true, reason: err.message };
    }
  }

  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      try {
        const oldText = clipboard.readText();
        clipboard.writeText(text);

        const psCommand = `powershell -NoProfile -Command "(New-Object -ComObject WScript.Shell).SendKeys('^v')"`;

        exec(psCommand, (error) => {
          if (error) {
            resolve({ success: false, copiedToClipboard: true, reason: error.message });
            return;
          }
          setTimeout(() => {
            if (oldText) {
              clipboard.writeText(oldText);
            } else {
              clipboard.clear();
            }
            resolve({ success: true, method: 'powershell' });
          }, 150);
        });
      } catch (err) {
        console.error('Error typing text:', err);
        resolve({ success: false, copiedToClipboard: true, error: err.message });
      }
    });
  }

  clipboard.writeText(text);
  return { success: false, copiedToClipboard: true, reason: 'Unsupported platform' };
});

// Proxy OpenRouter chat completions (bypasses browser CORS checks)
ipcMain.handle('openrouter-chat-completion', async (_event, { apiKey, model, messages }) => {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://voxscribe.app',
        'X-Title': 'VoxScribe'
      },
      body: JSON.stringify({
        model,
        messages
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter HTTP ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    return { success: true, data };
  } catch (err) {
    console.error('Proxy chat completion error:', err);
    return { success: false, error: err.message };
  }
});

// Proxy OpenRouter Whisper audio transcription (bypasses browser CORS checks)
ipcMain.handle('openrouter-audio-transcription', async (_event, { apiKey, base64Audio, format }) => {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'openai/whisper-1',
        input_audio: {
          data: base64Audio,
          format
        }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter Whisper HTTP ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    return { success: true, data };
  } catch (err) {
    console.error('Proxy transcription error:', err);
    return { success: false, error: err.message };
  }
});

function startWakeWordListener() {
  if (wakeWordProcess) return;
  if (process.platform !== 'win32') {
    // Native System.Speech wake word is Windows-only; Linux uses global shortcuts / tray / --toggle
    return;
  }

  const psCommand = `
    Add-Type -AssemblyName System.Speech
    $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
    try {
      $rec.SetInputToDefaultAudioDevice()
    } catch {
      Write-Output "ERROR"
      exit 1
    }
    $c = New-Object System.Speech.Recognition.Choices
    $c.Add(@('vox scribe', 'box scribe'))
    $gb = New-Object System.Speech.Recognition.GrammarBuilder $c
    $g = New-Object System.Speech.Recognition.Grammar $gb
    $rec.LoadGrammar($g)
    while ($true) {
      $r = $rec.Recognize()
      if ($r) {
        Write-Output "WAKE_WORD_DETECTED"
      }
    }
  `;

  try {
    wakeWordProcess = spawn('powershell', ['-NoProfile', '-Command', psCommand]);

    wakeWordProcess.on('error', (err) => {
      console.error('Wake word process error:', err.message);
      wakeWordProcess = null;
    });

    wakeWordProcess.stdout.on('data', (data) => {
      const message = data.toString().trim();
      if (message.includes('WAKE_WORD_DETECTED')) {
        console.log('Wake word heard via PowerShell!');
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('hotkey-triggered');
        }
      }
    });

    wakeWordProcess.on('close', () => {
      wakeWordProcess = null;
    });
  } catch (err) {
    console.error('Failed to spawn wake word process:', err);
    wakeWordProcess = null;
  }
}

function stopWakeWordListener() {
  if (!wakeWordProcess) return;

  const proc = wakeWordProcess;
  wakeWordProcess = null;

  try {
    if (process.platform === 'win32' && proc.pid) {
      exec(`taskkill /F /PID ${proc.pid}`);
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    try {
      proc.kill();
    } catch {
      // Ignore already exited process
    }
  }
}

ipcMain.on('start-wake-word', () => {
  startWakeWordListener();
});

ipcMain.on('stop-wake-word', () => {
  stopWakeWordListener();
});
