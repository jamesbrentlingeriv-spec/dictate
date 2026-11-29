import { useState, useEffect, useRef } from 'react';
import { 
  Mic, Sun, Moon, Sparkles, Cpu, 
  Keyboard, Check, AlertCircle, ExternalLink, 
  Volume2
} from 'lucide-react';

// Polyfill window.electron for WebView2
if (window.chrome?.webview && !window.electron) {
  const callbacks = [];
  
  window.chrome.webview.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'hotkey-triggered') {
        callbacks.forEach(cb => cb());
      }
    } catch (e) {
      console.error('Error parsing webview message:', e);
    }
  });

  window.electron = {
    resizeWindow: (width, height) => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'resize-window', width, height }));
    },
    setAlwaysOnTop: (alwaysOnTop) => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'set-always-on-top', alwaysOnTop }));
    },
    startWakeWord: () => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'start-wake-word' }));
    },
    stopWakeWord: () => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'stop-wake-word' }));
    },
    openExternal: (url) => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'open-external', url }));
    },
    updateHotkey: (shortcut) => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'update-hotkey', shortcut }));
      return Promise.resolve(shortcut);
    },
    typeText: (text) => {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'type-text', text }));
      return Promise.resolve({ success: true });
    },
    onHotkeyTriggered: (callback) => {
      callbacks.push(callback);
    },
    proxyChatCompletion: async ({ apiKey, model, messages }) => {
      try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://voxscribe.app',
            'X-Title': 'VoxScribe'
          },
          body: JSON.stringify({ model, messages })
        });
        const data = await response.json();
        return { success: response.ok, data, error: response.ok ? null : 'API Error' };
      } catch (e) {
        return { success: false, error: e.message };
      }
    },
    proxyAudioTranscription: async ({ apiKey, base64Audio, format }) => {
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
        const data = await response.json();
        return { success: response.ok, data, error: response.ok ? null : 'API Error' };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }
  };
}

