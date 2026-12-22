package com.lanstreamer.controller;

import com.lanstreamer.util.NetworkUtil;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/diagnose")
public class DiagnoserController {

    @Value("${server.port:8085}")
    private int serverPort;

    @Value("${server.address:0.0.0.0}")
    private String serverAddress;

    @Value("${lan-streamer.pin:Not set}")
    private String currentPin;

    @Value("${telegram.enabled:false}")
    private boolean telegramEnabled;

    @Value("${server.ssl.enabled:false}")
    private boolean sslEnabled;

    @GetMapping("/status")
    public Map<String, Object> runDiagnostics() {
        Map<String, Object> report = new LinkedHashMap<>();
        var checks = new ArrayList<>();

        String lanIp = NetworkUtil.getLocalIpAddress();
        String scheme = sslEnabled ? "https" : "http";
        boolean isBoundAll = "0.0.0.0".equals(serverAddress) || "::".equals(serverAddress);

        // 1. Server Bind Address
        checks.add(check(
                "Server Bind Address",
                isBoundAll,
                isBoundAll ? "Bound to 0.0.0.0 (accepts LAN devices)" : "Bound to " + serverAddress + " (only works on this PC!)",
                "Set server.address=0.0.0.0 in application.properties and restart."
        ));

        // 2. Local IP Check
        boolean validLanIp = lanIp != null && !lanIp.startsWith("127.") && !lanIp.isBlank();
        checks.add(check(
                "Wi-Fi LAN IP Detection",
                validLanIp,
                validLanIp ? "Detected IP: " + lanIp : "Could not detect a valid Wi-Fi IP (got: " + lanIp + ")",
                "Make sure this PC is connected to your home Wi-Fi (not disconnected or only on loopback)."
        ));

        // 3. Port Reachability (Self-test on LAN IP)
        boolean lanPortOpen = validLanIp && isPortOpen(lanIp, serverPort);
        checks.add(check(
                "Local Port (" + serverPort + ") Self-Test",
                lanPortOpen,
                lanPortOpen ? "Listening on " + scheme + "://" + lanIp + ":" + serverPort : "Not reachable on " + lanIp + ":" + serverPort,
                "Check if another app is using port " + serverPort + " or if server.address is not 0.0.0.0."
        ));

        // 4. Windows Network Profile & Firewall (Windows only)
        String os = System.getProperty("os.name", "").toLowerCase();
        if (os.contains("win")) {
            String profile = runPowerShell("(Get-NetConnectionProfile | Where-Object {$_.IPv4Connectivity -ne 'Disconnected'} | Select-Object -First 1 -ExpandProperty NetworkCategory)");
            boolean isPrivate = profile.toLowerCase().contains("private");
            checks.add(check(
                    "Windows Wi-Fi Profile",
                    isPrivate,
                    isPrivate ? "Set to Private (good for home LAN)" : "Currently set to '" + (profile.isBlank() ? "Unknown/Public" : profile) + "'",
                    "Change Wi-Fi profile to Private in Windows Settings > Network & internet > Wi-Fi."
            ));

            String fwRule = runPowerShell("Get-NetFirewallRule -DisplayName '*LAN Streamer*' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Enabled");
            boolean fwOk = fwRule.toLowerCase().contains("true");
            checks.add(check(
                    "Windows Firewall Rule (TCP " + serverPort + ")",
                    fwOk,
                    fwOk ? "Inbound rule exists and is Enabled" : "No inbound firewall rule found for port " + serverPort,
                    "Run the one-click PowerShell command below as Administrator to allow port " + serverPort + "."
            ));
        }

        // 5. Telegram Config
        checks.add(check(
                "Telegram Notifier",
                telegramEnabled,
                telegramEnabled ? "Enabled (will send IP & PIN on boot)" : "Disabled in application.properties",
                "Optional: Set telegram.enabled=true with your bot token & chat ID."
        ));

        report.put("lanIp", lanIp);
        report.put("port", serverPort);
        report.put("scheme", scheme);
        report.put("mdnsUrl", scheme + "://lan-streamer.local:" + serverPort);
        report.put("directUrl", scheme + "://" + lanIp + ":" + serverPort);
        report.put("pin", currentPin);
        report.put("os", System.getProperty("os.name"));
        report.put("firewallCommand",
                "New-NetFirewallRule -DisplayName \"LAN Streamer (TCP " + serverPort + ")\" -Direction Inbound -LocalPort " + serverPort + " -Protocol TCP -Action Allow -Profile Private");
        report.put("checks", checks);
        return report;
    }

    @PostMapping("/save-config")
    public Map<String, String> saveConfig(@RequestBody Map<String, String> payload) {
        try {
            Path propsPath = Path.of("src/main/resources/application.properties");
            String content = Files.exists(propsPath) ? Files.readString(propsPath) : "";
            StringBuilder appended = new StringBuilder();

            for (Map.Entry<String, String> entry : payload.entrySet()) {
                String key = entry.getKey().trim();
                String val = entry.getValue().trim();
                String escapedKey = key.replace(".", "\\.");
                if (content.matches("(?s).*(^|\\r?\\n)" + escapedKey + "=.*")) {
                    content = content.replaceAll("(?m)^" + escapedKey + "=.*$", key + "=" + val);
                } else {
                    appended.append(System.lineSeparator()).append(key).append("=").append(val);
                }
            }

            Files.writeString(propsPath, (content + appended).trim() + System.lineSeparator());
            return Map.of("status", "ok", "message", "Saved to application.properties! Restart the server in IntelliJ to apply.");
        } catch (Exception e) {
            return Map.of("status", "error", "message", "Failed to save: " + e.getMessage());
        }
    }

    private Map<String, Object> check(String name, boolean ok, String detail, String fix) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name);
        m.put("ok", ok);
        m.put("detail", detail);
        m.put("fix", fix);
        return m;
    }

    private boolean isPortOpen(String host, int port) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), 1000);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String runPowerShell(String command) {
        try {
            ProcessBuilder pb = new ProcessBuilder("powershell", "-NoProfile", "-Command", command);
            pb.redirectErrorStream(true);
            Process p = pb.start();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                StringBuilder out = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    out.append(line).append(" ");
                }
                p.waitFor();
                return out.toString().trim();
            }
        } catch (Exception e) {
            return "";
        }
    }
}