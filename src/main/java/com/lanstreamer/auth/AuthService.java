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

    @Value("${lan.auth.max-sessions:5}")
    private int maxSessions;

    private final Map<String, ConnectedDevice> activeSessions = new ConcurrentHashMap<>();
    private final Map<String, MediaGrant> mediaGrants = new ConcurrentHashMap<>();
    private static final Duration SESSION_TTL = Duration.ofHours(24);
    private static final Duration MEDIA_GRANT_TTL = Duration.ofMinutes(5);

    private record MediaGrant(String sessionToken, String mediaPath, Instant expiresAt) {}

    public boolean verifyPin(String pin) {
        return this.serverPin.equals(pin != null ? pin.trim() : null);
    }

    public synchronized String createSession(String ipAddress, String userAgent) {
        cleanExpiredSessions();
        if (maxSessions < 1) {
            throw new IllegalStateException("lan.auth.max-sessions must be greater than zero.");
        }
        if (activeSessions.size() >= maxSessions) {
            throw new SessionLimitExceededException();
        }

        String token = UUID.randomUUID().toString();
        ConnectedDevice device = new ConnectedDevice(
                UUID.randomUUID().toString(),
                token,
                ipAddress,
                normalizeUserAgent(userAgent),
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

    public boolean revokeSessionById(String sessionId) {
        if (sessionId == null) {
            return false;
        }
        return activeSessions.values().stream()
                .filter(device -> device.sessionId().equals(sessionId))
                .findFirst()
                .map(device -> {
                    revokeSession(device.token());
                    return true;
                })
                .orElse(false);
    }

    public String getSessionId(String token) {
        ConnectedDevice device = token == null ? null : activeSessions.get(token);
        return device == null ? null : device.sessionId();
    }

    public int getMaxSessions() {
        return maxSessions;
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

    private String normalizeUserAgent(String userAgent) {
        if (userAgent == null || userAgent.isBlank()) {
            return "Unknown Client";
        }
        String normalized = userAgent.replaceAll("[\\r\\n\\t]", " ").trim();
        return normalized.length() > 200 ? normalized.substring(0, 200) : normalized;
    }

    public static class SessionLimitExceededException extends RuntimeException {
        public SessionLimitExceededException() {
            super("Maximum active sessions reached. Sign out a device and try again.");
        }
    }
}