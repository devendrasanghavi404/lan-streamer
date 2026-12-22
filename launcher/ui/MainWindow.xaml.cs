using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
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
    private readonly DispatcherTimer _logFlushTimer;

    private Process? _runnerProcess;
    private int? _serverProcessId;
    private DateTime? _startedAt;
    private int _zoomPercent = 100;
    private readonly StringBuilder _logBuffer = new();
    private readonly object _logLock = new();
    private readonly ConcurrentQueue<string> _pendingLogLines = new();
    private bool _portCheckRunning;
    private bool _startInProgress;
    private bool _allowClose;

    private static readonly SolidColorBrush ErrorLogBrush = CreateFrozenBrush(0xF8, 0x71, 0x71);
    private static readonly SolidColorBrush WarningLogBrush = CreateFrozenBrush(0xFB, 0xBF, 0x24);
    private static readonly SolidColorBrush LauncherLogBrush = CreateFrozenBrush(0x38, 0xBD, 0xF8);
    private static readonly SolidColorBrush ReadyLogBrush = CreateFrozenBrush(0x4A, 0xDE, 0x80);
    private static readonly SolidColorBrush DefaultLogBrush = CreateFrozenBrush(0xE2, 0xE8, 0xF0);
    private static readonly SolidColorBrush CheckingStatusBrush = CreateFrozenBrush(0x38, 0xBD, 0xF8);
    private static readonly SolidColorBrush BuildingStatusBrush = CreateFrozenBrush(0xA8, 0x55, 0xF7);
    private static readonly SolidColorBrush RunningStatusBrush = CreateFrozenBrush(0x22, 0xC5, 0x5E);
    private static readonly SolidColorBrush StoppedStatusBrush = CreateFrozenBrush(0xF5, 0x9E, 0x0B);
    private static readonly SolidColorBrush ErrorStatusBrush = CreateFrozenBrush(0xEF, 0x44, 0x44);

    public MainWindow()
    {
        InitializeComponent();

        _repoRoot = FindRepoRoot();
        _coreScriptPath = Path.Combine(_repoRoot, "launcher", "lan-streamer-core.ps1");
        _logFilePath = Path.Combine(_repoRoot, "logs", "lan-streamer.log");

        var lanIp = GetLocalLanIp();
        var scheme = GetConfiguredServerScheme();
        LanLink.NavigateUri = new Uri($"{scheme}://{lanIp}:8085");
        LanLink.Inlines.Clear();
        LanLink.Inlines.Add($"{scheme}://{lanIp}:8085");

        MdnsLink.NavigateUri = new Uri($"{scheme}://lan-streamer.local:8085");
        MdnsLink.Inlines.Clear();
        MdnsLink.Inlines.Add($"{scheme}://lan-streamer.local:8085");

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
        _portTimer.Tick += async (_, _) => await SyncPortStateAsync();
        _portTimer.Start();
        _ = SyncPortStateAsync();

        _logFlushTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(125) };
        _logFlushTimer.Tick += (_, _) => FlushPendingLogs();
        _logFlushTimer.Start();

        Closing += async (_, eventArgs) =>
        {
            if (_allowClose) return;

            eventArgs.Cancel = true;
            _portTimer.Stop();
            _uptimeTimer.Stop();
            _logFlushTimer.Stop();
            FlushPendingLogs();
            await StopProcess(forceKill: true);
            _allowClose = true;
            Close();
        };

        Closed += (_, _) =>
        {
            _portTimer.Stop();
            _uptimeTimer.Stop();
            _logFlushTimer.Stop();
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

    private static async Task<bool> IsPortListeningAsync(int port)
    {
        try
        {
            using var client = new TcpClient();
            using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
            await client.ConnectAsync(IPAddress.Loopback, port, timeout.Token);
            return client.Connected;
        }
        catch (SocketException)
        {
            return false;
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (ObjectDisposedException)
        {
            return false;
        }
    }

    private async Task SyncPortStateAsync()
    {
        if (_portCheckRunning) return;
        _portCheckRunning = true;
        try
        {
            var listening = await IsPortListeningAsync(8085);
            var runnerActive = _runnerProcess is { HasExited: false };
            SetButtonsRunning(runnerActive || listening);
            if (_startInProgress)
            {
                StartBtn.IsEnabled = false;
                RebuildBtn.IsEnabled = false;
            }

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
        finally
        {
            _portCheckRunning = false;
        }
    }

    private async void Start_Click(object sender, RoutedEventArgs e) => await StartLauncher(forceRebuild: false);
    private async void ForceRebuild_Click(object sender, RoutedEventArgs e) => await StartLauncher(forceRebuild: true);

    private async void Restart_Click(object sender, RoutedEventArgs e)
    {
        await StopProcess(forceKill: false);
        await StartLauncher(forceRebuild: false);
    }

    private async void Stop_Click(object sender, RoutedEventArgs e) => await StopProcess(forceKill: false);

    private async Task StartLauncher(bool forceRebuild)
    {
        if (_startInProgress) return;

        if (_runnerProcess is { HasExited: false })
        {
            AppendLog("[LAUNCHER] Already running.");
            return;
        }

        _startInProgress = true;
        StartBtn.IsEnabled = false;
        StopBtn.IsEnabled = false;
        RebuildBtn.IsEnabled = false;
        try
        {
            if (await IsPortListeningAsync(8085))
            {
                AppendLog("[LAUNCHER] Port 8085 is already listening; stop the existing server before starting another.");
                SetButtonsRunning(true);
                await SyncPortStateAsync();
                return;
            }

            if (!File.Exists(_coreScriptPath))
            {
                AppendLog($"[LAUNCHER] Missing core script: {_coreScriptPath}");
                SetButtonsRunning(false);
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
                _runnerProcess.Exited += (_, _) => Dispatcher.BeginInvoke(() =>
                {
                    _ = SyncPortStateAsync();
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
        finally
        {
            _startInProgress = false;
        }
    }

    private async Task StopProcess(bool forceKill)
    {
        var proc = _runnerProcess;
        if (proc is { HasExited: false })
        {
            try
            {
                proc.Kill(entireProcessTree: true);
                using var timeout = new CancellationTokenSource(
                    TimeSpan.FromMilliseconds(forceKill ? 2000 : 5000)
                );
                await proc.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                AppendLog("[LAUNCHER] Timed out waiting for launcher process to stop.");
            }
            catch (Exception ex)
            {
                AppendLog($"[LAUNCHER] Failed stopping launcher process: {ex.Message}");
            }
        }
        _runnerProcess = null;

        if (await IsPortListeningAsync(8085))
        {
            var processId = await Task.Run(() => GetListeningProcessId(8085)) ?? _serverProcessId;
            if (processId is int ownerProcessId &&
                await Task.Run(() => IsLanStreamerProcess(ownerProcessId)))
            {
                try
                {
                    var server = Process.GetProcessById(ownerProcessId);
                    server.Kill(entireProcessTree: true);
                    using var timeout = new CancellationTokenSource(
                        TimeSpan.FromMilliseconds(forceKill ? 2000 : 5000)
                    );
                    await server.WaitForExitAsync(timeout.Token);
                    AppendLog($"[LAUNCHER] Stopped LAN Streamer process {ownerProcessId}.");
                }
                catch (Exception ex)
                {
                    AppendLog($"[LAUNCHER] Failed stopping port owner {ownerProcessId}: {ex.Message}");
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

        if (!ContainsAny(
                line,
                "STATE:",
                "Frontend up to date",
                "Backend JAR up to date",
                "JAVA_PID:",
                "JAR:"
            ))
            return;

        Dispatcher.BeginInvoke(() =>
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

        _pendingLogLines.Enqueue(line);
    }

    private void FlushPendingLogs()
    {
        var batch = new List<string>(250);
        while (batch.Count < 250 && _pendingLogLines.TryDequeue(out var line))
        {
            batch.Add(line);
        }

        if (batch.Count == 0) return;

        var paragraph = new Paragraph();
        for (var index = 0; index < batch.Count; index++)
        {
            paragraph.Inlines.Add(new Run(batch[index]) { Foreground = GetLogBrush(batch[index]) });
            if (index < batch.Count - 1)
                paragraph.Inlines.Add(new LineBreak());
        }
        LogBox.Document.Blocks.Add(paragraph);

        while (LogBox.Document.Blocks.Count > 1500)
            LogBox.Document.Blocks.Remove(LogBox.Document.Blocks.FirstBlock);

        if (AutoScrollBox.IsChecked == true)
            LogBox.ScrollToEnd();
    }

    private static Brush GetLogBrush(string line)
    {
        if (ContainsAny(line, "ERROR", "Exception", "STATE:ERROR"))
            return ErrorLogBrush;
        if (ContainsAny(line, "WARN", "STATE:STOPPED"))
            return WarningLogBrush;
        if (ContainsAny(line, "[LAUNCHER]", "STATE:"))
            return LauncherLogBrush;
        if (ContainsAny(line, "READY", "LAN URL", "mDNS"))
            return ReadyLogBrush;
        return DefaultLogBrush;
    }

    private static SolidColorBrush CreateFrozenBrush(byte red, byte green, byte blue)
    {
        var brush = new SolidColorBrush(Color.FromRgb(red, green, blue));
        brush.Freeze();
        return brush;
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
        StatusDot.Fill = hexColor switch
        {
            "#38BDF8" => CheckingStatusBrush,
            "#A855F7" => BuildingStatusBrush,
            "#22C55E" => RunningStatusBrush,
            "#F59E0B" => StoppedStatusBrush,
            "#EF4444" => ErrorStatusBrush,
            _ => throw new ArgumentOutOfRangeException(nameof(hexColor), hexColor, "Unknown status color.")
        };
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
        while (_pendingLogLines.TryDequeue(out _))
        {
        }
        LogBox.Document.Blocks.Clear();
    }

    private void OpenApp_Click(object sender, RoutedEventArgs e)
    {
        var scheme = GetConfiguredServerScheme();
        Process.Start(new ProcessStartInfo($"{scheme}://lan-streamer.local:8085") { UseShellExecute = true });
    }

    private string GetConfiguredServerScheme()
    {
        var enabled = GetConfiguredValue("server.ssl.enabled", "false");
        return bool.TryParse(enabled, out var sslEnabled) && sslEnabled ? "https" : "http";
    }

    private string GetConfiguredValue(string key, string defaultValue)
    {
        var value = defaultValue;
        var mainProperties = Path.Combine(_repoRoot, "src", "main", "resources", "application.properties");
        var localProperties = Path.Combine(_repoRoot, "src", "main", "resources", "application-local.properties");

        value = ReadProperty(mainProperties, key, value);
        value = ReadProperty(localProperties, key, value);
        return value;
    }

    private static string ReadProperty(string path, string key, string defaultValue)
    {
        if (!File.Exists(path))
        {
            return defaultValue;
        }

        foreach (var rawLine in File.ReadLines(path))
        {
            var line = rawLine.Trim();
            if (line.StartsWith(key + "=", StringComparison.Ordinal))
            {
                return line[(key.Length + 1)..].Trim();
            }
        }
        return defaultValue;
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
