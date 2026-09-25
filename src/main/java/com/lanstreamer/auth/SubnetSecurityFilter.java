package com.lanstreamer.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.InetAddress;

@Component
@Order(1)
public class SubnetSecurityFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(SubnetSecurityFilter.class);

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {

        String remoteAddr = request.getRemoteAddr();

        if (!isAllowedPrivateAddress(remoteAddr)) {
            log.warn("Blocked untrusted request origin: {}", remoteAddr);
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\": \"Access denied. Requests permitted only within the local private subnet.\"}");
            return;
        }

        filterChain.doFilter(request, response);
    }

    /**
     * Checks if the IP is loopback or an RFC-1918 / RFC-4193 private subnet address.
     */
    private boolean isAllowedPrivateAddress(String ip) {
        try {
            InetAddress address = InetAddress.getByName(ip);
            return address.isLoopbackAddress() || address.isSiteLocalAddress();
        } catch (Exception e) {
            return false;
        }
    }
}