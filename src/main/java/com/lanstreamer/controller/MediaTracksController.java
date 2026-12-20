package com.lanstreamer.controller;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@Slf4j
@RestController
@RequestMapping("/api/media")
public class MediaTracksController {

    private static final long FFPROBE_TIMEOUT_SECONDS = 15;

    private final Path storageRoot;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public MediaTracksController(@Value("${lan.storage.path:${user.home}/Videos}") String storagePath) throws IOException {
        Path root = Path.of(storagePath).toAbsolutePath().normalize();
        this.storageRoot = Files.exists(root) ? root.toRealPath() : root;
    }

    @GetMapping("/tracks")
    public ResponseEntity<?> listTracks(@RequestParam("path") String relativePath) {
        Path file = resolveSafePath(relativePath);
        if (file == null || !Files.isRegularFile(file)) {
            return error(HttpStatus.NOT_FOUND, "File not found");
        }

        try {
            String json = runFfprobe(file, "-show_streams");
            if (json == null) {
                return error(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to probe media tracks");
            }

            List<Map<String, Object>> audioTracks = new ArrayList<>();
            List<Map<String, Object>> subtitleTracks = new ArrayList<>();

            JsonNode streams = objectMapper.readTree(json).path("streams");
            if (streams.isArray()) {
                for (JsonNode stream : streams) {
                    String codecType = stream.path("codec_type").asString("");
                    if ("audio".equals(codecType)) {
                        audioTracks.add(buildTrack(stream, audioTracks.size(), false));
                    } else if ("subtitle".equals(codecType)) {
                        subtitleTracks.add(buildTrack(stream, subtitleTracks.size(), true));
                    }
                }
            }

            return ResponseEntity.ok(Map.of("audio", audioTracks, "subtitles", subtitleTracks));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error(HttpStatus.INTERNAL_SERVER_ERROR, "Probe interrupted");
        } catch (Exception e) {
            log.error("Failed to probe media tracks for {}", file, e);
            return error(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to probe media tracks");
        }
    }

    @GetMapping("/subtitle")
    public ResponseEntity<?> subtitle(
            @RequestParam("path") String relativePath,
            @RequestParam(value = "track", defaultValue = "0") int track) {
        if (track < 0) {
            return error(HttpStatus.BAD_REQUEST, "Track index must be non-negative");
        }

        Path file = resolveSafePath(relativePath);
        if (file == null || !Files.isRegularFile(file)) {
            return ResponseEntity.notFound().build();
        }

        try {
            String json = runFfprobe(file, "-select_streams", "s", "-show_entries", "stream=codec_name");
            if (json == null) {
                return error(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to probe subtitle tracks");
            }

            JsonNode streams = objectMapper.readTree(json).path("streams");
            int subtitleIndex = 0;
            String selectedCodec = null;
            if (streams.isArray()) {
                for (JsonNode stream : streams) {
                    if (subtitleIndex++ == track) {
                        selectedCodec = stream.path("codec_name").asString("unknown");
                        break;
                    }
                }
            }
            if (selectedCodec == null) {
                return error(HttpStatus.NOT_FOUND, "Subtitle track not found");
            }
            if (isBitmapSubtitle(selectedCodec)) {
                return error(HttpStatus.UNPROCESSABLE_ENTITY, "Bitmap subtitle tracks cannot be converted to WebVTT");
            }

            Process process = startSubtitleProcess(file, track);
            StreamingResponseBody body = streamSubtitle(process, file, track);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.parseMediaType("text/vtt; charset=utf-8"));
            headers.setCacheControl("no-cache");
            return new ResponseEntity<>(body, headers, HttpStatus.OK);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error(HttpStatus.INTERNAL_SERVER_ERROR, "Subtitle extraction interrupted");
        } catch (IOException e) {
            log.error("Failed to start subtitle extraction for {} track {}", file, track, e);
            return error(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to extract subtitle track");
        } catch (Exception e) {
            log.error("Failed to probe subtitle track {} for {}", track, file, e);
            return error(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to probe subtitle tracks");
        }
    }

    private Process startSubtitleProcess(Path file, int track) throws IOException {
        List<String> cmd = List.of(
                "ffmpeg", "-nostdin", "-v", "error",
                "-i", file.toString(),
                "-map", "0:s:" + track,
                "-f", "webvtt",
                "-"
        );
        return new ProcessBuilder(cmd)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();
    }

    private StreamingResponseBody streamSubtitle(Process process, Path file, int track) {
        return out -> {
            try (InputStream in = process.getInputStream()) {
                in.transferTo(out);
                out.flush();
                int exitCode = process.waitFor();
                if (exitCode != 0) {
                    log.warn("ffmpeg exited with code {} for subtitle track {} in {}", exitCode, track, file);
                    throw new IOException("ffmpeg failed to extract subtitle track");
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("Subtitle extraction interrupted", e);
            } finally {
                if (process.isAlive()) {
                    process.destroyForcibly();
                    try {
                        process.waitFor();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        };
    }

    /**
     * Runs ffprobe and returns its JSON output, or null if it failed or timed out.
     */
    private String runFfprobe(Path file, String... options) throws IOException, InterruptedException {
        List<String> cmd = new ArrayList<>(List.of("ffprobe", "-v", "quiet", "-print_format", "json"));
        cmd.addAll(Arrays.asList(options));
        cmd.add(file.toString());

        Process process = new ProcessBuilder(cmd)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();

        // Read stdout concurrently so the timeout below is actually enforceable.
        CompletableFuture<String> output = CompletableFuture.supplyAsync(() -> {
            try {
                return new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        });

        if (!process.waitFor(FFPROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            process.waitFor();
            log.warn("ffprobe timed out for {}", file);
            return null;
        }
        if (process.exitValue() != 0) {
            log.warn("ffprobe exited with code {} for {}", process.exitValue(), file);
            return null;
        }
        return output.join();
    }

    private Map<String, Object> buildTrack(JsonNode stream, int index, boolean isSubtitle) {
        String codecName = stream.path("codec_name").asString("unknown");
        JsonNode tags = stream.path("tags");
        String lang = tags.path("language").asString("und");
        String title = tags.path("title").asString("");
        String label = title.isBlank()
                ? lang.toUpperCase(Locale.ROOT) + " (" + codecName + ")"
                : title;

        Map<String, Object> track = new LinkedHashMap<>();
        track.put("index", index);
        track.put("streamIndex", stream.path("index").asInt());
        track.put("codec", codecName);
        track.put("language", lang);
        track.put("title", label);
        track.put("default", stream.path("disposition").path("default").asInt(0) == 1);

        if (isSubtitle) {
            boolean bitmap = isBitmapSubtitle(codecName);
            track.put("bitmap", bitmap);
            track.put("extractable", !bitmap);
        } else {
            track.put("channels", stream.path("channels").asInt(0));
        }
        return track;
    }

    private boolean isBitmapSubtitle(String codec) {
        String c = codec.toLowerCase(Locale.ROOT);
        return c.contains("pgs") || c.contains("dvd_subtitle") || c.contains("vobsub") || c.contains("xsub");
    }

    /**
     * Resolves a client-supplied path inside the storage root.
     * Returns null if the path escapes the root (via ".." or symlinks).
     */
    private Path resolveSafePath(String relativePath) {
        String cleaned = relativePath.replace('\\', '/').replaceFirst("^/+", "");
        if (cleaned.equals("Root")) {
            cleaned = "";
        } else if (cleaned.startsWith("Root/")) {
            cleaned = cleaned.substring(5);
        }

        Path resolved = storageRoot.resolve(cleaned).normalize();
        if (!resolved.startsWith(storageRoot)) {
            return null;
        }

        try {
            // Resolve symlinks so a link inside the root can't point outside it.
            Path real = resolved.toRealPath();
            return real.startsWith(storageRoot) ? real : null;
        } catch (IOException e) {
            return null; // doesn't exist or unreadable
        }
    }

    private ResponseEntity<Map<String, String>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }
}