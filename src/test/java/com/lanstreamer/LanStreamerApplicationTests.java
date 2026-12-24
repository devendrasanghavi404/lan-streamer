package com.lanstreamer;

import com.lanstreamer.auth.AuthService;
import com.lanstreamer.config.ServerStartupRunner;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "lan.auth.pin=test-pin",
        "lan.auth.max-sessions=5",
        "lan.power.keep-awake.enabled=false",
        "lan.metadata.enabled=false",
        "lan.metadata.tmdb.read-access-token=",
        "telegram.enabled=false"
})
class LanStreamerApplicationTests {

    @MockitoBean
    private ServerStartupRunner serverStartupRunner;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private AuthService authService;

    @BeforeEach
    void clearSessionsBefore() {
        clearSessions();
    }

    @AfterEach
    void clearSessionsAfter() {
        clearSessions();
    }

    private void clearSessions() {
        authService.getActiveDevices().forEach(device -> authService.revokeSession(device.token()));
    }

    @Test
    void contextLoads() {
    }

    @Test
    void launcherShutdownControlRequiresItsPrivateTokenInsteadOfAnAppSession() throws Exception {
        mockMvc.perform(post("/internal/launcher/shutdown"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().string(""));
    }

    @Test
    void requestSummariesReturnIdsButSkipHighVolumeMediaStreams() throws Exception {
        mockMvc.perform(get("/api/auth/status"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Request-ID"));

        mockMvc.perform(get("/api/media/stream")
                        .param("path", "sample.mp4")
                        .param("grant", "sample-grant"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist("X-Request-ID"));
    }

    @Test
    void loginAndLogoutKeepSessionTokenOutOfResponseBodies() throws Exception {
        MvcResult loginResult = mockMvc.perform(post("/api/auth/login")
                        .secure(true)
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.token").doesNotExist())
                .andReturn();

        String setCookie = loginResult.getResponse().getHeader("Set-Cookie");
        assertTrue(setCookie.contains("HttpOnly"));
        assertTrue(setCookie.contains("SameSite=Lax"));
        assertTrue(setCookie.contains("Secure"));

        Matcher tokenMatch = Pattern.compile("AUTH_TOKEN=([^;]+)").matcher(setCookie);
        assertTrue(tokenMatch.find());
        String token = tokenMatch.group(1);
        Cookie authCookie = new Cookie("AUTH_TOKEN", token);

        mockMvc.perform(get("/api/auth/status").secure(true).cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.authenticated").value(true))
                .andExpect(jsonPath("$.token").doesNotExist());

        MvcResult devicesResult = mockMvc.perform(get("/api/auth/devices").secure(true).cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn();
        assertFalse(devicesResult.getResponse().getContentAsString().contains(token));

        MvcResult logoutResult = mockMvc.perform(post("/api/auth/logout").secure(true).cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn();
        assertTrue(logoutResult.getResponse().getHeader("Set-Cookie").contains("Max-Age=0"));

        mockMvc.perform(get("/api/auth/status").secure(true).cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.authenticated").value(false));
        mockMvc.perform(get("/api/files/browse").secure(true).cookie(authCookie))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void queryPinAndLongLivedMediaSessionTokensAreRejected() throws Exception {
        mockMvc.perform(post("/api/auth/login?pin=test-pin")
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/auth/login"))
                .andExpect(status().isMethodNotAllowed());

        MvcResult loginResult = mockMvc.perform(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String setCookie = loginResult.getResponse().getHeader("Set-Cookie");
        Matcher tokenMatch = Pattern.compile("AUTH_TOKEN=([^;]+)").matcher(setCookie);
        assertTrue(tokenMatch.find());
        String sessionToken = tokenMatch.group(1);
        String mediaPath = "auth-grant-test-" + UUID.randomUUID() + ".mp4";

        mockMvc.perform(get("/api/media/stream")
                        .param("path", mediaPath)
                        .param("token", sessionToken))
                .andExpect(status().isUnauthorized());

        Cookie authCookie = new Cookie("AUTH_TOKEN", sessionToken);
        MvcResult grantResult = mockMvc.perform(post("/api/auth/media-grant")
                        .contentType("application/json")
                        .content("{\"path\":\"" + mediaPath + "\"}")
                        .cookie(authCookie))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn();
        Matcher grantMatch = Pattern.compile("\"grant\":\"([^\"]+)\"")
                .matcher(grantResult.getResponse().getContentAsString());
        assertTrue(grantMatch.find());
        String grant = grantMatch.group(1);

        assertTrue(authService.isValidMediaGrant(grant, mediaPath));
        assertFalse(authService.isValidMediaGrant(grant, "other.mp4"));
        mockMvc.perform(get("/api/media/stream")
                        .param("path", "other.mp4")
                        .param("grant", grant))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/media/stream")
                        .param("path", mediaPath)
                        .param("grant", grant))
                .andExpect(result -> assertFalse(result.getResponse().getStatus() == 401));
    }

    @Test
    void sessionLimitRejectsNewLoginAndAllowsRevocation() throws Exception {
        Cookie[] sessionCookies = new Cookie[5];
        for (int i = 0; i < sessionCookies.length; i++) {
            MvcResult result = mockMvc.perform(post("/api/auth/login")
                            .contentType("application/json")
                            .content("{\"pin\":\"test-pin\"}"))
                    .andExpect(status().isOk())
                    .andReturn();
            Matcher tokenMatch = Pattern.compile("AUTH_TOKEN=([^;]+)")
                    .matcher(result.getResponse().getHeader("Set-Cookie"));
            assertTrue(tokenMatch.find());
            sessionCookies[i] = new Cookie("AUTH_TOKEN", tokenMatch.group(1));
        }

        mockMvc.perform(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("Maximum active sessions reached. Sign out a device and try again."));

        String revokedToken = sessionCookies[1].getValue();
        String sessionId = authService.getSessionId(revokedToken);
        mockMvc.perform(post("/api/auth/devices/{sessionId}/revoke", sessionId)
                        .cookie(sessionCookies[0]))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/files/browse").cookie(sessionCookies[1]))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isOk());

        MvcResult devices = mockMvc.perform(get("/api/auth/devices").cookie(sessionCookies[0]))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxSessions").value(5))
                .andExpect(jsonPath("$.devices.length()").value(5))
                .andReturn();
        assertFalse(devices.getResponse().getContentAsString().contains(revokedToken));
        assertFalse(devices.getResponse().getContentAsString().contains("\"token\""));

        String currentSessionId = authService.getSessionId(sessionCookies[0].getValue());
        mockMvc.perform(post("/api/auth/devices/{sessionId}/revoke", currentSessionId)
                        .cookie(sessionCookies[0]))
                .andExpect(status().isBadRequest());
    }

    @Test
    void metadataLookupRequiresAuthenticationAndIsDisabledByDefault() throws Exception {
        mockMvc.perform(post("/api/metadata/lookup")
                        .contentType("application/json")
                        .content("{\"title\":\"Arrival\"}"))
                .andExpect(status().isUnauthorized());

        MvcResult loginResult = mockMvc.perform(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"pin\":\"test-pin\"}"))
                .andExpect(status().isOk())
                .andReturn();
        Matcher tokenMatch = Pattern.compile("AUTH_TOKEN=([^;]+)")
                .matcher(loginResult.getResponse().getHeader("Set-Cookie"));
        assertTrue(tokenMatch.find());
        Cookie authCookie = new Cookie("AUTH_TOKEN", tokenMatch.group(1));

        mockMvc.perform(post("/api/metadata/lookup")
                        .contentType("application/json")
                        .content("{\"title\":\"C:\\\\Videos\\\\Arrival.mkv\"}")
                        .cookie(authCookie))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Only a title is accepted; file paths are not allowed."));

        mockMvc.perform(post("/api/metadata/lookup")
                        .contentType("application/json")
                        .content("{\"title\":\"Arrival\",\"year\":2018}")
                        .cookie(authCookie))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.error").value("TMDB lookups are disabled in server configuration."));

        mockMvc.perform(post("/api/metadata/lookup")
                        .contentType("application/json")
                        .content("{\"title\":\"Arrival\",\"year\":1700}")
                        .cookie(authCookie))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Year must be between 1800 and 2100."));
    }
}
