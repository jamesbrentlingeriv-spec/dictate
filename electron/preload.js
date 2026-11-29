const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  platform: process.platform,

  // Legacy resize/alwaysOnTop plus dedicated frameless minimal widget orb
  resizeWindow: (width, height) => ipcRenderer.send('resize-window', width, height),
  setAlwaysOnTop: (alwaysOnTop) => ipcRenderer.send('set-always-on-top', alwaysOnTop),
  setWidgetMode: (enabled) => ipcRenderer.send('set-widget-mode', Boolean(enabled)),
  syncWidgetState: (state) => ipcRenderer.send('widget-state-sync', state),
  onWidgetStateUpdate: (callback) => {
    ipcRenderer.removeAllListeners('widget-state-update');
    ipcRenderer.on('widget-state-update', (_event, state) => callback(state));
  },
  widgetToggleRecording: () => ipcRenderer.send('widget-toggle-recording'),
  widgetMoveBy: (dx, dy) => ipcRenderer.send('widget-move-by', dx, dy),
  widgetShowMenu: () => ipcRenderer.send('widget-context-menu'),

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
