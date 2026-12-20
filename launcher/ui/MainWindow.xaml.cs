using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Windows;
using System.Windows.Documents;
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
    private readonly DispatcherTimer _portTimer;

    private Process? _runnerProcess;
    private int? _serverProcessId;
    private DateTime? _startedAt;
    private int _zoomPercent = 100;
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

        _portTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _portTimer.Tick += (_, _) => SyncPortState();
        _portTimer.Start();
        SyncPortState();

        Closed += (_, _) =>
        {
            _portTimer.Stop();
            _uptimeTimer.Stop();
            StopProcess(forceKill: true);
        };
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

    private static bool IsPortListening(int port)
    {
        try
        {
            using var client = new TcpClient();
            var connect = client.ConnectAsync(IPAddress.Loopback, port);
            return connect.Wait(TimeSpan.FromMilliseconds(300)) && client.Connected;
        }
        catch
        {
            return false;
        }
    }

    private void SyncPortState()
    {
        var runnerActive = _runnerProcess is { HasExited: false };
        var listening = IsPortListening(8085);
        SetButtonsRunning(runnerActive || listening);

        if (!runnerActive && listening && (StatusText.Text is "IDLE" or "STOPPED"))
        {
            SetStatus("RUNNING", "#22C55E");
            CheckServer.Text = "✓ Spring Boot listening on :8085";
            _startedAt ??= DateTime.UtcNow;
            _uptimeTimer.Start();
        }
        else if (!runnerActive && !listening && StatusText.Text == "RUNNING")
        {
            SetStatus("STOPPED", "#F59E0B");
            CheckServer.Text = "• Spring Boot: stopped";
            _startedAt = null;
            _uptimeTimer.Stop();
        }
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

        if (IsPortListening(8085))
        {
            AppendLog("[LAUNCHER] Port 8085 is already listening; stop the existing server before starting another.");
            SyncPortState();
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

        try
        {
            _runnerProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
            _runnerProcess.OutputDataReceived += (_, ev) => { if (ev.Data != null) HandleOutputLine(ev.Data); };
            _runnerProcess.ErrorDataReceived += (_, ev) => { if (ev.Data != null) HandleOutputLine(ev.Data); };
            _runnerProcess.Exited += (_, _) => Dispatcher.Invoke(() =>
            {
                SyncPortState();
                if (StatusText.Text == "RUNNING" && !IsPortListening(8085))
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
        catch (Exception ex)
        {
            AppendLog($"[LAUNCHER] Failed to start core script: {ex.Message}");
            _runnerProcess?.Dispose();
            _runnerProcess = null;
            SetButtonsRunning(false);
            SetStatus("ERROR", "#EF4444");
        }
    }

    private void StopProcess(bool forceKill)
    {
        var proc = _runnerProcess;
        if (proc is { HasExited: false })
        {
            try
            {
                proc.Kill(entireProcessTree: true);
                proc.WaitForExit(forceKill ? 2000 : 5000);
            }
            catch (Exception ex)
            {
                AppendLog($"[LAUNCHER] Failed stopping launcher process: {ex.Message}");
            }
        }
        _runnerProcess = null;

        if (IsPortListening(8085))
        {
            var processId = GetListeningProcessId(8085) ?? _serverProcessId;
            if (processId.HasValue && IsLanStreamerProcess(processId.Value))
            {
                try
                {
                    var server = Process.GetProcessById(processId.Value);
                    server.Kill(entireProcessTree: true);
                    server.WaitForExit(forceKill ? 2000 : 5000);
                    AppendLog($"[LAUNCHER] Stopped LAN Streamer process {processId.Value}.");
                }
                catch (Exception ex)
                {
                    AppendLog($"[LAUNCHER] Failed stopping port owner {processId.Value}: {ex.Message}");
                }
            }
            else
            {
                AppendLog("[LAUNCHER] Port 8085 is owned by another process; left it running.");
            }
        }

        _serverProcessId = null;
        _startedAt = null;
        _uptimeTimer.Stop();
        SetStatus("STOPPED", "#F59E0B");
        CheckServer.Text = "• Spring Boot: stopped";
        SetButtonsRunning(false);
    }

    private static int? GetListeningProcessId(int port)
    {
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            psi.ArgumentList.Add("-NoProfile");
            psi.ArgumentList.Add("-Command");
            psi.ArgumentList.Add($"(Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)");

            using var command = Process.Start(psi);
            if (command == null || !command.WaitForExit(3000))
            {
                command?.Kill(entireProcessTree: true);
                return null;
            }

            return int.TryParse(command.StandardOutput.ReadToEnd().Trim(), out var processId)
                ? processId
                : null;
        }
        catch
        {
            return null;
        }
    }

    private bool IsLanStreamerProcess(int processId)
    {
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            psi.ArgumentList.Add("-NoProfile");
            psi.ArgumentList.Add("-Command");
            psi.ArgumentList.Add($"(Get-CimInstance Win32_Process -Filter 'ProcessId = {processId}').CommandLine");

            using var command = Process.Start(psi);
            if (command == null || !command.WaitForExit(3000))
            {
                command?.Kill(entireProcessTree: true);
                return false;
            }

            var commandLine = command.StandardOutput.ReadToEnd();
            var belongsToRepo = commandLine.Contains(_repoRoot, StringComparison.OrdinalIgnoreCase);
            var isLanStreamer = commandLine.Contains("LanStreamerApplication", StringComparison.OrdinalIgnoreCase)
                                || commandLine.Contains("lan-streamer-", StringComparison.OrdinalIgnoreCase);
            return belongsToRepo && isLanStreamer;
        }
        catch
        {
            return false;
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
            else if (line.Contains("JAVA_PID:"))
            {
                var marker = line.IndexOf("JAVA_PID:", StringComparison.Ordinal) + "JAVA_PID:".Length;
                if (int.TryParse(line[marker..].Trim(), out var processId))
                    _serverProcessId = processId;
            }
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
            LogBox.Document.Blocks.Add(new Paragraph(new Run(line) { Foreground = GetLogBrush(line) }));
            if (AutoScrollBox.IsChecked == true)
                LogBox.ScrollToEnd();
        });
    }

    private static Brush GetLogBrush(string line)
    {
        if (ContainsAny(line, "ERROR", "Exception", "STATE:ERROR"))
            return new SolidColorBrush(Color.FromRgb(0xF8, 0x71, 0x71));
        if (ContainsAny(line, "WARN", "STATE:STOPPED"))
            return new SolidColorBrush(Color.FromRgb(0xFB, 0xBF, 0x24));
        if (ContainsAny(line, "[LAUNCHER]", "STATE:"))
            return new SolidColorBrush(Color.FromRgb(0x38, 0xBD, 0xF8));
        if (ContainsAny(line, "READY", "LAN URL", "mDNS"))
            return new SolidColorBrush(Color.FromRgb(0x4A, 0xDE, 0x80));
        return new SolidColorBrush(Color.FromRgb(0xE2, 0xE8, 0xF0));
    }

    private static bool ContainsAny(string value, params string[] terms)
    {
        foreach (var term in terms)
        {
            if (value.Contains(term, StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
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

    private void ZoomIn_Click(object sender, RoutedEventArgs e) => SetZoom(_zoomPercent + 10);
    private void ZoomOut_Click(object sender, RoutedEventArgs e) => SetZoom(_zoomPercent - 10);

    private void SetZoom(int percent)
    {
        _zoomPercent = Math.Clamp(percent, 70, 180);
        LogBox.FontSize = 12.0 * (_zoomPercent / 100.0);
        ZoomText.Text = $"{_zoomPercent}%";
    }

    private void LogBox_PreviewMouseWheel(object sender, System.Windows.Input.MouseWheelEventArgs e)
    {
        if (!System.Windows.Input.Keyboard.Modifiers.HasFlag(System.Windows.Input.ModifierKeys.Control))
            return;

        SetZoom(_zoomPercent + (e.Delta > 0 ? 10 : -10));
        e.Handled = true;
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
        ClearLogView();
    }

    private void TruncateLogFile_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_logFilePath)!);
            using var stream = new FileStream(
                _logFilePath,
                File.Exists(_logFilePath) ? FileMode.Truncate : FileMode.Create,
                FileAccess.Write,
                FileShare.ReadWrite
            );
            stream.Flush(true);
            ClearLogView();
            AppendLog("[LAUNCHER] Truncated logs/lan-streamer.log.");
        }
        catch (Exception ex)
        {
            var archivePath = _logFilePath + ".1";
            try
            {
                if (File.Exists(_logFilePath))
                {
                    using var source = new FileStream(_logFilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                    using var archive = new FileStream(archivePath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite);
                    source.CopyTo(archive);
                    var marker = Encoding.UTF8.GetBytes($"{Environment.NewLine}[LAUNCHER] Archived before log reset: {DateTime.Now:O}{Environment.NewLine}");
                    archive.Write(marker, 0, marker.Length);
                    archive.Flush(true);
                }

                ClearLogView();
                AppendLog($"[LAUNCHER] Log file is locked; archived the readable contents to {Path.GetFileName(archivePath)}. {ex.Message}");
            }
            catch (Exception archiveError)
            {
                AppendLog($"[LAUNCHER] Could not truncate or archive the log file: {archiveError.Message}");
            }
        }
    }

    private void ClearLogView()
    {
        lock (_logLock)
        {
            _logBuffer.Clear();
        }
        LogBox.Document.Blocks.Clear();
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
