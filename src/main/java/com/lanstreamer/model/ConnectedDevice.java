package com.lanstreamer.model;

import java.time.Instant;

public record ConnectedDevice(
        String sessionId,
        String token,
        String ipAddress,
        String userAgent,
        Instant connectedAt,
        Instant lastActiveAt
) {
    public ConnectedDevice withLastActive(Instant newActiveTime) {
        return new ConnectedDevice(this.sessionId, this.token, this.ipAddress, this.userAgent, this.connectedAt, newActiveTime);
    }
}