function WidgetOrb() {
  const [orbState, setOrbState] = useState({
    isRecording: false,
    status: 'idle',
    statusText: 'Ready',
    hotkey: 'Super+H'
  });

  useEffect(() => {
    document.documentElement.classList.add('widget-orb-mode');
    document.body.classList.add('widget-orb-mode');

    if (window.electron?.onWidgetStateUpdate) {
      window.electron.onWidgetStateUpdate((nextState) => {
        if (nextState && typeof nextState === 'object') {
          setOrbState((prev) => ({ ...prev, ...nextState }));
        }
      });
    }

    return () => {
      document.documentElement.classList.remove('widget-orb-mode');
      document.body.classList.remove('widget-orb-mode');
    };
  }, []);

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();

    let lastX = e.screenX;
    let lastY = e.screenY;
    let moved = false;

    const handleMouseMove = (moveEvent) => {
      const dx = moveEvent.screenX - lastX;
      const dy = moveEvent.screenY - lastY;
      if (!moved && Math.hypot(dx, dy) > 4) {
        moved = true;
      }
      if (moved) {
        lastX = moveEvent.screenX;
        lastY = moveEvent.screenY;
        window.electron?.widgetMoveBy?.(dx, dy);
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (!moved) {
        window.electron?.widgetToggleRecording?.();
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    window.electron?.widgetShowMenu?.();
  };

  const isBusy = orbState.status === 'transcribing' || orbState.status === 'refining' || orbState.status === 'typing';
  const isDone = orbState.status === 'done';
  const isError = orbState.status === 'error';

  const orbClasses = [
    'orb-button',
    orbState.isRecording ? 'recording' : '',
    isBusy ? 'busy' : '',
    isDone ? 'done' : '',
    isError ? 'error' : ''
  ].filter(Boolean).join(' ');

  const tooltip = `${orbState.statusText} • Click or ${orbState.hotkey} to toggle • Drag to move • Right-click for Settings`;

  return (
    <div className="orb-stage">
      <button
        id="btn-widget-orb"
        type="button"
        className={orbClasses}
        onMouseDown={handleMouseDown}
        onContextMenu={handleContextMenu}
        title={tooltip}
        aria-label={orbState.isRecording ? 'Stop dictation and transcribe' : 'Start dictation'}
      >
        {isDone ? (
          <Check size={20} strokeWidth={2.5} />
        ) : orbState.isRecording ? (
          <span className="orb-stop-square" />
        ) : (
          <Mic size={20} strokeWidth={2.25} />
        )}
      </button>
    </div>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && window.location.hash === '#widget-orb') {
    return <WidgetOrb />;
  }
  return <MainApp />;
}

function MainApp() {
  // --- LocalStorage Settings Initializers ---
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('vox_apiKey') || localStorage.getItem('echo_apiKey') || '');
  const [model, setModel] = useState(() => localStorage.getItem('vox_model') || localStorage.getItem('echo_model') || 'meta-llama/llama-3-8b-instruct:free');
  const [speechEngine, setSpeechEngine] = useState(() => {
    const saved = localStorage.getItem('vox_speechEngine') || localStorage.getItem('echo_speechEngine');
    if (saved) return saved;
    return window.electron ? 'openrouter-whisper' : 'web-speech';
  });
  const [language, setLanguage] = useState(() => localStorage.getItem('vox_language') || localStorage.getItem('echo_language') || 'en-US');
  const [isLlmCleanupEnabled, setIsLlmCleanupEnabled] = useState(() => {
    const val = localStorage.getItem('vox_isLlmCleanupEnabled') || localStorage.getItem('echo_isLlmCleanupEnabled');
    return val === null ? true : val === 'true';
  });
  const [cleanupPrompt, setCleanupPrompt] = useState(() => {
    return localStorage.getItem('vox_cleanupPrompt') || localStorage.getItem('echo_cleanupPrompt') || 
      "You are an AI assistant helping with voice dictation typing. Clean up the following transcribed speech. Remove stuttering, filler words (like 'um', 'uh', 'you know', 'like'), correct any obvious grammar/spelling errors, and make it run smoothly while strictly preserving the speaker's original meaning, intent, and tone. Do not add any introductory or concluding comments, only output the cleaned-up transcript itself.";
  });
  const [hotkey, setHotkey] = useState(() => {
    const saved = localStorage.getItem('vox_hotkey') || localStorage.getItem('echo_hotkey');
    const migrated = localStorage.getItem('vox_hotkey_migrated_super_h');
    if (!migrated) {
      localStorage.setItem('vox_hotkey_migrated_super_h', 'true');
      if (!saved || saved === 'Ctrl+Alt+D') {
        return 'Super+H';
      }
    }
    return saved || 'Super+H';
  });
  const [theme, setTheme] = useState(() => localStorage.getItem('vox_theme') || localStorage.getItem('echo_theme') || 'dark');
  
  // --- View Mode State ('settings' | 'widget') ---
  const [view, setView] = useState('settings');

  // --- Runtime / Dictation States ---
  const [isRecording, setIsRecording] = useState(false);
  const [status, setStatus] = useState('idle'); // 'idle' | 'listening' | 'transcribing' | 'refining' | 'typing' | 'done' | 'error'
  const [statusText, setStatusText] = useState('Ready');
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [platformInfo, setPlatformInfo] = useState(null);

  // --- Refs for Recording & Stream ---
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const isRecordingRef = useRef(false);
  const isStartingRef = useRef(false);
  const toggleRecordingRef = useRef(null);
  const processCompletedSpeechRef = useRef(null);

  const isElectron = !!window.electron;

  // --- Synchronize LocalStorage ---
  useEffect(() => { localStorage.setItem('vox_apiKey', apiKey); }, [apiKey]);
  useEffect(() => { localStorage.setItem('vox_model', model); }, [model]);
  useEffect(() => { localStorage.setItem('vox_speechEngine', speechEngine); }, [speechEngine]);
  useEffect(() => { localStorage.setItem('vox_language', language); }, [language]);
  useEffect(() => { localStorage.setItem('vox_isLlmCleanupEnabled', isLlmCleanupEnabled.toString()); }, [isLlmCleanupEnabled]);
  useEffect(() => { localStorage.setItem('vox_cleanupPrompt', cleanupPrompt); }, [cleanupPrompt]);
  useEffect(() => { localStorage.setItem('vox_hotkey', hotkey); }, [hotkey]);
  useEffect(() => { localStorage.setItem('vox_theme', theme); }, [theme]);

  // --- Apply Theme ---
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // --- Window Configuration Sync (Dedicated minimal red orb in Electron widget mode) ---
  useEffect(() => {
    if (isElectron && window.electron.setWidgetMode) {
      window.electron.setWidgetMode(view === 'widget');
      return;
    }

    if (view === 'widget') {
      document.body.style.backgroundColor = 'transparent';
      document.body.style.backgroundImage = 'none';
      if (isElectron) {
        window.electron.resizeWindow(68, 68);
        window.electron.setAlwaysOnTop(true);
      }
    } else {
      document.body.style.backgroundColor = '';
      document.body.style.backgroundImage = '';
      if (isElectron) {
        window.electron.resizeWindow(800, 600);
        window.electron.setAlwaysOnTop(false);
      }
    }
  }, [view]);

  // --- Sync live recording/status state to the floating red orb window ---
  useEffect(() => {
    if (isElectron && window.electron.syncWidgetState) {
      window.electron.syncWidgetState({
        isRecording,
        status,
        statusText,
        hotkey
      });
    }
  }, [isElectron, isRecording, status, statusText, hotkey]);

  // --- Wake Word Listener Coordination (Electron & PWA) ---
  useEffect(() => {
    let browserWakeWordRec = null;

    if (view === 'widget' && !isRecording) {
      if (isElectron) {
        window.electron.startWakeWord();
      } else {
        // Browser PWA mode fallback
        if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
          const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
          const wakeRec = new SpeechRecognition();
          wakeRec.continuous = true;
          wakeRec.interimResults = false;
          wakeRec.lang = language;
          
          wakeRec.onresult = (event) => {
            for (let i = event.resultIndex; i < event.results.length; ++i) {
              const text = event.results[i][0].transcript.toLowerCase();
              if (text.includes('vox scribe') || text.includes('box scribe') || text.includes('voxscribe')) {
                wakeRec.stop();
                if (toggleRecordingRef.current) {
                  toggleRecordingRef.current();
                }
              }
            }
          };
          
          try {
            wakeRec.start();
            browserWakeWordRec = wakeRec;
          } catch(e) {
            console.error('Failed to start browser wake-word recognition:', e);
          }
        }
      }
    } else {
      if (isElectron) {
        window.electron.stopWakeWord();
      }
    }
    
    return () => {
      if (isElectron) {
        window.electron.stopWakeWord();
      }
      if (browserWakeWordRec) {
        try { browserWakeWordRec.stop(); } catch { /* ignore */ }
      }
    };
  }, [view, isRecording, language]);

  // --- Initialize Web Speech API Engine ---
  useEffect(() => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      console.warn('Web Speech API is not supported in this browser.');
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = language;

    rec.onstart = () => {
      isRecordingRef.current = true;
      setIsRecording(true);
      setStatus('listening');
      setStatusText('Listening...');
    };

    rec.onerror = (e) => {
      console.error('Speech recognition error:', e.error);
      if (e.error !== 'no-speech') {
        setStatus('error');
        setStatusText(`Error: ${e.error}`);
        isRecordingRef.current = false;
        setIsRecording(false);
      }
    };

    rec.onend = () => {
      isRecordingRef.current = false;
      setIsRecording(false);
    };

    rec.onresult = (event) => {
      let interim = '';
      let final = '';
      
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript;
        } else {
          interim += event.results[i][0].transcript;
        }
      }
      
      if (interim) {
        setStatusText(interim);
      }
      
      if (final && processCompletedSpeechRef.current) {
        processCompletedSpeechRef.current(final);
      }
    };

    recognitionRef.current = rec;
  }, [language]);

  // Update language on Web Speech instance dynamically
  useEffect(() => {
    if (recognitionRef.current) {
      recognitionRef.current.lang = language;
    }
  }, [language]);

  // --- Trigger Toast Notification ---
  const triggerToast = (msg) => {
    setToastMessage(msg);
    setShowToast(true);
    setTimeout(() => {
      setShowToast(false);
    }, 3500);
  };

  // --- Refine Transcribed Speech via OpenRouter ---
  const refineSpeech = async (rawText) => {
    if (!rawText || !rawText.trim()) return '';
    
    if (!apiKey) {
      triggerToast('API Key missing. Typing raw transcription.');
      return rawText;
    }

    setStatus('refining');
    setStatusText('Refining speech...');

    try {
      if (isElectron) {
        const result = await window.electron.proxyChatCompletion({
          apiKey,
          model,
          messages: [
            { role: 'system', content: cleanupPrompt },
            { role: 'user', content: rawText }
          ]
        });
        
        if (result.success) {
          const data = result.data;
          if (data.choices && data.choices[0] && data.choices[0].message) {
            return data.choices[0].message.content.trim();
          } else if (data.error) {
            throw new Error(data.error.message || 'Unknown OpenRouter Error');
          }
        } else {
          throw new Error(result.error || 'Proxy completions failed');
        }
        return rawText;
      }

      // Browser PWA mode fallback
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': window.location.origin,
          'X-Title': 'VoxScribe'
        },
        body: JSON.stringify({
          model: model,
          messages: [
            { role: 'system', content: cleanupPrompt },
            { role: 'user', content: rawText }
          ]
        })
      });

      if (!response.ok) {
        throw new Error(`OpenRouter Error: ${response.statusText}`);
      }

      const data = await response.json();
      if (data.choices && data.choices[0] && data.choices[0].message) {
        return data.choices[0].message.content.trim();
      } else if (data.error) {
        throw new Error(data.error.message || 'Unknown OpenRouter Error');
      }
      return rawText;
    } catch (err) {
      console.error('Refinement failed:', err);
      triggerToast(`AI Refinement failed: ${err.message}. Using raw text.`);
      return rawText;
    }
  };

  // --- Complete Dictation Handlers (Typing/Clipboard) ---
  const processCompletedSpeech = async (text) => {
    let finalOutput = text;
    
    if (isLlmCleanupEnabled) {
      finalOutput = await refineSpeech(text);
    }

    if (!finalOutput || !finalOutput.trim()) {
      setStatus('idle');
      setStatusText('Ready');
      return;
    }

    setStatus('typing');
    setStatusText('Typing...');

    if (isElectron) {
      try {
        const result = await window.electron.typeText(finalOutput);
        if (result && result.success) {
          setStatus('done');
          setStatusText('Typed!');
          setTimeout(() => {
            setStatus('idle');
            setStatusText('Ready');
          }, 1500);
        } else if (result && result.copiedToClipboard) {
          triggerToast('Copied to clipboard! Press Ctrl+V to paste.');
          setStatus('done');
          setStatusText('Copied!');
          setTimeout(() => {
            setStatus('idle');
            setStatusText('Ready');
          }, 1500);
        } else {
          throw new Error(result?.reason || 'Keystroke simulation failed');
        }
      } catch (err) {
        console.error(err);
        // Fallback to clipboard in Electron if typing fails
        try {
          await navigator.clipboard.writeText(finalOutput);
        } catch {
          // Electron main process handles clipboard fallback when unfocused
        }
        triggerToast('Copied to clipboard! Press Ctrl+V to paste.');
        setStatus('idle');
        setStatusText('Ready');
      }
    } else {
      // Browser fallback (PWA mode)
      try {
        await navigator.clipboard.writeText(finalOutput);
        triggerToast('Transcribed & Copied! Paste (Ctrl+V) into your target text box.');
        setStatus('done');
        setStatusText('Copied!');
        setTimeout(() => {
          setStatus('idle');
          setStatusText('Ready');
        }, 1500);
      } catch (err) {
        console.error('Clipboard copy failed:', err);
        setStatus('error');
        setStatusText('Clipboard Error');
      }
    }
  };

  // --- Helper: Convert Audio Blob to Base64 ---
  const blobToBase64 = (blob) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  // --- OpenRouter Whisper Transcribe ---
  const transcribeAudioBlob = async (blob) => {
    if (!apiKey) {
      setStatus('error');
      setStatusText('API Key required for Whisper');
      triggerToast('OpenRouter API Key is required for OpenRouter Whisper engine.');
      return;
    }

    setStatus('transcribing');
    setStatusText('Transcribing audio...');

    try {
      const base64Audio = await blobToBase64(blob);
      const rawBase64 = base64Audio.split(',')[1] || base64Audio;
      
      if (isElectron) {
        const result = await window.electron.proxyAudioTranscription({
          apiKey,
          base64Audio: rawBase64,
          format: 'webm'
        });
        
        if (result.success) {
          const data = result.data;
          if (data.text) {
            processCompletedSpeech(data.text);
          } else {
            throw new Error('No transcription returned');
          }
        } else {
          throw new Error(result.error || 'Proxy transcription failed');
        }
        return;
      }

      // Browser PWA mode fallback
      const response = await fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'openai/whisper-1',
          input_audio: {
            data: rawBase64,
            format: 'webm'
          }
        })
      });

      if (!response.ok) {
        throw new Error(`OpenRouter Whisper error: ${response.statusText}`);
      }

      const data = await response.json();
      if (data.text) {
        processCompletedSpeech(data.text);
      } else {
        throw new Error('No transcription returned');
      }
    } catch (err) {
      console.error('Whisper transcription failed:', err);
      setStatus('error');
      setStatusText('Transcription failed');
      triggerToast(`Whisper transcription failed: ${err.message}`);
    }
  };

  // --- Start Recording Handler ---
  const startRecording = async () => {
    if (isRecordingRef.current || isStartingRef.current) {
      return;
    }

    if (speechEngine === 'web-speech') {
      if (isElectron) {
        triggerToast('Web Speech API is not supported on Desktop. Please select OpenRouter Whisper in Settings.');
        setStatus('error');
        setStatusText('Use Whisper on Desktop');
        return;
      }
      if (!recognitionRef.current) {
        triggerToast('Speech Recognition not supported in this browser.');
        return;
      }
      try {
        recognitionRef.current.start();
      } catch (err) {
        console.error('Recognition start error:', err);
      }
    } else {
      // OpenRouter Whisper recording flow
      isStartingRef.current = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
        
        audioChunksRef.current = [];
        
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          isRecordingRef.current = false;
          setIsRecording(false);
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType || 'audio/webm' });
          // Stop all audio track streams to release hardware mic
          stream.getTracks().forEach(track => track.stop());
          if (audioBlob.size === 0) {
            setStatus('idle');
            setStatusText('Ready');
            return;
          }
          transcribeAudioBlob(audioBlob);
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        isRecordingRef.current = true;
        setIsRecording(true);
        setStatus('listening');
        setStatusText('Listening...');
      } catch (err) {
        console.error('Microphone access denied:', err);
        isRecordingRef.current = false;
        setIsRecording(false);
        setStatus('error');
        setStatusText('Mic access denied');
        if (platformInfo?.isSnap) {
          triggerToast('Mic blocked by Snap. Run: sudo snap connect vox-scribe:audio-record');
        } else {
          triggerToast('Failed to access microphone. Please check permissions.');
        }
      } finally {
        isStartingRef.current = false;
      }
    }
  };

  // --- Stop Recording Handler ---
  const stopRecording = () => {
    if (speechEngine === 'web-speech') {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        isRecordingRef.current = false;
        setIsRecording(false);
      }
    } else {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        isRecordingRef.current = false;
        setIsRecording(false);
        setStatus('transcribing');
        setStatusText('Transcribing audio...');
        recorder.stop();
      } else {
        isRecordingRef.current = false;
        setIsRecording(false);
      }
    }
  };

  // --- Toggle Recording Wrapper ---
  const toggleRecording = () => {
    if (isRecordingRef.current || (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording')) {
      stopRecording();
    } else {
      startRecording();
    }
  };

  // Keep refs fresh for Electron hotkey and Web Speech callbacks
  useEffect(() => {
    toggleRecordingRef.current = toggleRecording;
    processCompletedSpeechRef.current = processCompletedSpeech;
  });

  // --- Listen to Electron Hotkeys, Tray View Switches & Platform Info ---
  useEffect(() => {
    if (isElectron) {
      window.electron.onHotkeyTriggered(() => {
        if (toggleRecordingRef.current) {
          toggleRecordingRef.current();
        }
      });

      if (window.electron.onSwitchView) {
        window.electron.onSwitchView((targetView) => {
          if (targetView === 'widget' || targetView === 'settings') {
            setView(targetView);
          }
        });
      }

      if (window.electron.getPlatformInfo) {
        window.electron.getPlatformInfo()
          .then((info) => setPlatformInfo(info))
          .catch((err) => console.error('Failed to read platform info:', err));
      }

      if (hotkey) {
        window.electron.updateHotkey(hotkey).catch(() => {});
      }
    }
  }, []);

  // --- Update Shortcut on Electron Host ---
  const handleHotkeyChange = (e) => {
    const newShortcut = e.target.value;
    setHotkey(newShortcut);
    if (isElectron) {
      window.electron.updateHotkey(newShortcut)
        .then((result) => {
          if (result && typeof result === 'object' && result.success === false) {
            triggerToast(result.error || `Failed to register shortcut ${newShortcut}`);
          } else {
            console.log('Shortcut updated successfully in Electron:', result?.shortcut || result);
          }
        })
        .catch(err => console.error('Shortcut update failed:', err));
    }
  };

  return (
    <div className="app-container">
      {view === 'settings' ? (
        // ==========================================
        //         SETTINGS DASHBOARD VIEW
        // ==========================================
        <main className="dashboard-layout">
          <header className="app-header electron-no-drag">
            <div>
              <h1 className="display-title">Vox Scribe</h1>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                AI-Driven System-wide Dictation and Voice Cleanup
              </p>
            </div>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              {isElectron ? (
                <span
                  className="status-badge"
                  id="env-badge-desktop"
                  style={isRecording ? { borderColor: 'var(--danger)', color: 'var(--danger)' } : undefined}
                >
                  <span className="pulse-dot"></span>{' '}
                  {status !== 'idle' ? statusText : 'Desktop Active'}
                </span>
              ) : (
                <span className="status-badge inactive" id="env-badge-web">
                  <span className="pulse-dot"></span> Web PWA Mode
                </span>
              )}

              <button 
                id="btn-theme-toggle"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                className="btn btn-secondary btn-icon"
                title="Toggle Theme"
              >
                {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
              </button>

              <button 
                id="btn-launch-widget"
                onClick={() => setView('widget')}
                className="btn btn-primary"
                title="Switch to floating dictation widget"
              >
                <Keyboard size={16} /> Widget Mode
              </button>
            </div>
          </header>

          <section className="settings-grid electron-no-drag">
            {/* Engine Settings Card */}
            <article className="glass-panel settings-card">
              <h2 className="section-title">
                <Cpu size={18} style={{ color: 'var(--accent-start)' }} /> Engine & Voice
              </h2>

              <div className="input-group">
                <span className="input-label">Speech-To-Text Engine</span>
                <select 
                  id="select-engine"
                  value={speechEngine} 
                  onChange={(e) => setSpeechEngine(e.target.value)} 
                  className="select-input"
                >
                  <option value="web-speech">Web Speech API (Free & Realtime)</option>
                  <option value="openrouter-whisper">OpenRouter Whisper API (High Accuracy)</option>
                </select>
                {isElectron && speechEngine === 'web-speech' && (
                  <div style={{
                    marginTop: '0.5rem',
                    padding: '0.5rem 0.75rem',
                    borderRadius: '0.375rem',
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.2)',
                    fontSize: '0.75rem',
                    color: 'var(--danger)',
                    lineHeight: '1.25'
                  }}>
                    <strong>Desktop Limitation:</strong> Web Speech API is not supported in desktop mode due to Google API key limitations in Electron. Please select <strong>OpenRouter Whisper API</strong>.
                  </div>
                )}
              </div>

              <div className="input-group">
                <span className="input-label">Speech Recognition Language</span>
                <select 
                  id="select-language"
                  value={language} 
                  onChange={(e) => setLanguage(e.target.value)} 
                  className="select-input"
                >
                  <option value="en-US">English (United States)</option>
                  <option value="en-GB">English (United Kingdom)</option>
                  <option value="es-ES">Spanish (Spain)</option>
                  <option value="fr-FR">French (France)</option>
                  <option value="de-DE">German (Germany)</option>
                  <option value="zh-CN">Chinese (Simplified)</option>
                  <option value="ja-JP">Japanese (Japan)</option>
                </select>
              </div>

              <div className="toggle-container">
                <div>
                  <span className="toggle-label">Enable AI Clarification</span>
                  <p className="toggle-description">Refine raw voice transcription using OpenRouter LLMs</p>
                </div>
                <label className="switch">
                  <input 
                    id="checkbox-cleanup"
                    type="checkbox" 
                    checked={isLlmCleanupEnabled}
                    onChange={(e) => setIsLlmCleanupEnabled(e.target.checked)}
                  />
                  <span className="slider"></span>
                </label>
              </div>

              {(isLlmCleanupEnabled || speechEngine === 'openrouter-whisper') && (
                <div className="input-group">
                  <span className="input-label">OpenRouter API Key</span>
                  <div style={{ position: 'relative' }}>
                    <input 
                      id="input-api-key"
                      type={showApiKey ? "text" : "password"} 
                      value={apiKey} 
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="sk-or-v1-..."
                      className="text-input"
                      style={{ paddingRight: '3rem' }}
                    />
                    <button 
                      type="button"
                      onClick={() => setShowApiKey(!showApiKey)}
                      style={{
                        position: 'absolute',
                        right: '0.5rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--text-secondary)',
                        fontSize: '0.75rem',
                        fontWeight: '500'
                      }}
                    >
                      {showApiKey ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
              )}

              {isLlmCleanupEnabled && (
                <div className="input-group">
                  <span className="input-label">Free Clarification LLM Model</span>
                  <select 
                    id="select-llm-model"
                    value={model} 
                    onChange={(e) => setModel(e.target.value)} 
                    className="select-input"
                  >
                    <option value="meta-llama/llama-3-8b-instruct:free">Llama 3 8B Instruct (Free)</option>
                    <option value="google/gemma-2-9b-it:free">Gemma 2 9B IT (Free)</option>
                    <option value="microsoft/phi-3-medium-128k-instruct:free">Phi 3 Medium 128k (Free)</option>
                    <option value="qwen/qwen-2.5-72b-instruct:free">Qwen 2.5 72B Instruct (Free)</option>
                  </select>
                  <div className="pill-selector">
                    <span 
                      className={`pill ${model === 'meta-llama/llama-3-8b-instruct:free' ? 'active' : ''}`}
                      onClick={() => setModel('meta-llama/llama-3-8b-instruct:free')}
                    >
                      Llama 3 8B
                    </span>
                    <span 
                      className={`pill ${model === 'google/gemma-2-9b-it:free' ? 'active' : ''}`}
                      onClick={() => setModel('google/gemma-2-9b-it:free')}
                    >
                      Gemma 2 9B
                    </span>
                    <span 
                      className={`pill ${model === 'microsoft/phi-3-medium-128k-instruct:free' ? 'active' : ''}`}
                      onClick={() => setModel('microsoft/phi-3-medium-128k-instruct:free')}
                    >
                      Phi 3
                    </span>
                  </div>
                </div>
              )}
            </article>

            {/* Prompt & Hotkeys Card */}
            <article className="glass-panel settings-card">
              <h2 className="section-title">
                <Sparkles size={18} style={{ color: 'var(--accent-start)' }} /> AI Clarification Instructions
              </h2>

              <div className="input-group">
                <span className="input-label">Refinement Prompt Template</span>
                <textarea 
                  id="textarea-prompt"
                  value={cleanupPrompt} 
                  onChange={(e) => setCleanupPrompt(e.target.value)}
                  className="text-input textarea-input"
                  placeholder="System instructions for cleaning up audio transcripts..."
                />
              </div>

              <h2 className="section-title" style={{ marginTop: '2rem' }}>
                <Keyboard size={18} style={{ color: 'var(--accent-start)' }} /> Keyboard & Desktop
              </h2>

              <div className="input-group">
                <span className="input-label">Global Recording Shortcut</span>
                {isElectron ? (
                  <>
                    <select 
                      id="select-hotkey"
                      value={hotkey} 
                      onChange={handleHotkeyChange} 
                      className="select-input"
                    >
                      <option value="Super+H">
                        {platformInfo?.platform === 'linux' ? 'Super + H (Default)' : 'Win + H (Default)'}
                      </option>
                      <option value="Ctrl+Alt+D">Ctrl + Alt + D</option>
                      <option value="Ctrl+Alt+Space">Ctrl + Alt + Space</option>
                      <option value="Ctrl+Shift+V">Ctrl + Shift + V</option>
                      <option value="Alt+Shift+D">Alt + Shift + D</option>
                      <option value="Super+Alt+D">
                        {platformInfo?.platform === 'linux' ? 'Super + Alt + D' : 'Win + Alt + D'}
                      </option>
                    </select>
                    {platformInfo?.platform === 'linux' && (
                      <div style={{
                        marginTop: '0.75rem',
                        padding: '0.625rem 0.75rem',
                        borderRadius: '0.5rem',
                        background: 'var(--accent-glow)',
                        border: '1px solid var(--panel-border)',
                        fontSize: '0.75rem',
                        color: 'var(--text-secondary)',
                        lineHeight: '1.4'
                      }}>
                        <strong style={{ color: 'var(--text-primary)' }}>
                          Linux ({platformInfo.sessionType.toUpperCase()}{platformInfo.isSnap ? ' • Snap' : ''}):
                        </strong>{' '}
                        {platformInfo.sessionType === 'wayland'
                          ? 'You can also bind a system shortcut to "vox-scribe --toggle". Auto-paste uses wtype/ydotool or copies to clipboard.'
                          : platformInfo.hasPasteHelper
                            ? 'Native X11 auto-paste is ready (supports Ctrl+V and Ctrl+Shift+V in terminals).'
                            : 'Auto-paste uses xdotool when installed, or copies safely to clipboard.'}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{
                    padding: '0.75rem',
                    borderRadius: '0.5rem',
                    background: 'rgba(239, 68, 68, 0.05)',
                    border: '1px dashed var(--panel-border)',
                    fontSize: '0.8125rem',
                    color: 'var(--text-secondary)'
                  }}>
                    <p style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: '500', color: 'var(--danger)' }}>
                      <AlertCircle size={14} /> Global shortcut requires Desktop App
                    </p>
                    <p style={{ marginTop: '0.25rem' }}>
                      In PWA mode, you can toggle recording inside the app page, and your text will be copied to your clipboard.
                    </p>
                  </div>
                )}
              </div>
            </article>
          </section>

          <footer className="electron-no-drag" style={{
            marginTop: '3rem',
            textAlign: 'center',
            fontSize: '0.75rem',
            color: 'var(--text-muted)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '1rem'
          }}>
            <span>{isElectron ? 'Vox Scribe Desktop v1.0.0' : 'Vox Scribe PWA v1.0.0'}</span>
            <span>&bull;</span>
            <button 
              onClick={() => {
                if (isElectron) {
                  window.electron.openExternal('https://openrouter.ai/models');
                } else {
                  window.open('https://openrouter.ai/models', '_blank');
                }
              }}
              style={{ background: 'none', border: 'none', color: 'var(--accent-start)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
            >
              Explore OpenRouter Models <ExternalLink size={10} />
            </button>
          </footer>
        </main>
      ) : (
        // ==========================================
        //      MINIMAL RED RECORDING ORB VIEW
        // ==========================================
        <div className={`orb-stage ${!isElectron ? 'pwa-orb-floating' : ''}`}>
          <button
            id="btn-widget-mic"
            type="button"
            onClick={toggleRecording}
            onContextMenu={(e) => {
              e.preventDefault();
              setView('settings');
            }}
            className={`orb-button ${isRecording ? 'recording' : ''} ${status === 'transcribing' || status === 'refining' || status === 'typing' ? 'busy' : ''} ${status === 'done' ? 'done' : ''} ${status === 'error' ? 'error' : ''}`}
            title={`${statusText} • Click to toggle • Right-click for Settings`}
          >
            {status === 'done' ? (
              <Check size={20} strokeWidth={2.5} />
            ) : isRecording ? (
              <span className="orb-stop-square" />
            ) : (
              <Mic size={20} strokeWidth={2.25} />
            )}
          </button>
        </div>
      )}

      {/* Floating toast message for clipboard notifications */}
      <div className={`toast-notification ${showToast ? 'show' : ''}`}>
        <Volume2 size={16} style={{ color: 'var(--accent-start)' }} />
        <span>{toastMessage}</span>
      </div>
    </div>
  );
}
