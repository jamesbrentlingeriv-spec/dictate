using System.Configuration;
using System.Data;
using System.Windows;

namespace desktop_wpf;

/// <summary>
/// Interaction logic for App.xaml
/// </summary>
public partial class App : System.Windows.Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        try
        {
            string logPath = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app_startup.log");
            System.IO.File.WriteAllText(logPath, $"[{System.DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}] App OnStartup: Start\r\n");
        }
        catch {}
        base.OnStartup(e);
    }
}

