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

    @Value("${lan.auth.pin:0000}")
    private String serverPin;

    private final Map<String, ConnectedDevice> activeSessions = new ConcurrentHashMap<>();
    private final Map<String, MediaGrant> mediaGrants = new ConcurrentHashMap<>();
    private static final Duration SESSION_TTL = Duration.ofHours(24);
    private static final Duration MEDIA_GRANT_TTL = Duration.ofMinutes(5);

    private record MediaGrant(String sessionToken, String mediaPath, Instant expiresAt) {}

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
            mediaGrants.entrySet().removeIf(entry -> entry.getValue().sessionToken().equals(token));
        }
    }

    public String createMediaGrant(String sessionToken, String mediaPath) {
        if (mediaPath == null || mediaPath.isBlank() || !isValidSession(sessionToken)) {
            throw new IllegalArgumentException("A valid session and media path are required.");
        }

        Instant now = Instant.now();
        mediaGrants.entrySet().removeIf(entry -> now.isAfter(entry.getValue().expiresAt()));
        String grant = UUID.randomUUID().toString();
        mediaGrants.put(grant, new MediaGrant(sessionToken, mediaPath, now.plus(MEDIA_GRANT_TTL)));
        return grant;
    }

    public boolean isValidMediaGrant(String grant, String mediaPath) {
        if (grant == null || mediaPath == null) {
            return false;
        }

        MediaGrant mediaGrant = mediaGrants.get(grant);
        if (mediaGrant == null) {
            return false;
        }
        if (Instant.now().isAfter(mediaGrant.expiresAt()) || !isValidSession(mediaGrant.sessionToken())) {
            mediaGrants.remove(grant, mediaGrant);
            return false;
        }
        return mediaGrant.mediaPath().equals(mediaPath);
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