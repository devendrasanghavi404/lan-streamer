package com.lanstreamer.controller;

import com.lanstreamer.auth.AuthService;
import com.lanstreamer.logging.AuthAuditLogger;
import com.lanstreamer.power.HostAwakeManager;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;
    private final AuthAuditLogger authAuditLogger;
    private final HostAwakeManager hostAwakeManager;

    public AuthController(
            AuthService authService,
            AuthAuditLogger authAuditLogger,
            HostAwakeManager hostAwakeManager
    ) {
        this.authService = authService;
        this.authAuditLogger = authAuditLogger;
        this.hostAwakeManager = hostAwakeManager;
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, Object> payload,
                                                   HttpServletRequest request,
                                                   HttpServletResponse response) {
        if (request.getParameterMap().containsKey("pin")) {
            authAuditLogger.record(request, "LOGIN", "REJECTED_PIN_IN_QUERY");
            return ResponseEntity.badRequest()
                    .headers(noStoreHeaders())
                    .body(Map.of("error", "PIN must be submitted in the request body."));
        }

        String pin = payload != null && payload.get("pin") != null ? String.valueOf(payload.get("pin")) : null;
        if (!authService.verifyPin(pin)) {
            authAuditLogger.record(request, "LOGIN", "FAILED_INVALID_PIN");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .headers(noStoreHeaders())
                    .body(Map.of("error", "Invalid PIN"));
        }

        String clientIp = request.getRemoteAddr();
        String userAgent = request.getHeader("User-Agent");
        String token;
        try {
            token = authService.createSession(clientIp, userAgent);
        } catch (AuthService.SessionLimitExceededException e) {
            authAuditLogger.record(request, "LOGIN", "REJECTED_SESSION_LIMIT");
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .headers(noStoreHeaders())
                    .body(Map.of("error", e.getMessage()));
        }

        response.addHeader(HttpHeaders.SET_COOKIE, authCookie(token, request, Duration.ofHours(24)).toString());
        hostAwakeManager.recordAuthenticatedActivity();
        authAuditLogger.record(request, "LOGIN", "SUCCESS");

        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("message", "Authenticated successfully"));
    }

    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> checkStatus(HttpServletRequest request) {
        boolean authenticated = authService.isValidSession(extractToken(request));
        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("authenticated", authenticated));
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, String>> logout(HttpServletRequest request,
                                                    HttpServletResponse response) {
        String token = extractToken(request);
        boolean activeSession = authService.isValidSession(token);
        if (activeSession) {
            hostAwakeManager.recordAuthenticatedActivity();
        }
        authService.revokeSession(token);
        authAuditLogger.record(request, "LOGOUT", activeSession ? "SUCCESS" : "NO_ACTIVE_SESSION");
        response.addHeader(HttpHeaders.SET_COOKIE, authCookie("", request, Duration.ZERO).toString());

        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("message", "Logged out"));
    }

    @PostMapping("/media-grant")
    public ResponseEntity<Map<String, String>> createMediaGrant(@RequestBody Map<String, String> payload,
                                                                 HttpServletRequest request) {
        String mediaPath = payload == null ? null : payload.get("path");
        String sessionToken = extractToken(request);
        if (mediaPath == null || mediaPath.isBlank() || !authService.isValidSession(sessionToken)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .headers(noStoreHeaders())
                    .body(Map.of("error", "A valid session and media path are required."));
        }

        String grant = authService.createMediaGrant(sessionToken, mediaPath);
        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("grant", grant));
    }

    @GetMapping("/devices")
    public ResponseEntity<?> getConnectedDevices(HttpServletRequest request) {
        String currentToken = extractToken(request);
        String currentSessionId = authService.getSessionId(currentToken);
        var devices = authService.getActiveDevices().stream()
                .map(device -> Map.of(
                        "id", device.sessionId(),
                        "ipAddress", device.ipAddress(),
                        "userAgent", device.userAgent(),
                        "connectedAt", device.connectedAt(),
                        "lastActiveAt", device.lastActiveAt(),
                        "current", device.sessionId().equals(currentSessionId)))
                .toList();
        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("devices", devices, "maxSessions", authService.getMaxSessions()));
    }

    @PostMapping("/devices/{sessionId}/revoke")
    public ResponseEntity<Map<String, String>> revokeDevice(@PathVariable String sessionId,
                                                             HttpServletRequest request) {
        String currentSessionId = authService.getSessionId(extractToken(request));
        if (sessionId.equals(currentSessionId)) {
            authAuditLogger.record(request, "DEVICE_REVOKE", "REJECTED_CURRENT_SESSION");
            return ResponseEntity.badRequest()
                    .headers(noStoreHeaders())
                    .body(Map.of("error", "Use logout to end the current session."));
        }
        if (!authService.revokeSessionById(sessionId)) {
            authAuditLogger.record(request, "DEVICE_REVOKE", "NOT_FOUND");
            return ResponseEntity.notFound()
                    .headers(noStoreHeaders())
                    .build();
        }
        authAuditLogger.record(request, "DEVICE_REVOKE", "SUCCESS");
        return ResponseEntity.ok()
                .headers(noStoreHeaders())
                .body(Map.of("message", "Session revoked"));
    }

    private ResponseCookie authCookie(String value, HttpServletRequest request, Duration maxAge) {
        return ResponseCookie.from("AUTH_TOKEN", value)
                .httpOnly(true)
                .secure(request.isSecure())
                .sameSite("Lax")
                .path("/")
                .maxAge(maxAge)
                .build();
    }

    private HttpHeaders noStoreHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.setCacheControl(CacheControl.noStore());
        return headers;
    }

    private String extractToken(HttpServletRequest request) {
        String headerToken = request.getHeader("X-Auth-Token");
        if (headerToken != null && !headerToken.isBlank()) {
            return headerToken;
        }

        if (request.getCookies() != null) {
            for (Cookie cookie : request.getCookies()) {
                if ("AUTH_TOKEN".equals(cookie.getName())) {
                    return cookie.getValue();
                }
            }
        }
        return null;
    }
}