package com.lanstreamer.auth;

import com.lanstreamer.model.ConnectedDevice;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class AuthService {

    // Default PIN: 1234 (configurable in application.properties via lan.auth.pin)
    @Value("${lan.auth.pin:1234}")
    private String serverPin;

    // In-memory token store: Map
    private final Map<String, ConnectedDevice> activeSessions = new ConcurrentHashMap<>();
    private static final Duration SESSION_TTL = Duration.ofHours(24);

    public boolean verifyPin(String pin) {
        return this.serverPin.equals(pin != null ? pin.trim() : null);
    }

    public String createSession(String ipAddress, String userAgent) {
        cleanExpiredSessions();
        String token = UUID.randomUUID().toString();
        ConnectedDevice device = new ConnectedDevice(
                token,
                ipAddress,
                userAgent != null ? userAgent : "Unknown Client",
                Instant.now(),
                Instant.now()
        );
        activeSessions.put(token, device);
        return token;
    }

    public boolean isValidSession(String token) {
        if (token == null || !activeSessions.containsKey(token)) {
            return false;
        }

        ConnectedDevice device = activeSessions.get(token);
        if (Duration.between(device.lastActiveAt(), Instant.now()).compareTo(SESSION_TTL) > 0) {
            activeSessions.remove(token);
            return false;
        }

        // Update last seen heartbeat
        activeSessions.put(token, device.withLastActive(Instant.now()));
        return true;
    }

    public void revokeSession(String token) {
        if (token != null) {
            activeSessions.remove(token);
        }
    }

    public Collection<ConnectedDevice> getActiveDevices() {
        cleanExpiredSessions();
        return activeSessions.values();
    }

    private void cleanExpiredSessions() {
        Instant now = Instant.now();
        activeSessions.entrySet().removeIf(entry ->
                Duration.between(entry.getValue().lastActiveAt(), now).compareTo(SESSION_TTL) > 0
        );
    }
}