package com.lanstreamer.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

@Component
@Order(2)
public class SessionAuthFilter extends OncePerRequestFilter {
    private final AuthService authService;

    public SessionAuthFilter(AuthService authService) {
        this.authService = authService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain) throws ServletException, IOException {
        String path = request.getRequestURI();
        if (isPublicPath(path) || "OPTIONS".equalsIgnoreCase(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }
        String token = extractToken(request);
        if (token == null || !authService.isValidSession(token)) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\": \"Unauthorized. Valid PIN session required.\"}");
            return;
        }
        filterChain.doFilter(request, response);
    }

    private boolean isPublicPath(String path) {
        return path.startsWith("/api/auth/login") ||
                path.startsWith("/api/auth/status") ||
                path.startsWith("/api/diagnose/") ||
                path.startsWith("/diagnose.html") ||
                path.equals("/") ||
                path.startsWith("/index.html") ||
                path.startsWith("/assets/") ||
                path.startsWith("/static/") ||
                path.endsWith(".css") ||
                path.endsWith(".js") ||
                path.endsWith(".svg") ||
                path.endsWith(".png") ||
                path.endsWith(".ico");
    }

    private String extractToken(HttpServletRequest request) {
        String headerToken = request.getHeader("X-Auth-Token");
        if (headerToken != null && !headerToken.isBlank()) return headerToken;
        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie cookie : cookies) {
                if ("AUTH_TOKEN".equals(cookie.getName())) return cookie.getValue();
            }
        }
        String qToken = request.getParameter("token");
        if (qToken != null && !qToken.isBlank() && request.getRequestURI().startsWith("/api/media/stream"))
            return qToken;
        return null;
    }
}