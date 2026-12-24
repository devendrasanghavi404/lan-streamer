package com.lanstreamer.config;

import com.lanstreamer.service.MdnsService;
import com.lanstreamer.service.TelegramNotifierService;
import com.lanstreamer.util.NetworkUtil;
import com.lanstreamer.util.QrCodeUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

@Slf4j
@Component
public class ServerStartupRunner implements ApplicationRunner {

    private final MdnsService mdnsService;
    private final TelegramNotifierService telegramNotifierService;

    @Value("${server.port:8085}")
    private int serverPort;

    @Value("${lan.auth.pin:Not set}")
    private String currentPin;

    @Value("${server.ssl.enabled:false}")
    private boolean sslEnabled;

    public ServerStartupRunner(MdnsService mdnsService, TelegramNotifierService telegramNotifierService) {
        this.mdnsService = mdnsService;
        this.telegramNotifierService = telegramNotifierService;
    }

    @Override
    public void run(ApplicationArguments args) {
        String lanIp = NetworkUtil.getLocalIpAddress();
        String scheme = sslEnabled ? "https" : "http";
        String localUrl = scheme + "://" + lanIp + ":" + serverPort;
        String mdnsUrl = scheme + "://lan-streamer.local:" + serverPort;

        // Register mDNS broadcast across local Wi-Fi
        mdnsService.registerService(lanIp, serverPort, sslEnabled);

        // Generate ASCII QR matrix (25x25 modules is optimal for URL length)
        String asciiQr = QrCodeUtil.generateAsciiQr(localUrl, 25, 25);

        System.out.println(System.lineSeparator() + "================ LAN STREAMER READY ================");
        System.out.println("Scan QR with a mobile phone camera on the same Wi-Fi subnet:");
        System.out.println();
        System.out.print(asciiQr);
        System.out.println("Direct LAN URL: " + localUrl);
        System.out.println("mDNS Hostname:  " + mdnsUrl);
        System.out.println("====================================================" + System.lineSeparator());

        // Send startup details to Telegram
        telegramNotifierService.sendStartupMessage(lanIp, serverPort, "lan-streamer", currentPin);

        log.info("Server bound on LAN address [{}] and port [{}]", lanIp, serverPort);
    }
}