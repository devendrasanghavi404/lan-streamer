using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Windows;
using System.Windows.Media;
using System.Windows.Navigation;
using System.Windows.Threading;

namespace LANStreamerLauncher;

public partial class MainWindow : Window
{
    private readonly string _repoRoot;
    private readonly string _coreScriptPath;
    private readonly string _logFilePath;
    private readonly DispatcherTimer _uptimeTimer;

    private Process? _runnerProcess;
    private DateTime? _startedAt;
    private readonly StringBuilder _logBuffer = new();
    private readonly object _logLock = new();

    public MainWindow()
    {
        InitializeComponent();

        _repoRoot = FindRepoRoot();
        _coreScriptPath = Path.Combine(_repoRoot, "launcher", "lan-streamer-core.ps1");
        _logFilePath = Path.Combine(_repoRoot, "logs", "lan-streamer.log");

        var lanIp = GetLocalLanIp();
        LanLink.NavigateUri = new Uri($"http://{lanIp}:8085");
        LanLink.Inlines.Clear();
        LanLink.Inlines.Add($"http://{lanIp}:8085");

        MdnsLink.NavigateUri = new Uri("http://lan-streamer.local:8085");

        _uptimeTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _uptimeTimer.Tick += (_, _) =>
        {
            if (_startedAt.HasValue)
            {
                var elapsed = DateTime.UtcNow - _startedAt.Value;
                UptimeText.Text = elapsed.ToString(@"hh\:mm\:ss");
            }
        };

        Closed += (_, _) => StopProcess(forceKill: true);
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "pom.xml")))
                return dir.FullName;
            dir = dir.Parent;
        }
        return Directory.GetCurrentDirectory();
    }

    private static string GetLocalLanIp()
    {
        try
        {
            using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
            socket.Connect("8.8.8.8", 80);
            if (socket.LocalEndPoint is System.Net.IPEndPoint ep)
                return ep.Address.ToString();
        }
        catch { }
        return "127.0.0.1";
    }

    private void Start_Click(object sender, RoutedEventArgs e) => StartLauncher(forceRebuild: false);
    private void ForceRebuild_Click(object sender, RoutedEventArgs e) => StartLauncher(forceRebuild: true);

    private void Restart_Click(object sender, RoutedEventArgs e)
    {
        StopProcess(forceKill: false);
        StartLauncher(forceRebuild: false);
    }

    private void Stop_Click(object sender, RoutedEventArgs e) => StopProcess(forceKill: false);

    private void StartLauncher(bool forceRebuild)
    {
        if (_runnerProcess is { HasExited: false })
        {
            AppendLog("[LAUNCHER] Already running.");
            return;
        }

        if (!File.Exists(_coreScriptPath))
        {
            AppendLog($"[LAUNCHER] Missing core script: {_coreScriptPath}");
            return;
        }

        var args = $"-NoProfile -ExecutionPolicy Bypass -File \"{_coreScriptPath}\"" +
                   (forceRebuild ? " -ForceRebuild" : "");

        var psi = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = args,
            WorkingDirectory = _repoRoot,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };

        _runnerProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
        _runnerProcess.OutputDataReceived += (_, ev) => { if (ev.Data != null) HandleOutputLine(ev.Data); };
        _runnerProcess.ErrorDataReceived += (_, ev) => { if (ev.Data != null) HandleOutputLine(ev.Data); };
        _runnerProcess.Exited += (_, _) => Dispatcher.Invoke(() =>
        {
            SetButtonsRunning(false);
            _uptimeTimer.Stop();
            if (StatusText.Text == "RUNNING")
                SetStatus("STOPPED", "#F59E0B");
        });

        SetButtonsRunning(true);
        SetStatus("CHECKING", "#38BDF8");
        CheckFrontend.Text = forceRebuild ? "• Frontend: rebuilding..." : "• Frontend: checking...";
        CheckBackend.Text = forceRebuild ? "• Backend JAR: rebuilding..." : "• Backend JAR: checking...";
        CheckServer.Text = "• Spring Boot: pending";

        _runnerProcess.Start();
        _runnerProcess.BeginOutputReadLine();
        _runnerProcess.BeginErrorReadLine();
    }

    private void StopProcess(bool forceKill)
    {
        var proc = _runnerProcess;
        if (proc == null || proc.HasExited) return;

        try
        {
            proc.Kill(entireProcessTree: true);
            proc.WaitForExit(forceKill ? 2000 : 5000);
        }
        catch { }
        finally
        {
            _runnerProcess = null;
            _uptimeTimer.Stop();
            SetButtonsRunning(false);
            SetStatus("STOPPED", "#F59E0B");
        }
    }

    private void HandleOutputLine(string line)
    {
        AppendLog(line);

        Dispatcher.Invoke(() =>
        {
            if (line.Contains("STATE:CHECKING"))
                SetStatus("CHECKING", "#38BDF8");
            else if (line.Contains("STATE:BUILDING"))
            {
                SetStatus("BUILDING", "#A855F7");
                CheckFrontend.Text = "• Frontend: building if changed";
                CheckBackend.Text = "• Backend JAR: packaging...";
            }
            else if (line.Contains("Frontend up to date"))
                CheckFrontend.Text = "✓ Frontend up to date (skipped)";
            else if (line.Contains("Backend JAR up to date"))
                CheckBackend.Text = "✓ Backend JAR up to date (skipped)";
            else if (line.Contains("JAR:"))
            {
                var jar = line[(line.IndexOf("JAR:") + 4)..].Trim();
                JarText.Text = jar;
                CheckBackend.Text = $"✓ JAR: {jar}";
            }
            else if (line.Contains("STATE:RUNNING"))
            {
                SetStatus("RUNNING", "#22C55E");
                CheckServer.Text = "✓ Spring Boot running on :8085";
                _startedAt = DateTime.UtcNow;
                UptimeText.Text = "00:00:00";
                _uptimeTimer.Start();
            }
            else if (line.Contains("STATE:ERROR"))
            {
                SetStatus("ERROR", "#EF4444");
                CheckServer.Text = "✕ Startup error";
            }
            else if (line.Contains("STATE:STOPPED"))
            {
                SetStatus("STOPPED", "#F59E0B");
                CheckServer.Text = "• Spring Boot: stopped";
            }
        });
    }

    private void AppendLog(string line)
    {
        lock (_logLock)
        {
            _logBuffer.AppendLine(line);
        }

        Dispatcher.Invoke(() =>
        {
            LogBox.AppendText(line + Environment.NewLine);
            if (AutoScrollBox.IsChecked == true)
                LogBox.ScrollToEnd();
        });
    }

    private void SetStatus(string state, string hexColor)
    {
        StatusText.Text = state;
        StatusDot.Fill = (SolidColorBrush)new BrushConverter().ConvertFromString(hexColor)!;
    }

    private void SetButtonsRunning(bool running)
    {
        StartBtn.IsEnabled = !running;
        StopBtn.IsEnabled = running;
        RebuildBtn.IsEnabled = !running;
    }

    private void CopyLogs_Click(object sender, RoutedEventArgs e)
    {
        lock (_logLock)
        {
            Clipboard.SetText(_logBuffer.ToString());
        }
    }

    private void ClearView_Click(object sender, RoutedEventArgs e)
    {
        lock (_logLock)
        {
            _logBuffer.Clear();
        }
        LogBox.Clear();
    }

    private void TruncateLogFile_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if (File.Exists(_logFilePath))
                File.WriteAllText(_logFilePath, string.Empty);
            AppendLog("[LAUNCHER] Truncated logs/lan-streamer.log.");
        }
        catch (Exception ex)
        {
            AppendLog($"[LAUNCHER] Failed to truncate log file: {ex.Message}");
        }
    }

    private void OpenApp_Click(object sender, RoutedEventArgs e)
    {
        Process.Start(new ProcessStartInfo("http://lan-streamer.local:8085") { UseShellExecute = true });
    }

    private void OpenLogs_Click(object sender, RoutedEventArgs e)
    {
        var logsDir = Path.Combine(_repoRoot, "logs");
        Directory.CreateDirectory(logsDir);
        Process.Start(new ProcessStartInfo(logsDir) { UseShellExecute = true });
    }

    private void Hyperlink_RequestNavigate(object sender, RequestNavigateEventArgs e)
    {
        Process.Start(new ProcessStartInfo(e.Uri.AbsoluteUri) { UseShellExecute = true });
        e.Handled = true;
    }
}
