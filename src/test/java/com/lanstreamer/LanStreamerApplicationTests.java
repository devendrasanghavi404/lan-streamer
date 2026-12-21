package com.lanstreamer;

import com.lanstreamer.auth.AuthService;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = "lan.auth.pin=test-pin")
class LanStreamerApplicationTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private AuthService authService;

    @Test
    void contextLoads() {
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
}
