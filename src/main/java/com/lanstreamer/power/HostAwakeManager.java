package com.lanstreamer.power;

import com.sun.jna.platform.win32.Kernel32;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@Slf4j
@Component
public class HostAwakeManager {
    private static final int ES_SYSTEM_REQUIRED = 0x00000001;
    private static final int ES_CONTINUOUS = 0x80000000;

    private final boolean enabled;
    private final boolean windowsHost;
    private final long idleTimeoutNanos;
    private final AtomicReference<Long> lastActivityNanos = new AtomicReference<>();
    private final AtomicInteger activeMediaStreams = new AtomicInteger();
    private final AtomicBoolean failureLogged = new AtomicBoolean();
    private final AtomicBoolean closing = new AtomicBoolean();
    private final AtomicBoolean updateQueued = new AtomicBoolean();
    private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(task -> {
        var thread = new Thread(task, "lan-streamer-host-awake");
        thread.setDaemon(true);
        return thread;
    });

    public HostAwakeManager(
            @Value("${lan.power.keep-awake.enabled:true}") boolean enabled,
            @Value("${lan.power.keep-awake.idle-seconds:300}") long idleSeconds
    ) {
        if (idleSeconds < 1) {
            throw new IllegalArgumentException("lan.power.keep-awake.idle-seconds must be positive.");
        }
        this.enabled = enabled;
        this.windowsHost = System.getProperty("os.name", "").toLowerCase().contains("windows");
        this.idleTimeoutNanos = TimeUnit.SECONDS.toNanos(idleSeconds);

        if (enabled && windowsHost) {
            executor.scheduleAtFixedRate(this::updateExecutionState, 0, 10, TimeUnit.SECONDS);
            log.info("Windows host sleep prevention enabled after authenticated app activity.");
        }
    }

    public void recordAuthenticatedActivity() {
        if (!isActive()) {
            return;
        }
        lastActivityNanos.set(System.nanoTime());
        scheduleExecutionStateUpdate();
    }

    public void beginMediaStream() {
        if (!isActive()) {
            return;
        }
        activeMediaStreams.incrementAndGet();
        recordAuthenticatedActivity();
    }

    public void endMediaStream() {
        if (!isActive()) {
            return;
        }
        activeMediaStreams.updateAndGet(count -> Math.max(0, count - 1));
        scheduleExecutionStateUpdate();
    }

    static boolean shouldKeepAwake(
            int activeStreams,
            Long lastActivityNanos,
            long nowNanos,
            long idleTimeoutNanos
    ) {
        if (activeStreams > 0) {
            return true;
        }
        return lastActivityNanos != null
                && nowNanos - lastActivityNanos < idleTimeoutNanos;
    }

    private boolean isActive() {
        return enabled && windowsHost && !closing.get();
    }

    private void scheduleExecutionStateUpdate() {
        if (!isActive() || !updateQueued.compareAndSet(false, true)) {
            return;
        }

        try {
            executor.execute(() -> {
                try {
                    updateExecutionState();
                } finally {
                    updateQueued.set(false);
                }
            });
        } catch (RejectedExecutionException exception) {
            updateQueued.set(false);
            if (!closing.get()) {
                throw exception;
            }
        }
    }

    private void updateExecutionState() {
        if (!isActive()) {
            return;
        }

        boolean keepAwake = shouldKeepAwake(
                activeMediaStreams.get(),
                lastActivityNanos.get(),
                System.nanoTime(),
                idleTimeoutNanos
        );
        int executionState = ES_CONTINUOUS | (keepAwake ? ES_SYSTEM_REQUIRED : 0);
        try {
            if (Kernel32.INSTANCE.SetThreadExecutionState(executionState) == 0
                    && failureLogged.compareAndSet(false, true)) {
                log.warn("Windows did not accept the LAN Streamer sleep-prevention request.");
            }
        } catch (LinkageError | RuntimeException exception) {
            if (failureLogged.compareAndSet(false, true)) {
                log.error("Unable to update Windows sleep-prevention state.", exception);
            }
        }
    }

    @PreDestroy
    void releaseExecutionState() {
        if (!closing.compareAndSet(false, true)) {
            return;
        }
        if (!enabled || !windowsHost) {
            executor.shutdown();
            return;
        }

        executor.execute(() -> {
            try {
                Kernel32.INSTANCE.SetThreadExecutionState(ES_CONTINUOUS);
            } catch (LinkageError | RuntimeException exception) {
                log.warn("Unable to release Windows sleep-prevention state cleanly.", exception);
            }
        });
        executor.shutdown();
        try {
            executor.awaitTermination(2, TimeUnit.SECONDS);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }
}
