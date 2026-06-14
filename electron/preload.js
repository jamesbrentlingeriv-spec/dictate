const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  
  // Let renderer know if it should switch between tiny float or full settings
  resizeWindow: (width, height) => ipcRenderer.send('resize-window', width, height),
  setAlwaysOnTop: (alwaysOnTop) => ipcRenderer.send('set-always-on-top', alwaysOnTop),
  
  // Register a listener for global hotkeys triggered from OS
  onHotkeyTriggered: (callback) => {
    // Remove existing listener to prevent duplicates
    ipcRenderer.removeAllListeners('hotkey-triggered');
    ipcRenderer.on('hotkey-triggered', () => callback());
  },
  
  // Trigger keyboard simulation
  typeText: (text) => ipcRenderer.invoke('type-text', text),
  
  // Update the global shortcut key combination
  updateHotkey: (shortcut) => ipcRenderer.invoke('update-hotkey', shortcut),
  
  // Open external links in native browser
  openExternal: (url) => ipcRenderer.send('open-external', url),
  proxyChatCompletion: (payload) => ipcRenderer.invoke('openrouter-chat-completion', payload),
  proxyAudioTranscription: (payload) => ipcRenderer.invoke('openrouter-audio-transcription', payload),
  startWakeWord: () => ipcRenderer.send('start-wake-word'),
  stopWakeWord: () => ipcRenderer.send('stop-wake-word')
});
