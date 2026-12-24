package com.lanstreamer.controller;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

class LauncherShutdownControllerTest {

    @Test
    void shutdownRequiresLoopbackAndLauncherToken() {
        ConfigurableApplicationContext applicationContext = mock(ConfigurableApplicationContext.class);
        LauncherShutdownController controller =
                new LauncherShutdownController(applicationContext, "launcher-secret");

        MockHttpServletRequest remoteRequest = requestFrom("192.168.1.20", "launcher-secret");
        ResponseEntity<Void> remoteResponse = controller.shutdown(remoteRequest);
        assertEquals(HttpStatus.FORBIDDEN, remoteResponse.getStatusCode());

        MockHttpServletRequest invalidTokenRequest = requestFrom("127.0.0.1", "wrong-secret");
        ResponseEntity<Void> invalidTokenResponse = controller.shutdown(invalidTokenRequest);
        assertEquals(HttpStatus.UNAUTHORIZED, invalidTokenResponse.getStatusCode());

        verifyNoInteractions(applicationContext);
    }

    @Test
    void validLauncherShutdownIsAcceptedAndClosesContextOnce() {
        ConfigurableApplicationContext applicationContext = mock(ConfigurableApplicationContext.class);
        LauncherShutdownController controller =
                new LauncherShutdownController(applicationContext, "launcher-secret");
        HttpServletRequest request = requestFrom("::1", "launcher-secret");

        assertEquals(HttpStatus.ACCEPTED, controller.shutdown(request).getStatusCode());
        assertEquals(HttpStatus.ACCEPTED, controller.shutdown(request).getStatusCode());
        verify(applicationContext, timeout(2000).times(1)).close();
    }

    @Test
    void shutdownIsUnavailableWithoutLauncherToken() {
        ConfigurableApplicationContext applicationContext = mock(ConfigurableApplicationContext.class);
        LauncherShutdownController controller = new LauncherShutdownController(applicationContext, "");

        assertEquals(
                HttpStatus.UNAUTHORIZED,
                controller.shutdown(requestFrom("127.0.0.1", "launcher-secret")).getStatusCode()
        );
        verifyNoInteractions(applicationContext);
    }

    private MockHttpServletRequest requestFrom(String remoteAddress, String token) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(remoteAddress);
        request.addHeader("X-Lan-Streamer-Shutdown", token);
        return request;
    }
}
