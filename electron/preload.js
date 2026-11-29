const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  platform: process.platform,

  // Let renderer know if it should switch between tiny float or full settings
  resizeWindow: (width, height) => ipcRenderer.send('resize-window', width, height),
  setAlwaysOnTop: (alwaysOnTop) => ipcRenderer.send('set-always-on-top', alwaysOnTop),

  // Register a listener for global hotkeys triggered from OS
  onHotkeyTriggered: (callback) => {
    ipcRenderer.removeAllListeners('hotkey-triggered');
    ipcRenderer.on('hotkey-triggered', () => callback());
  },

  // Register a listener for view switches triggered from system tray or CLI flags
  onSwitchView: (callback) => {
    ipcRenderer.removeAllListeners('switch-view');
    ipcRenderer.on('switch-view', (_event, targetView) => callback(targetView));
  },

  // Trigger keyboard simulation
  typeText: (text) => ipcRenderer.invoke('type-text', text),

  // Update the global shortcut key combination
  updateHotkey: (shortcut) => ipcRenderer.invoke('update-hotkey', shortcut),

  // Query platform & Linux session info
  getPlatformInfo: () => ipcRenderer.invoke('get-platform-info'),

  // Open external links in native browser
  openExternal: (url) => ipcRenderer.send('open-external', url),
  proxyChatCompletion: (payload) => ipcRenderer.invoke('openrouter-chat-completion', payload),
  proxyAudioTranscription: (payload) => ipcRenderer.invoke('openrouter-audio-transcription', payload),
  startWakeWord: () => ipcRenderer.send('start-wake-word'),
  stopWakeWord: () => ipcRenderer.send('stop-wake-word')
});
