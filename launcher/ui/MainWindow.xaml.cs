using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Navigation;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace LANStreamerLauncher;

public partial class MainWindow : Window
{
    private readonly string _repoRoot;
    private readonly string _coreScriptPath;
    private readonly DispatcherTimer _uptimeTimer;
    private readonly DispatcherTimer _clockTimer;
    private readonly DispatcherTimer _portTimer;
    private readonly DispatcherTimer _logFlushTimer;
    private readonly DispatcherTimer _externalLogRefreshTimer;
    private readonly string _settingsPath;
    private readonly Forms.NotifyIcon _trayIcon;
    private LauncherUserSettings _userSettings = new();

    private Process? _runnerProcess;
    private int? _serverProcessId;
    private DateTime? _startedAt;
    private int _zoomPercent = 100;
    private double _logContentWidth;
    private readonly List<string> _logEntries = new();
    private readonly List<string> _externalLogEntries = new();
    private readonly ConcurrentQueue<string> _pendingLogLines = new();
    private string? _externalLogSource;
    private long _externalLogReadOffset;
    private DateTime _externalLogCreationTimeUtc;
    private DateTime _externalLogLastWriteTimeUtc;
    private const int MaxVisibleLogEntries = 5000;
    private const int MaxLogTailBytes = 1_048_576;
    private const int GracefulShutdownGraceSeconds = 9;
    private const int GracefulShutdownWaitSeconds = GracefulShutdownGraceSeconds + 5;
    private static readonly HttpClient ShutdownHttpClient = new(new SocketsHttpHandler
    {
        ConnectCallback = ConnectShutdownRequestToLoopbackAsync
    })
    {
        Timeout = TimeSpan.FromSeconds(2)
    };
    private bool _portCheckRunning;
    private bool _startInProgress;
    private bool _stopInProgress;
    private bool _allowClose;
    private bool _exitInProgress;
    private bool _isDarkTheme = true;
    private string? _shutdownToken;

    private static readonly SolidColorBrush CheckingStatusBrush = CreateFrozenBrush(0x38, 0xBD, 0xF8);
    private static readonly SolidColorBrush BuildingStatusBrush = CreateFrozenBrush(0xA8, 0x55, 0xF7);
    private static readonly SolidColorBrush StartingStatusBrush = CreateFrozenBrush(0x06, 0xB6, 0xD4);
    private static readonly SolidColorBrush RunningStatusBrush = CreateFrozenBrush(0x22, 0xC5, 0x5E);
    private static readonly SolidColorBrush StoppedStatusBrush = CreateFrozenBrush(0xF5, 0x9E, 0x0B);
    private static readonly SolidColorBrush ErrorStatusBrush = CreateFrozenBrush(0xEF, 0x44, 0x44);
    private static readonly Regex SecretValueRegex = new(
        @"(?i)([""']?\b(?:AUTH_TOKEN|X-Auth-Token|Authorization|Bearer|access[_-]?token|refresh[_-]?token|token|PIN|password|secret|api[_-]?key|grant)\b[""']?\s*(?:[=:]\s*|\s+))(?:Bearer\s+)?(?:""[^""]*""|'[^']*'|[^\s,;]+)",
        RegexOptions.Compiled);
    private static readonly Regex IdentifierValueRegex = new(
        @"(?i)([""']?\b(?:session(?:[_-]?id)?|device(?:[_-]?id)?|user[-_ ]?agent)\b[""']?\s*(?:[=:]\s*|\s+))(?:""[^""]*""|'[^']*'|[^\s,;]+)",
        RegexOptions.Compiled);
    private static readonly Regex QueryValueRegex = new(
        @"([?&][^=\s&#]+)=([^&\s#]+)",
        RegexOptions.Compiled);
    private static readonly Regex IpAddressRegex = new(
        @"\b(?:\d{1,3}\.){3}\d{1,3}\b",
        RegexOptions.Compiled);

    public MainWindow()
    {
        InitializeComponent();
        _trayIcon = new Forms.NotifyIcon
        {
            Icon = System.Drawing.SystemIcons.Application,
            Text = "LAN Streamer Launcher",
            Visible = false,
            ContextMenuStrip = new Forms.ContextMenuStrip()
        };
        var openMenuItem = new Forms.ToolStripMenuItem("Open launcher");
        openMenuItem.Click += (_, _) => ShowFromTray();
        var exitMenuItem = new Forms.ToolStripMenuItem("Exit");
        exitMenuItem.Click += async (_, _) => await ExitApplicationAsync();
        _trayIcon.ContextMenuStrip.Items.Add(openMenuItem);
        _trayIcon.ContextMenuStrip.Items.Add(new Forms.ToolStripSeparator());
        _trayIcon.ContextMenuStrip.Items.Add(exitMenuItem);
        _trayIcon.DoubleClick += (_, _) => ShowFromTray();

        _repoRoot = FindRepoRoot();
        _coreScriptPath = Path.Combine(_repoRoot, "launcher", "lan-streamer-core.ps1");
        _settingsPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "LANStreamerLauncher",
            "settings.json");
        _userSettings = LoadUserSettings();
        RestoreWindowSettings();
        RestoreLogViewSettings();
        UpdateClearButtons();
        ApplyTheme(_isDarkTheme);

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

        _clockTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _clockTimer.Tick += (_, _) => UpdateClock();
        UpdateClock();
        _clockTimer.Start();

        _portTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _portTimer.Tick += async (_, _) => await SyncPortStateAsync();
        _portTimer.Start();
        _ = SyncPortStateAsync();

