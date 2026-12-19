package com.lanstreamer.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

@Service
public class TelegramNotifierService {

    @Value("${telegram.enabled:false}")
    private boolean enabled;

    @Value("${telegram.bot-token:}")
    private String botToken;

    @Value("${telegram.chat-id:}")
    private String chatId;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    public void sendStartupMessage(String localIp, int port, String hostname, String pin) {
        if (!enabled || botToken.isBlank() || chatId.isBlank()) {
            return;
        }

        String text = String.format(
                "🖥️ *LAN Streamer Started*\n" +
                        "• IP URL: http://%s:%d\n" +
                        "• mDNS URL: http://%s.local:%d\n" +
                        "• PIN: `%s`",
                localIp, port, hostname, port, pin
        );

        try {
            String body = "chat_id=" + URLEncoder.encode(chatId, StandardCharsets.UTF_8)
                    + "&text=" + URLEncoder.encode(text, StandardCharsets.UTF_8)
                    + "&parse_mode=Markdown";

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.telegram.org/bot" + botToken + "/sendMessage"))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .timeout(Duration.ofSeconds(5))
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                System.out.println("Telegram notification sent.");
            } else {
                System.out.println("Telegram notification failed: HTTP " + response.statusCode());
            }
        } catch (Exception e) {
            // Silently fail if PC is offline so LAN server still boots cleanly
            System.out.println("Skipped Telegram notification (offline or unreachable): " + e.getMessage());
        }
    }
}