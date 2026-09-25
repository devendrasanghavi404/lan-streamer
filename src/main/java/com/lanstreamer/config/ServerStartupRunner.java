package com.lanstreamer.config;

import com.lanstreamer.service.MdnsService;
import com.lanstreamer.util.NetworkUtil;
import com.lanstreamer.util.QrCodeUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

@Component
public class ServerStartupRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ServerStartupRunner.class);

    private final MdnsService mdnsService;

    @Value("${server.port:8085}")
    private int serverPort;

    public ServerStartupRunner(MdnsService mdnsService) {
        this.mdnsService = mdnsService;
    }

    @Override
    public void run(ApplicationArguments args) {
        String lanIp = NetworkUtil.getLocalIpAddress();
        String localUrl = "http://" + lanIp + ":" + serverPort;
        String mdnsUrl = "http://lan-streamer.local:" + serverPort;

        // Register mDNS broadcast across local Wi-Fi
        mdnsService.registerService(lanIp, serverPort);

        // Generate ASCII QR matrix (25x25 modules is optimal for URL length)
        String asciiQr = QrCodeUtil.generateAsciiQr(localUrl, 25, 25);

        System.out.println(System.lineSeparator() + "================ LAN STREAMER READY ================");
        System.out.println("Scan QR with a mobile phone camera on the same Wi-Fi subnet:");
        System.out.println();
        System.out.print(asciiQr);
        System.out.println("Direct LAN URL: " + localUrl);
        System.out.println("mDNS Hostname:  " + mdnsUrl);
        System.out.println("====================================================" + System.lineSeparator());

        log.info("Server bound on LAN address [{}] and port [{}]", lanIp, serverPort);
    }
}