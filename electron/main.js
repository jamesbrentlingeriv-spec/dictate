import { app, BrowserWindow, ipcMain, globalShortcut, clipboard, shell, screen } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec, spawn } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let currentHotkey = 'Ctrl+Alt+D';

function registerHotkey(shortcut) {
  globalShortcut.unregisterAll();
  
  try {
    const success = globalShortcut.register(shortcut, () => {
      if (mainWindow) {
        mainWindow.webContents.send('hotkey-triggered');
      }
    });
    
    if (success) {
      currentHotkey = shortcut;
      console.log(`Registered global hotkey: ${shortcut}`);
    } else {
      console.error(`Failed to register global hotkey: ${shortcut}`);
    }
  } catch (err) {
    console.error('Error registering global hotkey:', err);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    icon: path.join(__dirname, '../public/favicon.png'),
    frame: true,
    transparent: false,
    alwaysOnTop: false,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
    show: false,
  });

  // Simple load retry mechanism for dev mode (waits for Vite server)
  const devUrl = 'http://127.0.0.1:5899';
  const maxRetries = 20;
  const retryDelay = 500;

  const loadUrlWithRetry = async (url) => {
    for (let i = 0; i < maxRetries; i++) {
      try {
        await mainWindow.loadURL(url);
        mainWindow.show();
        return;
      } catch (err) {
        console.log(`Vite dev server not ready yet. Retrying in ${retryDelay}ms... (${i + 1}/${maxRetries})`);
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      }
    }
    
    // Fallback to build index
    try {
      await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
      mainWindow.show();
    } catch (err) {
      console.error('Failed to load build fallback:', err);
    }
  };

  const isDev = process.argv.includes('--dev') || (!app.isPackaged && process.env.NODE_ENV === 'development');

  if (isDev) {
    loadUrlWithRetry(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
      .then(() => {
        mainWindow.show();
        mainWindow.webContents.openDevTools();
      });
  }

  // Register hotkey on load
  registerHotkey(currentHotkey);

  mainWindow.on('closed', () => {
    stopWakeWordListener();
    mainWindow = null;
  });
}

// Ensure single instance
const additionalData = { myKey: 'VoxScribe' };
const isPrimaryInstance = app.requestSingleInstanceLock(additionalData);

if (!isPrimaryInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      // Toggle recording on second instance launch attempt
      mainWindow.webContents.send('hotkey-triggered');
      
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();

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
});

// IPC communication handlers
ipcMain.on('resize-window', (event, width, height) => {
  if (mainWindow) {
    mainWindow.setSize(width, height);
    // Center window and disable focus if switching to dictation mode (very tiny)
    if (width < 400 && height < 100) {
      mainWindow.setFocusable(false);
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width: scrWidth } = primaryDisplay.workAreaSize;
      // Position at top center
      mainWindow.setPosition(Math.floor((scrWidth - width) / 2), 60);
    } else {
      mainWindow.setFocusable(true);
      mainWindow.focus();
    }
  }
});

ipcMain.on('set-always-on-top', (event, alwaysOnTop) => {
  if (mainWindow) {
    mainWindow.setAlwaysOnTop(alwaysOnTop, 'screen-saver');
  }
});

ipcMain.on('open-external', (event, url) => {
  shell.openExternal(url);
});

ipcMain.handle('update-hotkey', (event, shortcut) => {
  registerHotkey(shortcut);
  return currentHotkey;
});

// Windows keyboard simulation via clipboard & paste (SendKeys)
ipcMain.handle('type-text', async (event, text) => {
  if (process.platform !== 'win32') {
    console.error('Typing simulation only supported on Windows in this implementation.');
    return { success: false, reason: 'Unsupported platform' };
  }

  return new Promise((resolve) => {
    try {
      // 1. Save original clipboard text
      const oldText = clipboard.readText();
      
      // 2. Set clipboard to transcribed text
      clipboard.writeText(text);

      // 3. Run PowerShell to send Ctrl+V keystroke to active application
      const psCommand = `powershell -NoProfile -Command "(New-Object -ComObject WScript.Shell).SendKeys('^v')"`;
      
      exec(psCommand, (error) => {
        // 4. Restore original clipboard content after a brief delay
        setTimeout(() => {
          if (oldText) {
            clipboard.writeText(oldText);
          } else {
            clipboard.clear();
          }
          resolve({ success: !error });
        }, 150);
      });
    } catch (err) {
      console.error('Error typing text:', err);
      resolve({ success: false, error: err.message });
    }
  });
});

// Proxy OpenRouter chat completions (bypasses browser CORS checks)
ipcMain.handle('openrouter-chat-completion', async (event, { apiKey, model, messages }) => {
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
        model: model,
        messages: messages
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
ipcMain.handle('openrouter-audio-transcription', async (event, { apiKey, base64Audio, format }) => {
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
          format: format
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

let wakeWordProcess = null;

function startWakeWordListener() {
  if (wakeWordProcess) return;
  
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
    
    wakeWordProcess.stdout.on('data', (data) => {
      const message = data.toString().trim();
      if (message.includes('WAKE_WORD_DETECTED')) {
        console.log('Wake word heard via PowerShell!');
        if (mainWindow) {
          mainWindow.webContents.send('hotkey-triggered');
        }
      }
    });
    
    wakeWordProcess.on('close', () => {
      wakeWordProcess = null;
    });
  } catch (err) {
    console.error('Failed to spawn wake word process:', err);
  }
}

function stopWakeWordListener() {
  if (wakeWordProcess) {
    try {
      exec('taskkill /F /PID ' + wakeWordProcess.pid);
    } catch (e) {
      wakeWordProcess.kill();
    }
    wakeWordProcess = null;
  }
}

ipcMain.on('start-wake-word', () => {
  startWakeWordListener();
});

ipcMain.on('stop-wake-word', () => {
  stopWakeWordListener();
});