        _logFlushTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(125) };
        _logFlushTimer.Tick += (_, _) => FlushPendingLogs();
        _logFlushTimer.Start();

        _externalLogRefreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _externalLogRefreshTimer.Tick += (_, _) =>
        {
            if (GetSelectedLogSource() != "Live")
                RefreshLogView();
        };
        _externalLogRefreshTimer.Start();

        StateChanged += (_, _) =>
        {
            if (WindowState == WindowState.Minimized)
                HideToTray();
        };

        Closing += (_, eventArgs) =>
        {
            if (_allowClose) return;
            SaveUserPreferences();
            eventArgs.Cancel = true;
            HideToTray();
        };

        Closed += (_, _) =>
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _trayIcon.ContextMenuStrip?.Dispose();
            _portTimer.Stop();
            _uptimeTimer.Stop();
            _clockTimer.Stop();
            _logFlushTimer.Stop();
            _externalLogRefreshTimer.Stop();
        };
    }

    private void UpdateClock()
    {
        var now = DateTime.Now;
        ClockText.Text = $"{now:HH:mm:ss}\n{now:dddd, dd MMMM yyyy}";
    }

    private void HideToTray()
    {
        SaveUserPreferences();
        Hide();
        _trayIcon.Visible = true;
    }

    private void ShowFromTray()
    {
        _trayIcon.Visible = false;
        if (WindowState == WindowState.Minimized)
            WindowState = WindowState.Normal;
        Show();
        Activate();
    }

    private async void Exit_Click(object sender, RoutedEventArgs e) =>
        await ExitApplicationAsync();

    private async Task ExitApplicationAsync()
    {
        if (_exitInProgress) return;
        _exitInProgress = true;
        SaveUserPreferences();
        _portTimer.Stop();
        _uptimeTimer.Stop();
        _clockTimer.Stop();
        _logFlushTimer.Stop();
        _externalLogRefreshTimer.Stop();
        FlushPendingLogs();

        try
        {
            while (_stopInProgress)
                await Task.Delay(100);
            await StopProcess();
        }
        catch (Exception ex)
        {
            AppendLauncherLog($"[LAUNCHER] Could not exit cleanly: {ex.Message}");
            _exitInProgress = false;
            _portTimer.Start();
            if (_startedAt.HasValue)
                _uptimeTimer.Start();
            _clockTimer.Start();
            _logFlushTimer.Start();
            _externalLogRefreshTimer.Start();
            ShowFromTray();
            MessageBox.Show(
                this,
                $"The server could not be stopped, so the launcher will remain open.\n\n{ex.Message}",
                "LAN Streamer Launcher",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            return;
        }

        _trayIcon.Visible = false;
        _allowClose = true;
        Close();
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

    private LauncherUserSettings LoadUserSettings()
    {
        if (!File.Exists(_settingsPath))
            return new LauncherUserSettings();

        try
        {
            return JsonSerializer.Deserialize<LauncherUserSettings>(File.ReadAllText(_settingsPath))
                ?? new LauncherUserSettings();
        }
        catch (JsonException ex)
        {
            AppendLauncherLog($"Could not parse launcher preferences: {ex.Message}");
        }
        catch (IOException ex)
        {
            AppendLauncherLog($"Could not read launcher preferences: {ex.Message}");
        }
        catch (UnauthorizedAccessException ex)
        {
            AppendLauncherLog($"Could not read launcher preferences: {ex.Message}");
        }

        return new LauncherUserSettings();
    }

    private void RestoreWindowSettings()
    {
        if (!_userSettings.HasWindowBounds ||
            !double.IsFinite(_userSettings.WindowWidth) ||
            !double.IsFinite(_userSettings.WindowHeight) ||
            !double.IsFinite(_userSettings.WindowLeft) ||
            !double.IsFinite(_userSettings.WindowTop))
            return;

        var virtualScreen = new Rect(
            SystemParameters.VirtualScreenLeft,
            SystemParameters.VirtualScreenTop,
            SystemParameters.VirtualScreenWidth,
            SystemParameters.VirtualScreenHeight);
        var width = Math.Clamp(_userSettings.WindowWidth, MinWidth, Math.Max(MinWidth, virtualScreen.Width));
        var height = Math.Clamp(_userSettings.WindowHeight, MinHeight, Math.Max(MinHeight, virtualScreen.Height));
        if (_userSettings.WindowLeft >= virtualScreen.Right ||
            _userSettings.WindowTop >= virtualScreen.Bottom ||
            _userSettings.WindowLeft + width <= virtualScreen.Left ||
            _userSettings.WindowTop + height <= virtualScreen.Top)
            return;
        var bounds = new Rect(_userSettings.WindowLeft, _userSettings.WindowTop, width, height);
        var visibleBounds = bounds;
        visibleBounds.Intersect(virtualScreen);
        if (visibleBounds.IsEmpty || visibleBounds.Width < Math.Min(160, width) || visibleBounds.Height < 48)
            return;

        WindowStartupLocation = WindowStartupLocation.Manual;
        Left = bounds.Left;
        Top = bounds.Top;
        Width = width;
        Height = height;
        if (string.Equals(_userSettings.WindowState, "Maximized", StringComparison.Ordinal))
            WindowState = WindowState.Maximized;
    }

    private void RestoreLogViewSettings()
    {
        var source = LogSourceSelector.Items
            .OfType<ComboBoxItem>()
            .FirstOrDefault(item => string.Equals(item.Tag as string, _userSettings.LogSource, StringComparison.Ordinal));
        if (source != null)
            LogSourceSelector.SelectedItem = source;

        var level = LogLevelFilter.Items
            .OfType<ComboBoxItem>()
            .FirstOrDefault(item => string.Equals(item.Tag as string, _userSettings.LogLevel, StringComparison.Ordinal));
        if (level != null)
            LogLevelFilter.SelectedItem = level;

        AutoScrollBox.IsChecked = _userSettings.FollowOutput;
        SoftWrapBox.IsChecked = _userSettings.SoftWrap;
    }

    private void SaveUserPreferences()
    {
        var bounds = WindowState == WindowState.Normal
            ? new Rect(Left, Top, Width, Height)
            : RestoreBounds;
        if (!bounds.IsEmpty &&
            double.IsFinite(bounds.Left) &&
            double.IsFinite(bounds.Top) &&
            double.IsFinite(bounds.Width) &&
            double.IsFinite(bounds.Height))
        {
            _userSettings.WindowLeft = bounds.Left;
            _userSettings.WindowTop = bounds.Top;
            _userSettings.WindowWidth = bounds.Width;
            _userSettings.WindowHeight = bounds.Height;
            _userSettings.HasWindowBounds = true;
        }

        if (WindowState != WindowState.Minimized)
            _userSettings.WindowState = WindowState == WindowState.Maximized ? "Maximized" : "Normal";
        _userSettings.LogSource = GetSelectedLogSource();
        _userSettings.LogLevel = GetSelectedLogLevel();
        _userSettings.FollowOutput = AutoScrollBox.IsChecked == true;
        _userSettings.SoftWrap = SoftWrapBox.IsChecked == true;

        try
        {
            var settingsDirectory = Path.GetDirectoryName(_settingsPath)!;
            Directory.CreateDirectory(settingsDirectory);
            var temporaryPath = _settingsPath + ".tmp";
            File.WriteAllText(temporaryPath, JsonSerializer.Serialize(
                _userSettings,
                new JsonSerializerOptions { WriteIndented = true }));
            File.Move(temporaryPath, _settingsPath, overwrite: true);
        }
        catch (IOException ex)
        {
            AppendLauncherLog($"Could not save launcher preferences: {ex.Message}");
        }
        catch (UnauthorizedAccessException ex)
        {
            AppendLauncherLog($"Could not save launcher preferences: {ex.Message}");
        }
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
        if (_portCheckRunning || _stopInProgress) return;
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

            if (listening && StatusText.Text != "RUNNING")
            {
                SetStatus("RUNNING", "#22C55E");
                CheckServer.Text = "Spring Boot · listening on :8085";
                _startedAt ??= DateTime.UtcNow;
                _uptimeTimer.Start();
            }
            else if (!runnerActive && !listening &&
                     (StatusText.Text is "RUNNING" or "STARTING"))
            {
                SetStatus("STOPPED", "#F59E0B");
                CheckServer.Text = "Spring Boot · stopped";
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
        await StopProcess();
        await StartLauncher(forceRebuild: false);
    }

    private async void Stop_Click(object sender, RoutedEventArgs e) => await StopProcess();

    private async Task StartLauncher(bool forceRebuild)
    {
        if (_startInProgress || _stopInProgress) return;

        if (_runnerProcess is { HasExited: false })
        {
            AppendLauncherLog("[LAUNCHER] Already running.");
            return;
        }

        _startInProgress = true;
        StartBtn.IsEnabled = false;
        StopBtn.IsEnabled = false;
        RestartBtn.IsEnabled = false;
        RebuildBtn.IsEnabled = false;
        try
        {
            if (await IsPortListeningAsync(8085))
            {
                AppendLauncherLog("[LAUNCHER] Port 8085 is already listening; stop the existing server before starting another.");
                SetButtonsRunning(true);
                await SyncPortStateAsync();
                return;
            }

            if (!File.Exists(_coreScriptPath))
            {
                AppendLauncherLog($"[LAUNCHER] Missing core script: {_coreScriptPath}");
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
            _shutdownToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            psi.Environment["LAN_STREAMER_SHUTDOWN_TOKEN"] = _shutdownToken;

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
                CheckFrontend.Text = forceRebuild ? "Frontend · rebuilding..." : "Frontend · checking...";
                CheckBackend.Text = forceRebuild ? "Backend JAR · rebuilding..." : "Backend JAR · checking...";
                CheckServer.Text = "Spring Boot · pending";

                _runnerProcess.Start();
                _runnerProcess.BeginOutputReadLine();
                _runnerProcess.BeginErrorReadLine();
            }
            catch (Exception ex)
            {
                AppendLauncherLog($"[LAUNCHER] Failed to start core script: {ex.Message}");
                _runnerProcess?.Dispose();
                _runnerProcess = null;
                _shutdownToken = null;
                SetButtonsRunning(false);
                SetStatus("ERROR", "#EF4444");
            }
        }
        finally
        {
            _startInProgress = false;
            RestartBtn.IsEnabled = true;
        }
    }

    private async Task StopProcess()
    {
        if (_stopInProgress) return;

        _stopInProgress = true;
        SetStatus("STOPPING", "#F59E0B");
        CheckServer.Text = $"Spring Boot · draining active requests (up to {GracefulShutdownGraceSeconds}s)";
        SetButtonsRunning(true);
        StopBtn.IsEnabled = false;
        RestartBtn.IsEnabled = false;

        try
        {
            var proc = _runnerProcess;
            var serverProcessId = _serverProcessId;
            if (await IsPortListeningAsync(8085))
            {
                serverProcessId ??= await Task.Run(() => GetListeningProcessId(8085));
            }

            var gracefulShutdownRequested = false;
            var shutdownRequestMayHaveStarted = false;
            if (serverProcessId is int ownerProcessId &&
                await Task.Run(() => IsLanStreamerProcess(ownerProcessId)))
            {
                (gracefulShutdownRequested, shutdownRequestMayHaveStarted) =
                    await RequestGracefulShutdownAsync();
            }

            if (gracefulShutdownRequested || shutdownRequestMayHaveStarted)
            {
                AppendLauncherLog($"[LAUNCHER] Waiting up to {GracefulShutdownGraceSeconds} seconds for active requests and playback to drain.");
                var processToWaitFor = proc is { HasExited: false }
                    ? proc
                    : TryGetProcess(serverProcessId);
                if (processToWaitFor is not null)
                {
                    try
                    {
                        using var timeout = new CancellationTokenSource(
                            TimeSpan.FromSeconds(GracefulShutdownWaitSeconds)
                        );
                        await processToWaitFor.WaitForExitAsync(timeout.Token);
                    }
                    catch (OperationCanceledException)
                    {
                        AppendLauncherLog("[LAUNCHER] Graceful shutdown deadline reached; forcing remaining processes to stop.");
                    }
                    catch (Exception ex)
                    {
                        AppendLauncherLog($"[LAUNCHER] Error waiting for graceful shutdown: {ex.Message}");
                    }
                }
            }

            if (proc is { HasExited: false })
            {
                try
                {
                    proc.Kill(entireProcessTree: true);
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                    await proc.WaitForExitAsync(timeout.Token);
                    AppendLauncherLog("[LAUNCHER] Stopped the launcher process tree.");
                }
                catch (Exception ex)
                {
                    AppendLauncherLog($"[LAUNCHER] Failed stopping launcher process tree: {ex.Message}");
                }
            }

            if (await IsPortListeningAsync(8085))
            {
                var processId = await Task.Run(() => GetListeningProcessId(8085)) ?? serverProcessId;
                if (processId is int remainingProcessId &&
                    await Task.Run(() => IsLanStreamerProcess(remainingProcessId)))
                {
                    try
                    {
                        var server = Process.GetProcessById(remainingProcessId);
                        if (!server.HasExited)
                        {
                            server.Kill(entireProcessTree: true);
                            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                            await server.WaitForExitAsync(timeout.Token);
                        }
                        AppendLauncherLog($"[LAUNCHER] Forced LAN Streamer process {remainingProcessId} to stop.");
                    }
                    catch (Exception ex)
                    {
                        AppendLauncherLog($"[LAUNCHER] Failed stopping LAN Streamer process {remainingProcessId}: {ex.Message}");
                    }
                }
                else
                {
                    AppendLauncherLog("[LAUNCHER] Port 8085 is owned by another process; left it running.");
                }
            }

            _runnerProcess = null;
            _serverProcessId = null;
            _shutdownToken = null;
            _startedAt = null;
            _uptimeTimer.Stop();
            SetStatus("STOPPED", "#F59E0B");
            CheckServer.Text = "• Spring Boot: stopped";
            SetButtonsRunning(false);
            RestartBtn.IsEnabled = !_startInProgress;
        }
        finally
        {
            _stopInProgress = false;
        }
    }

    private async Task<(bool Accepted, bool MayHaveStarted)> RequestGracefulShutdownAsync()
    {
        if (string.IsNullOrWhiteSpace(_shutdownToken))
        {
            AppendLauncherLog("[LAUNCHER] No launcher shutdown token is available; using forced shutdown.");
            return (false, false);
        }

        var scheme = GetConfiguredServerScheme();
        var host = scheme == "https" ? "lan-streamer.local" : "127.0.0.1";
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            $"{scheme}://{host}:8085/internal/launcher/shutdown"
        );
        request.Headers.TryAddWithoutValidation("X-Lan-Streamer-Shutdown", _shutdownToken);
        try
        {
            using var response = await ShutdownHttpClient.SendAsync(request);
            if (response.StatusCode == HttpStatusCode.Accepted)
            {
                AppendLauncherLog("[LAUNCHER] Graceful server shutdown accepted.");
                return (true, false);
            }

            AppendLauncherLog($"[LAUNCHER] Graceful server shutdown was rejected (HTTP {(int)response.StatusCode}); using forced shutdown.");
            return (false, false);
        }
        catch (HttpRequestException ex)
        {
            AppendLauncherLog($"[LAUNCHER] Shutdown response was interrupted; allowing graceful shutdown to finish: {ex.Message}");
            return (false, true);
        }
        catch (TaskCanceledException ex)
        {
            AppendLauncherLog($"[LAUNCHER] Shutdown request timed out; allowing graceful shutdown to finish: {ex.Message}");
            return (false, true);
        }
    }

    private static async ValueTask<Stream> ConnectShutdownRequestToLoopbackAsync(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            await socket.ConnectAsync(IPAddress.Loopback, context.DnsEndPoint.Port, cancellationToken);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    private static Process? TryGetProcess(int? processId)
    {
        if (processId is not int id) return null;
        try
        {
            return Process.GetProcessById(id);
        }
        catch (ArgumentException)
        {
            return null;
        }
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
                CheckFrontend.Text = "Frontend · building if changed";
                CheckBackend.Text = "Backend JAR · packaging...";
            }
            else if (line.Contains("Frontend up to date"))
                CheckFrontend.Text = "Frontend · up to date (skipped)";
            else if (line.Contains("Backend JAR up to date"))
                CheckBackend.Text = "Backend JAR · up to date (skipped)";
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
                CheckBackend.Text = $"JAR · {jar}";
            }
            else if (line.Contains("STATE:STARTING"))
            {
                SetStatus("STARTING", "#06B6D4");
                CheckServer.Text = "Spring Boot · starting...";
            }
            else if (line.Contains("STATE:RUNNING"))
            {
                SetStatus("RUNNING", "#22C55E");
                CheckServer.Text = "Spring Boot · running on :8085";
                _startedAt = DateTime.UtcNow;
                UptimeText.Text = "00:00:00";
                _uptimeTimer.Start();
            }
            else if (line.Contains("STATE:ERROR"))
            {
                SetStatus("ERROR", "#EF4444");
                CheckServer.Text = "Spring Boot · startup error";
            }
            else if (line.Contains("STATE:STOPPED"))
            {
                SetStatus("STOPPED", "#F59E0B");
                CheckServer.Text = "Spring Boot · stopped";
            }
        });
    }

    private void AppendLog(string line)
    {
        _pendingLogLines.Enqueue(line);
    }

    private void AppendLauncherLog(string message)
    {
        var line = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}] {message}";
        AppendLog(line);

        try
        {
            var logPath = Path.Combine(_repoRoot, "logs", "launcher.log");
            Directory.CreateDirectory(Path.GetDirectoryName(logPath)!);
            using var stream = new FileStream(
                logPath,
                FileMode.Append,
                FileAccess.Write,
                FileShare.ReadWrite
            );
            var bytes = System.Text.Encoding.UTF8.GetBytes(line + Environment.NewLine);
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }
        catch (IOException ex)
        {
            _pendingLogLines.Enqueue($"[LAUNCHER] Could not write launcher log: {ex.Message}");
        }
        catch (UnauthorizedAccessException ex)
        {
            _pendingLogLines.Enqueue($"[LAUNCHER] Could not write launcher log: {ex.Message}");
        }
    }

    private void FlushPendingLogs()
    {
        var batch = new List<string>(250);
        while (batch.Count < 250 && _pendingLogLines.TryDequeue(out var line))
        {
            batch.Add(line);
        }

        if (batch.Count == 0) return;

        _logEntries.AddRange(batch);
        var removedEntries = _logEntries.Count > MaxVisibleLogEntries;
        if (removedEntries)
        {
            _logEntries.RemoveRange(0, _logEntries.Count - MaxVisibleLogEntries);
        }

        if (GetSelectedLogSource() == "Live")
        {
            if (removedEntries || IsLogFiltered())
                RefreshLogView();
            else
            {
                AppendLogBatch(batch);
                UpdateLogCount(_logEntries);
            }
        }
    }

    private void AppendLogBatch(IEnumerable<string> lines)
    {
        var paragraph = new Paragraph();
        var hasLines = false;
        foreach (var line in lines)
        {
            if (!IsLogLineVisible(line))
                continue;

            if (hasLines)
                paragraph.Inlines.Add(new LineBreak());
            var displayLine = GetDisplayLogLine(line);
            paragraph.Inlines.Add(new Run(displayLine) { Foreground = GetLogBrush(line) });
            if (SoftWrapBox.IsChecked != true)
                _logContentWidth = Math.Max(_logContentWidth, EstimateLogLineWidth(displayLine));
            hasLines = true;
        }

        if (hasLines)
            LogBox.Document.Blocks.Add(paragraph);
        ApplyLogDocumentWidth();
        if (!hasLines) return;

        if (AutoScrollBox.IsChecked == true)
            LogBox.ScrollToEnd();
    }

    private void LogFilter_Changed(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        RefreshLogView();
    }

    private void LogMaskSetting_Changed(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        RefreshLogView();
    }

    private void LogLevel_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded) return;
        SaveUserPreferences();
        UpdateClearButtons();
        RefreshLogView();
    }

    private void LogViewSetting_Changed(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        SaveUserPreferences();
        RefreshLogView();
    }

    private void LogSource_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded) return;
        SaveUserPreferences();
        UpdateClearButtons();
        RefreshLogView();
    }

    private bool IsLogFiltered() =>
        !string.IsNullOrWhiteSpace(LogSearchBox.Text) ||
        GetSelectedLogLevel() != "All";

    private string GetSelectedLogLevel() =>
        (LogLevelFilter.SelectedItem as System.Windows.Controls.ComboBoxItem)?.Tag as string ?? "All";

    private string GetSelectedLogSource() =>
        (LogSourceSelector.SelectedItem as System.Windows.Controls.ComboBoxItem)?.Tag as string ?? "Live";

    private bool IsLogLineVisible(string line)
    {
        var search = LogSearchBox.Text;
        var searchableLine = GetDisplayLogLine(line);
        if (!string.IsNullOrWhiteSpace(search) &&
            !searchableLine.Contains(search, StringComparison.OrdinalIgnoreCase))
            return false;

        return IsLogLineAtSelectedLevel(line);
    }

    private bool IsLogLineAtSelectedLevel(string line) =>
        GetSelectedLogLevel() switch
        {
            "Error" => IsErrorLogLine(line),
            "Warning" => IsWarningLogLine(line),
            "Launcher" => ContainsAny(line, "[LAUNCHER]", "STATE:"),
            _ => true
        };

    private void UpdateClearButtons()
    {
        var source = GetSelectedLogSource();
        var isLive = source == "Live";
        var activeLog = IsSelectedLogFileActive();
        ClearLogBtn.IsEnabled = !isLive && !activeLog;
        ClearLogBtn.ToolTip = isLive
            ? "Live output has no single log file; use Clear view."
            : activeLog
                ? "Stop the active operation before clearing its log file."
                : $"Delete matching {GetSelectedLogLevel()} entries from {source}.";
        ClearViewBtn.IsEnabled = true;
    }

    private bool IsSelectedLogFileActive() => GetSelectedLogSource() switch
    {
        "server.log" or "access.log" or "auth-audit.log" =>
            StatusText.Text is "RUNNING" or "STARTING" or "STOPPING",
        "build.log" => StatusText.Text is "BUILDING" or "CHECKING",
        _ => false
    };

    private void RefreshLogView()
    {
        var previousScrollOffset = LogBox.VerticalOffset;
        var previousHorizontalOffset = SoftWrapBox.IsChecked == true ? 0 : LogBox.HorizontalOffset;
        LogBox.Document.Blocks.Clear();
        _logContentWidth = 0;
        ApplyLogDocumentWidth();
        var isLiveSource = GetSelectedLogSource() == "Live";
        if (isLiveSource)
            LogSourceStatusText.Text = "Live output from the current launcher session.";
        var entries = isLiveSource ? _logEntries : ReadSelectedLogFile();
        if (entries == null)
            return;

        var visibleLines = entries.Where(IsLogLineVisible).ToList();
        AppendLogBatch(visibleLines);
        UpdateLogCount(entries, visibleLines.Count);
        if (AutoScrollBox.IsChecked == true)
            LogBox.ScrollToEnd();
        else
            LogBox.ScrollToVerticalOffset(previousScrollOffset);
        LogBox.ScrollToHorizontalOffset(previousHorizontalOffset);
    }

    private double EstimateLogLineWidth(string line) =>
        Math.Min(1_000_000, line.Length * LogBox.FontSize * 0.62 + 24);

    private void ApplyLogDocumentWidth()
    {
        LogBox.Document.PageWidth = SoftWrapBox.IsChecked == true
            ? double.NaN
            : Math.Max(1, Math.Max(LogBox.ActualWidth, _logContentWidth));
    }

    private List<string>? ReadSelectedLogFile()
    {
        var fileName = GetSelectedLogSource();
        if (fileName == "Live")
            return _logEntries;

        if (!string.Equals(_externalLogSource, fileName, StringComparison.Ordinal))
        {
            _externalLogSource = fileName;
            _externalLogReadOffset = 0;
            _externalLogCreationTimeUtc = default;
            _externalLogLastWriteTimeUtc = default;
            _externalLogEntries.Clear();
        }

        var path = Path.Combine(_repoRoot, "logs", fileName);
        if (!File.Exists(path))
        {
            _externalLogEntries.Clear();
            _externalLogReadOffset = 0;
            LogSourceStatusText.Text = $"{fileName} will appear when that activity occurs.";
            LogCountText.Text = "0 lines";
            return new List<string>();
        }

        try
        {
            using var stream = new FileStream(
                path,
                FileMode.Open,
                FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete
            );
            var fileLength = stream.Length;
            var creationTime = File.GetCreationTimeUtc(path);
            var lastWriteTime = File.GetLastWriteTimeUtc(path);
            var resetCache = _externalLogReadOffset == 0 ||
                             fileLength < _externalLogReadOffset ||
                             creationTime != _externalLogCreationTimeUtc ||
                             (fileLength == _externalLogReadOffset &&
                              lastWriteTime != _externalLogLastWriteTimeUtc);
            if (resetCache)
                _externalLogEntries.Clear();

            var start = resetCache
                ? Math.Max(0, fileLength - MaxLogTailBytes)
                : Math.Max(_externalLogReadOffset, fileLength - MaxLogTailBytes);
            stream.Seek(start, SeekOrigin.Begin);
            using var reader = new StreamReader(stream, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
            if (start > 0)
                reader.ReadLine();

            var newLines = new List<string>();
            while (reader.ReadLine() is { } line)
                newLines.Add(line);

            _externalLogEntries.AddRange(newLines);
            if (_externalLogEntries.Count > MaxVisibleLogEntries)
                _externalLogEntries.RemoveRange(0, _externalLogEntries.Count - MaxVisibleLogEntries);
            _externalLogReadOffset = fileLength;
            _externalLogCreationTimeUtc = creationTime;
            _externalLogLastWriteTimeUtc = lastWriteTime;
            LogSourceStatusText.Text = $"Showing the latest {_externalLogEntries.Count:N0} lines from {fileName}.";
            return _externalLogEntries;
        }
        catch (IOException ex)
        {
            _externalLogEntries.Clear();
            _externalLogReadOffset = 0;
            LogSourceStatusText.Text = $"Unable to read {fileName}: {ex.Message}";
            LogCountText.Text = "Log read failed";
            return null;
        }
        catch (UnauthorizedAccessException ex)
        {
            _externalLogEntries.Clear();
            _externalLogReadOffset = 0;
            LogSourceStatusText.Text = $"Unable to read {fileName}: {ex.Message}";
            LogCountText.Text = "Log read failed";
            return null;
        }
    }

    private void UpdateLogCount(IReadOnlyCollection<string> entries, int? visibleCount = null)
    {
        var matchedCount = visibleCount ?? entries.Count(IsLogLineVisible);
        LogCountText.Text = IsLogFiltered()
            ? $"{matchedCount:N0} / {entries.Count:N0} lines"
            : $"{entries.Count:N0} lines";
    }

    private string GetDisplayLogLine(string line)
    {
        var sanitized = SecretValueRegex.Replace(line, "$1[REDACTED]");
        sanitized = QueryValueRegex.Replace(sanitized, "$1=[REDACTED]");
        if (MaskSensitiveBox.IsChecked != true)
            return sanitized;

        sanitized = IdentifierValueRegex.Replace(sanitized, "$1[IDENTIFIER REDACTED]");
        return IpAddressRegex.Replace(sanitized, "[IP REDACTED]");
    }

    private static bool IsErrorLogLine(string line) =>
        ContainsAny(line, "ERROR", "Exception", "STATE:ERROR") ||
        GetHttpStatusCode(line) is >= 500;

    private static bool IsWarningLogLine(string line) =>
        ContainsAny(
            line,
            "WARN",
            "STATE:STOPPED",
            "outcome=FAILED",
            "outcome=REJECTED",
            "outcome=NOT_FOUND"
        ) ||
        GetHttpStatusCode(line) is >= 400 and < 500;

    private static int? GetHttpStatusCode(string line)
    {
        var statusIndex = line.IndexOf("status=", StringComparison.OrdinalIgnoreCase);
        if (statusIndex < 0)
            return null;

        var statusValue = line[(statusIndex + "status=".Length)..].Split(' ', 2)[0];
        return int.TryParse(statusValue, out var status) ? status : null;
    }

    private Brush GetLogBrush(string line)
    {
        if (IsErrorLogLine(line))
            return (Brush)FindResource("ErrorLogBrush");
        if (IsWarningLogLine(line))
            return (Brush)FindResource("WarningLogBrush");
        if (ContainsAny(line, "[LAUNCHER]", "STATE:"))
            return (Brush)FindResource("LauncherLogBrush");
        if (ContainsAny(line, "READY", "LAN URL", "mDNS"))
            return (Brush)FindResource("ReadyLogBrush");
        return (Brush)FindResource("DefaultLogBrush");
    }

    private void ThemeToggle_Click(object sender, RoutedEventArgs e)
    {
        _isDarkTheme = !_isDarkTheme;
        ApplyTheme(_isDarkTheme);
    }

    private void ApplyTheme(bool dark)
    {
        SetThemeBrush("WindowBackgroundBrush", dark ? 0x0B1120 : 0xF1F5F9);
        SetThemeBrush("TextPrimaryBrush", dark ? 0xE2E8F0 : 0x0F172A);
        SetThemeBrush("TextSecondaryBrush", dark ? 0x94A3B8 : 0x475569);
        SetThemeBrush("TextMutedBrush", 0x64748B);
        SetThemeBrush("PanelBrush", dark ? 0x111C2F : 0xFFFFFF);
        SetThemeBrush("PanelBorderBrush", dark ? 0x243247 : 0xCBD5E1);
        SetThemeBrush("InsetBrush", dark ? 0x0E1727 : 0xF8FAFC);
        SetThemeBrush("InputBackgroundBrush", dark ? 0x0B1220 : 0xFFFFFF);
        SetThemeBrush("ButtonBackgroundBrush", dark ? 0x1E293B : 0xE2E8F0);
        SetThemeBrush("ButtonBorderBrush", dark ? 0x334155 : 0xCBD5E1);
        SetThemeBrush("ButtonHoverBrush", dark ? 0x29384D : 0xCBD5E1);
        SetThemeBrush("AccentBrush", dark ? 0x38BDF8 : 0x0369A1);
        SetThemeBrush("PrimaryActionBrush", dark ? 0x0E7490 : 0xBAE6FD);
        SetThemeBrush("PrimaryActionBorderBrush", dark ? 0x0891B2 : 0x7DD3FC);
        SetThemeBrush("LocalBadgeBrush", dark ? 0x102A36 : 0xCFFAFE);
        SetThemeBrush("LocalBadgeBorderBrush", dark ? 0x164E63 : 0x67E8F9);
        SetThemeBrush("LocalBadgeTextBrush", dark ? 0x67E8F9 : 0x155E75);
        SetThemeBrush("LogBackgroundBrush", dark ? 0x080F1C : 0xFFFFFF);
        SetThemeBrush("LogBorderBrush", dark ? 0x1E293B : 0xCBD5E1);
        SetThemeBrush("ErrorLogBrush", dark ? 0xF87171 : 0xB91C1C);
        SetThemeBrush("WarningLogBrush", dark ? 0xFBBF24 : 0xA16207);
        SetThemeBrush("LauncherLogBrush", dark ? 0x38BDF8 : 0x0369A1);
        SetThemeBrush("ReadyLogBrush", dark ? 0x4ADE80 : 0x15803D);
        SetThemeBrush("DefaultLogBrush", dark ? 0xE2E8F0 : 0x1E293B);
        ThemeToggleBtn.Content = dark ? "Use light theme" : "Use dark theme";

        if (IsLoaded)
        {
            UpdateClearButtons();
            RefreshLogView();
        }
    }

    private void SetThemeBrush(string key, int rgb)
    {
        Resources[key] = CreateFrozenBrush(
            (byte)(rgb >> 16),
            (byte)(rgb >> 8),
            (byte)rgb
        );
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
        StatusDetailText.Text = state switch
        {
            "IDLE" => "Ready when you are",
            "CHECKING" => "Checking project changes...",
            "BUILDING" => "Building changed components...",
            "STARTING" => "Starting LAN Streamer on port 8085...",
            "RUNNING" => "Server is ready to accept connections",
            "STOPPING" => "Draining active requests before shutdown...",
            "STOPPED" => "Server is stopped",
            "ERROR" => "Startup failed; review the log for details",
            _ => throw new ArgumentOutOfRangeException(nameof(state), state, "Unknown launcher state.")
        };
        StartupProgress.Visibility = state is "CHECKING" or "BUILDING" or "STARTING" or "STOPPING"
            ? Visibility.Visible
            : Visibility.Collapsed;
        StatusDot.Fill = hexColor switch
        {
            "#38BDF8" => CheckingStatusBrush,
            "#A855F7" => BuildingStatusBrush,
            "#06B6D4" => StartingStatusBrush,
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
        RefreshLogView();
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
        var entries = GetSelectedLogSource() == "Live" ? _logEntries : _externalLogEntries;
        var visibleLines = entries
            .Where(IsLogLineVisible)
            .Select(GetDisplayLogLine);
        Clipboard.SetText(string.Join(Environment.NewLine, visibleLines));
    }

    private void ClearView_Click(object sender, RoutedEventArgs e)
    {
        ClearLogView();
    }

    private void ClearLogView()
    {
        var removed = 0;
        IReadOnlyCollection<string> entries;
        if (GetSelectedLogSource() == "Live")
        {
            removed += _logEntries.RemoveAll(IsLogLineVisible);
            var pendingLines = new List<string>();
            while (_pendingLogLines.TryDequeue(out var line))
            {
                if (IsLogLineVisible(line))
                    removed++;
                else
                    pendingLines.Add(line);
            }
            foreach (var line in pendingLines)
                _pendingLogLines.Enqueue(line);
            entries = _logEntries;
        }
        else
        {
            removed = _externalLogEntries.RemoveAll(IsLogLineVisible);
            entries = _externalLogEntries;
        }

        RefreshLogView();
        UpdateLogCount(entries);
        LogSourceStatusText.Text = $"Cleared {removed:N0} matching lines from view; source log files are unchanged.";
    }

    private void ClearLog_Click(object sender, RoutedEventArgs e)
    {
        var source = GetSelectedLogSource();
        if (source == "Live")
            return;
        if (IsSelectedLogFileActive())
        {
            MessageBox.Show(this,
                "Stop the active operation before clearing its log file.",
                "Cannot clear active log",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
            return;
        }

        var logPath = Path.Combine(_repoRoot, "logs", source);
        if (!File.Exists(logPath))
        {
            LogSourceStatusText.Text = $"{source} does not exist yet.";
            return;
        }

        var level = GetSelectedLogLevel();
        var confirmation = MessageBox.Show(
            this,
            $"Permanently remove {level} entries from {source}? The search box is not applied.",
            "Clear log file",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning);
        if (confirmation != MessageBoxResult.Yes)
            return;

        var temporaryPath = $"{logPath}.{Guid.NewGuid():N}.tmp";
        var removed = 0;
        try
        {
            using (var input = new StreamReader(new FileStream(
                       logPath,
                       FileMode.Open,
                       FileAccess.Read,
                       FileShare.ReadWrite | FileShare.Delete)))
            using (var output = new StreamWriter(new FileStream(
                       temporaryPath,
                       FileMode.CreateNew,
                       FileAccess.Write,
                       FileShare.None)))
            {
                while (input.ReadLine() is { } line)
                {
                    if (IsLogLineAtSelectedLevel(line))
                        removed++;
                    else
                        output.WriteLine(line);
                }
            }

            File.Move(temporaryPath, logPath, overwrite: true);
            _externalLogSource = null;
            _externalLogReadOffset = 0;
            _externalLogEntries.Clear();
            RefreshLogView();
            LogSourceStatusText.Text = $"Removed {removed:N0} {level} entries from {source}.";
        }
        catch (IOException ex)
        {
            LogSourceStatusText.Text = $"Unable to clear {source}: {ex.Message}";
        }
        catch (UnauthorizedAccessException ex)
        {
            LogSourceStatusText.Text = $"Unable to clear {source}: {ex.Message}";
        }
        finally
        {
            if (File.Exists(temporaryPath))
            {
                try
                {
                    File.Delete(temporaryPath);
                }
                catch (IOException ex)
                {
                    AppendLauncherLog($"Could not remove temporary log file {temporaryPath}: {ex.Message}");
                }
                catch (UnauthorizedAccessException ex)
                {
                    AppendLauncherLog($"Could not remove temporary log file {temporaryPath}: {ex.Message}");
                }
            }
        }
    }

    private void OpenApp_Click(object sender, RoutedEventArgs e)
    {
        var scheme = GetConfiguredServerScheme();
        Process.Start(new ProcessStartInfo($"{scheme}://lan-streamer.local:8085") { UseShellExecute = true });
    }

    private void ToggleNetworkLinks_Click(object sender, RoutedEventArgs e)
    {
        var showLinks = NetworkLinksPanel.Visibility != Visibility.Visible;
        NetworkLinksPanel.Visibility = showLinks ? Visibility.Visible : Visibility.Collapsed;
        NetworkLinksToggleBtn.Content = showLinks ? "Hide network links  −" : "Show network links  +";
    }

    private void CopyNetworkLink_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button button)
            throw new InvalidOperationException("Network link copy action must be triggered by a button.");

        var (url, label) = button.Tag?.ToString() switch
        {
            "Lan" => (LanLink.NavigateUri.AbsoluteUri, "LAN address"),
            "Mdns" => (MdnsLink.NavigateUri.AbsoluteUri, "local name"),
            _ => throw new InvalidOperationException("Unknown network link copy action.")
        };

        Clipboard.SetText(url);
        NetworkCopyStatusText.Text = $"Copied {label} to clipboard";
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

    private sealed class LauncherUserSettings
    {
        public bool HasWindowBounds { get; set; }
        public double WindowLeft { get; set; }
        public double WindowTop { get; set; }
        public double WindowWidth { get; set; } = 1080;
        public double WindowHeight { get; set; } = 740;
        public string WindowState { get; set; } = "Normal";
        public string LogSource { get; set; } = "Live";
        public string LogLevel { get; set; } = "All";
        public bool FollowOutput { get; set; } = true;
        public bool SoftWrap { get; set; }
    }
}
