using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Input;
using System.Speech.Recognition;
using Microsoft.Web.WebView2.Core;
using System.Windows.Threading;

namespace desktop_wpf
{
    public partial class MainWindow : Window
    {
        // Win32 Constants and APIs for Global Hotkey
        private const int WM_HOTKEY = 0x0312;
        private const int HOTKEY_ID = 9000;

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        // Win32 Constants and APIs for Focus Prevention (WS_EX_NOACTIVATE)
        private const int GWL_EXSTYLE = -20;
        private const int WS_EX_NOACTIVATE = 0x08000000;

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hwnd, int index);

        [DllImport("user32.dll")]
        private static extern int SetWindowLong(IntPtr hwnd, int index, int newStyle);

        // State variables
        private HwndSource? _hwndSource;
        private string _currentHotkey = "Ctrl+Alt+D";
        private SpeechRecognitionEngine? _speechEngine;
        private bool _isWakeWordListening = false;
        private static System.Threading.Mutex? _mutex;
        private System.Threading.EventWaitHandle? _eventWaitHandle;

        private void Log(string message)
        {
            try
            {
                string logPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "debug.log");
                File.AppendAllText(logPath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}] {message}\r\n");
            }
            catch {}
        }

        public MainWindow()
        {
            InitializeComponent();
            Loaded += MainWindow_Loaded;
            Closed += MainWindow_Closed;
        }

        private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
        {
            Log("MainWindow_Loaded: Start");
            // Single instance check
            bool createdNew;
            _mutex = new System.Threading.Mutex(true, "VoxScribeSingleInstanceMutex", out createdNew);
            Log($"Single instance check: createdNew = {createdNew}");
            if (!createdNew)
            {
                try
                {
                    var signalEvent = System.Threading.EventWaitHandle.OpenExisting("VoxScribeSingleInstanceEvent");
                    signalEvent.Set();
                    Log("Signaled primary instance.");
                }
                catch (Exception ex)
                {
                    Log($"Failed to signal primary instance: {ex.Message}");
                }
                Log("Shutdown secondary instance.");
                System.Windows.Application.Current.Shutdown();
                return;
            }

            _eventWaitHandle = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.AutoReset, "VoxScribeSingleInstanceEvent");
            StartSingleInstanceListener();
            Log("Single instance listener started.");

            // Initial window position and styles
            this.Topmost = false;

            // Initialize WebView2
            Log("Starting WebView2 initialization...");
            await InitializeWebViewAsync();
            Log("WebView2 initialization finished.");

            // Register default hotkey
            RegisterGlobalHotkey(_currentHotkey);
        }

        private void MainWindow_Closed(object? sender, EventArgs e)
        {
            UnregisterGlobalHotkey();
            StopWakeWordListener();

            if (_mutex != null)
            {
                try
                {
                    _mutex.ReleaseMutex();
                }
                catch (Exception) {}
                _mutex.Close();
                _mutex = null;
            }
            if (_eventWaitHandle != null)
            {
                _eventWaitHandle.Close();
                _eventWaitHandle = null;
            }
        }

        private void StartSingleInstanceListener()
        {
            Task.Run(() =>
            {
                try
                {
                    while (_eventWaitHandle != null)
                    {
                        if (_eventWaitHandle.WaitOne())
                        {
                            this.Dispatcher.Invoke(() =>
                            {
                                if (this.Visibility != Visibility.Visible)
                                {
                                    this.Visibility = Visibility.Visible;
                                }
                                if (this.WindowState == WindowState.Minimized)
                                {
                                    this.WindowState = WindowState.Normal;
                                }
                                this.Activate();
                                this.Focus();

                                // Toggle recording
                                SendWebMessage(new { type = "hotkey-triggered" });
                            });
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine("Single instance listener error: " + ex.Message);
                }
            });
        }

        // --- WebView2 Initialization & Mapping ---
        private async Task InitializeWebViewAsync()
        {
            try
            {
                Log("InitializeWebViewAsync: Start");
                // Set default background to transparent so HTML/CSS controls rounded borders/shadows
                webView.DefaultBackgroundColor = System.Drawing.Color.Transparent;

                // Create Environment and Wait for CoreWebView2 Initialization
                Log("Creating CoreWebView2Environment...");
                var options = new CoreWebView2EnvironmentOptions("--disable-web-security");
                var env = await CoreWebView2Environment.CreateAsync(null, null, options);
                Log("CoreWebView2Environment created. Call EnsureCoreWebView2Async...");
                await webView.EnsureCoreWebView2Async(env);
                Log("EnsureCoreWebView2Async finished.");

                // Setup virtual host name mapping for production
                string distFolder = FindDistFolder();
                Log($"Dist folder found at: {distFolder}");
                webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "voxscribe.local",
                    distFolder,
                    CoreWebView2HostResourceAccessKind.Allow
                );
                Log("Virtual host name mapped.");

                // Listen to web messages (IPC)
                webView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;

                // Load appropriate URL (dev vs prod)
                bool isDev = IsDevMode();
                Log($"IsDevMode: {isDev}");
                if (isDev)
                {
                    webView.Source = new Uri("http://127.0.0.1:5899/");
                    Log("Set Source to dev server.");
                }
                else
                {
                    webView.Source = new Uri("http://voxscribe.local/index.html");
                    Log("Set Source to local host index.html.");
                }

                // Open DevTools for debugging frontend/CORS/errors
                webView.CoreWebView2.OpenDevToolsWindow();
            }
            catch (Exception ex)
            {
                Log($"InitializeWebViewAsync: EXCEPTION: {ex.Message}\n{ex.StackTrace}");
                System.Windows.MessageBox.Show($"WebView2 Initialization failed: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private bool IsDevMode()
        {
            // Simple check if VITE_DEV env variable is set or if --dev arg is passed
            string[] args = Environment.GetCommandLineArgs();
            foreach (var arg in args)
            {
                if (arg.Equals("--dev", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return Environment.GetEnvironmentVariable("VITE_DEV") == "true";
        }

        private string FindDistFolder()
        {
            string currentDir = AppDomain.CurrentDomain.BaseDirectory;
            while (!string.IsNullOrEmpty(currentDir))
            {
                string distPath = Path.Combine(currentDir, "dist");
                if (Directory.Exists(distPath))
                {
                    return distPath;
                }
                string? parentDir = Directory.GetParent(currentDir)?.FullName;
                if (parentDir == currentDir || parentDir == null) break;
                currentDir = parentDir;
            }
            return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist");
        }

        // --- IPC Message Handler (React to C#) ---
        private void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string rawMessage = e.TryGetWebMessageAsString();
            try
            {
                // Parse basic JSON using custom simple parsing to avoid external dependencies
                if (string.IsNullOrEmpty(rawMessage)) return;

                if (rawMessage.StartsWith("{"))
                {
                    // Handle message object
                    HandleJsonMessage(rawMessage);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error handling web message: {ex.Message}");
            }
        }

        private void HandleJsonMessage(string json)
        {
            // Simple string matching for IPC actions
            if (json.Contains("\"type\":\"resize-window\""))
            {
                int width = ExtractInt(json, "width", 800);
                int height = ExtractInt(json, "height", 600);
                
                this.Width = width;
                this.Height = height;

                if (width < 400 && height < 100)
                {
                    // Widget mode: prevent focus stealing & position top-center
                    SetNoActivate(true);
                    this.Topmost = true;

                    // Position at top center of primary screen
                    double screenWidth = SystemParameters.PrimaryScreenWidth;
                    this.Left = (screenWidth - width) / 2;
                    this.Top = 60;
                }
                else
                {
                    // Settings mode: allow focus and activation
                    SetNoActivate(false);
                    this.Topmost = false;
                }
            }
            else if (json.Contains("\"type\":\"set-always-on-top\""))
            {
                bool alwaysOnTop = json.Contains("\"alwaysOnTop\":true");
                this.Topmost = alwaysOnTop;
            }
            else if (json.Contains("\"type\":\"open-external\""))
            {
                string url = ExtractString(json, "url");
                if (!string.IsNullOrEmpty(url))
                {
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
                }
            }
            else if (json.Contains("\"type\":\"update-hotkey\""))
            {
                string newShortcut = ExtractString(json, "shortcut");
                if (!string.IsNullOrEmpty(newShortcut))
                {
                    RegisterGlobalHotkey(newShortcut);
                    // Echo back the active hotkey to web renderer
                    SendWebMessage(new { type = "hotkey-updated", shortcut = _currentHotkey });
                }
            }
            else if (json.Contains("\"type\":\"type-text\""))
            {
                string text = ExtractString(json, "text");
                if (!string.IsNullOrEmpty(text))
                {
                    SimulateTyping(text);
                }
            }
            else if (json.Contains("\"type\":\"start-wake-word\""))
            {
                StartWakeWordListener();
            }
            else if (json.Contains("\"type\":\"stop-wake-word\""))
            {
                StopWakeWordListener();
            }
        }

        // --- Windows Global Hotkeys (Win32) ---
        private void RegisterGlobalHotkey(string shortcut)
        {
            UnregisterGlobalHotkey();

            try
            {
                var helper = new WindowInteropHelper(this);
                IntPtr hWnd = helper.Handle;

                // Hook messages to handle WM_HOTKEY
                if (_hwndSource == null)
                {
                    _hwndSource = HwndSource.FromHwnd(hWnd);
                    _hwndSource.AddHook(HwndHook);
                }

                var (modifiers, key) = ParseHotkey(shortcut);
                bool success = RegisterHotKey(hWnd, HOTKEY_ID, modifiers, key);

                if (success)
                {
                    _currentHotkey = shortcut;
                    Console.WriteLine($"Registered global hotkey: {shortcut}");
                }
                else
                {
                    Console.WriteLine($"Failed to register global hotkey: {shortcut}");
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error registering hotkey: {ex.Message}");
            }
        }

        private void UnregisterGlobalHotkey()
        {
            var helper = new WindowInteropHelper(this);
            if (helper.Handle != IntPtr.Zero)
            {
                UnregisterHotKey(helper.Handle, HOTKEY_ID);
            }
        }

        private IntPtr HwndHook(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
        {
            if (msg == WM_HOTKEY && wParam.ToInt32() == HOTKEY_ID)
            {
                // Trigger hotkey event in React frontend
                SendWebMessage(new { type = "hotkey-triggered" });
                handled = true;
            }
            return IntPtr.Zero;
        }

        private (uint modifiers, uint key) ParseHotkey(string shortcut)
        {
            uint modifiers = 0;
            uint key = 0;
            string[] parts = shortcut.Split('+');
            foreach (var part in parts)
            {
                string p = part.Trim().ToLower();
                if (p == "ctrl" || p == "control") modifiers |= 0x0002;
                else if (p == "alt") modifiers |= 0x0001;
                else if (p == "shift") modifiers |= 0x0004;
                else if (p == "win" || p == "windows") modifiers |= 0x0008;
                else if (p.Length == 1)
                {
                    key = (uint)char.ToUpper(p[0]);
                }
                else
                {
                    if (p == "space") key = 0x20;
                }
            }
            return (modifiers, key);
        }

        // --- Focus Prevention Style Modifier ---
        private void SetNoActivate(bool noActivate)
        {
            try
            {
                var helper = new WindowInteropHelper(this);
                IntPtr hWnd = helper.Handle;
                if (hWnd == IntPtr.Zero) return;

                int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
                if (noActivate)
                {
                    SetWindowLong(hWnd, GWL_EXSTYLE, exStyle | WS_EX_NOACTIVATE);
                }
                else
                {
                    SetWindowLong(hWnd, GWL_EXSTYLE, exStyle & ~WS_EX_NOACTIVATE);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error setting no-activate style: {ex.Message}");
            }
        }

        // --- Speech Recognition / Wake-Word Listener ---
        private void StartWakeWordListener()
        {
            if (_isWakeWordListening) return;

            try
            {
                _speechEngine = new SpeechRecognitionEngine();
                _speechEngine.SetInputToDefaultAudioDevice();

                var choices = new Choices();
                choices.Add(new string[] { "vox scribe", "box scribe" });

                var gb = new GrammarBuilder(choices);
                var g = new Grammar(gb);
                _speechEngine.LoadGrammar(g);

                _speechEngine.SpeechRecognized += SpeechEngine_SpeechRecognized;
                _speechEngine.RecognizeAsync(RecognizeMode.Multiple);
                _isWakeWordListening = true;
                Console.WriteLine("Wake word listener started.");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed to start speech recognition: {ex.Message}");
            }
        }

        private void StopWakeWordListener()
        {
            if (!_isWakeWordListening || _speechEngine == null) return;

            try
            {
                _speechEngine.RecognizeAsyncStop();
                _speechEngine.SpeechRecognized -= SpeechEngine_SpeechRecognized;
                _speechEngine.Dispose();
                _speechEngine = null;
                _isWakeWordListening = false;
                Console.WriteLine("Wake word listener stopped.");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Failed to stop speech recognition: {ex.Message}");
            }
        }

        private void SpeechEngine_SpeechRecognized(object? sender, SpeechRecognizedEventArgs e)
        {
            string word = e.Result.Text.ToLower();
            if (word == "vox scribe" || word == "box scribe")
            {
                this.Dispatcher.Invoke(() =>
                {
                    SendWebMessage(new { type = "hotkey-triggered" });
                });
            }
        }

        // --- Clipboard Typing Simulation ---
        private void SimulateTyping(string text)
        {
            // Execute on UI Thread
            this.Dispatcher.Invoke(async () =>
            {
                try
                {
                    // 1. Save original clipboard text
                    string? oldText = null;
                    if (System.Windows.Clipboard.ContainsText())
                    {
                        oldText = System.Windows.Clipboard.GetText();
                    }

                    // 2. Set transcribed text to clipboard
                    System.Windows.Clipboard.SetText(text);

                    // 3. Send Ctrl+V using SendKeys
                    System.Windows.Forms.SendKeys.SendWait("^v");

                    // 4. Restore original clipboard content after a brief delay
                    await Task.Delay(150);
                    if (oldText != null)
                    {
                        System.Windows.Clipboard.SetText(oldText);
                    }
                    else
                    {
                        System.Windows.Clipboard.Clear();
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"Typing simulation failed: {ex.Message}");
                }
            });
        }

        // --- Helper: Send IPC Event to WebView2 ---
        private void SendWebMessage(object obj)
        {
            try
            {
                if (webView?.CoreWebView2 != null)
                {
                    // Serialize using a very basic JSON stringifier to avoid System.Text.Json inclusion overhead
                    string json = SimpleJsonSerialize(obj);
                    webView.CoreWebView2.PostWebMessageAsString(json);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Error sending web message: {ex.Message}");
            }
        }

        private string SimpleJsonSerialize(object obj)
        {
            // Simple manual serialization for our exact needed objects
            var type = obj.GetType();
            var typeProp = type.GetProperty("type")?.GetValue(obj)?.ToString();
            var shortcutProp = type.GetProperty("shortcut")?.GetValue(obj)?.ToString();

            if (shortcutProp != null)
            {
                return $"{{\"type\":\"{typeProp}\",\"shortcut\":\"{shortcutProp}\"}}";
            }
            return $"{{\"type\":\"{typeProp}\"}}";
        }

        // --- Window Dragging Hook ---
        private void Window_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e.ButtonState == MouseButtonState.Pressed)
            {
                this.DragMove();
            }
        }

        // --- Basic JSON Parsing Helpers ---
        private int ExtractInt(string json, string key, int defaultValue)
        {
            string searchKey = $"\"{key}\":";
            int index = json.IndexOf(searchKey);
            if (index == -1) return defaultValue;

            int start = index + searchKey.Length;
            int end = json.IndexOf(",", start);
            if (end == -1) end = json.IndexOf("}", start);

            if (end == -1) return defaultValue;

            string valStr = json.Substring(start, end - start).Trim();
            if (int.TryParse(valStr, out int val))
            {
                return val;
            }
            return defaultValue;
        }

        private string ExtractString(string json, string key)
        {
            string searchKey = $"\"{key}\":\"";
            int index = json.IndexOf(searchKey);
            if (index == -1) return "";

            int start = index + searchKey.Length;
            int end = json.IndexOf("\"", start);
            if (end == -1) return "";

            return json.Substring(start, end - start);
        }
    }
}