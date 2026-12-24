package com.lanstreamer.controller;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;

@RestController
public class LauncherShutdownController {
    private static final Logger log = LoggerFactory.getLogger(LauncherShutdownController.class);
    private static final String SHUTDOWN_PATH = "/internal/launcher/shutdown";

    private final ConfigurableApplicationContext applicationContext;
    private final String shutdownToken;
    private final AtomicBoolean shutdownScheduled = new AtomicBoolean();

    public LauncherShutdownController(
            ConfigurableApplicationContext applicationContext,
            @Value("${LAN_STREAMER_SHUTDOWN_TOKEN:}") String shutdownToken) {
        this.applicationContext = applicationContext;
        this.shutdownToken = shutdownToken;
    }

    @PostMapping(SHUTDOWN_PATH)
    public ResponseEntity<Void> shutdown(HttpServletRequest request) {
        if (!isLoopback(request.getRemoteAddr())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        String providedToken = request.getHeader("X-Lan-Streamer-Shutdown");
        if (shutdownToken.isBlank() || providedToken == null || !matchesToken(providedToken)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        if (shutdownScheduled.compareAndSet(false, true)) {
            Thread shutdownThread = new Thread(this::closeApplicationContext, "launcher-graceful-shutdown");
            shutdownThread.setDaemon(true);
            shutdownThread.start();
        }
        return ResponseEntity.accepted().build();
    }

    private void closeApplicationContext() {
        try {
            applicationContext.close();
        } catch (RuntimeException exception) {
            log.error("Graceful launcher shutdown failed.", exception);
        }
    }

    private boolean matchesToken(String providedToken) {
        return MessageDigest.isEqual(
                shutdownToken.getBytes(StandardCharsets.UTF_8),
                providedToken.getBytes(StandardCharsets.UTF_8)
        );
    }

    private boolean isLoopback(String remoteAddress) {
        try {
            return InetAddress.getByName(remoteAddress).isLoopbackAddress();
        } catch (UnknownHostException exception) {
            return false;
        }
    }
}
