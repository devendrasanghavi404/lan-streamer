package com.lanstreamer.controller;

import com.lanstreamer.auth.AuthService;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, Object> payload,
                                                   HttpServletRequest request,
                                                   HttpServletResponse response) {
        String pin = payload != null && payload.get("pin") != null ? String.valueOf(payload.get("pin")) : null;
        if (!authService.verifyPin(pin)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Invalid PIN"));
        }

        String clientIp = request.getRemoteAddr();
        String userAgent = request.getHeader("User-Agent");
        String token = authService.createSession(clientIp, userAgent);

        Cookie authCookie = new Cookie("AUTH_TOKEN", token);
        authCookie.setHttpOnly(true);
        authCookie.setPath("/");
        authCookie.setMaxAge(24 * 60 * 60);
        response.addCookie(authCookie);

        return ResponseEntity.ok(Map.of("token", token, "message", "Authenticated successfully"));
    }

    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> checkStatus(HttpServletRequest request){
        String token=extractToken(request);
        boolean auth=authService.isValidSession(token);
        return ResponseEntity.ok(auth?Map.of("authenticated",true,"token",token):Map.of("authenticated",false));
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, String>> logout(HttpServletRequest request,
                                                    HttpServletResponse response) {
        String token = extractToken(request);
        authService.revokeSession(token);

        Cookie clearCookie = new Cookie("AUTH_TOKEN", "");
        clearCookie.setHttpOnly(true);
        clearCookie.setPath("/");
        clearCookie.setMaxAge(0);
        response.addCookie(clearCookie);

        return ResponseEntity.ok(Map.of("message", "Logged out"));
    }

    @GetMapping("/devices")
    public ResponseEntity<?> getConnectedDevices() {
        return ResponseEntity.ok(authService.getActiveDevices());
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