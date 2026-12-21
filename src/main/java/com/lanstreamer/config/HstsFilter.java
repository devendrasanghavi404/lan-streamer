package com.lanstreamer.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

@Component
public class HstsFilter extends OncePerRequestFilter {

    @Value("${lan.tls.hsts.enabled:false}")
    private boolean hstsEnabled;

    @Value("${lan.tls.hsts.max-age:31536000}")
    private long maxAge;

    @Value("${lan.tls.hsts.include-subdomains:false}")
    private boolean includeSubdomains;

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        if (hstsEnabled && request.isSecure()) {
            String value = "max-age=" + maxAge;
            if (includeSubdomains) {
                value += "; includeSubDomains";
            }
            response.setHeader("Strict-Transport-Security", value);
        }
        filterChain.doFilter(request, response);
    }
}
