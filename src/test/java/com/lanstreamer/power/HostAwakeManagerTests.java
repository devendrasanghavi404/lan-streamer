package com.lanstreamer.power;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HostAwakeManagerTests {
    private static final long IDLE_TIMEOUT_NANOS = 300_000_000_000L;

    @Test
    void activeMediaStreamKeepsHostAwakeRegardlessOfRecentRequests() {
        assertTrue(HostAwakeManager.shouldKeepAwake(
                1,
                null,
                1_000_000_000L,
                IDLE_TIMEOUT_NANOS
        ));
    }

    @Test
    void recentAuthenticatedActivityKeepsHostAwake() {
        assertTrue(HostAwakeManager.shouldKeepAwake(
                0,
                100_000_000_000L,
                200_000_000_000L,
                IDLE_TIMEOUT_NANOS
        ));
    }

    @Test
    void hostCanSleepAfterAuthenticatedActivityTimesOut() {
        assertFalse(HostAwakeManager.shouldKeepAwake(
                0,
                100_000_000_000L,
                500_000_000_000L,
                IDLE_TIMEOUT_NANOS
        ));
    }
}
