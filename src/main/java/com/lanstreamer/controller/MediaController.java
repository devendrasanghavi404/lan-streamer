package com.lanstreamer.controller;

import com.lanstreamer.model.FileItem;
import com.lanstreamer.service.StorageService;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import java.util.Map;

@RestController
@RequestMapping("/api")
public class MediaController {
    private final StorageService storageService;
    private static final long CHUNK = 4L * 1024 * 1024;

    public MediaController(StorageService storageService) {
        this.storageService = storageService;
    }

    @GetMapping("/files/browse")
    public ResponseEntity<List<FileItem>> browseDirectory(@RequestParam(value = "path", required = false) String relativePath) {
        try {
            return ResponseEntity.ok(storageService.listDirectory(relativePath));
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).build();
        }
    }

    @GetMapping("/files/folder-sizes")
    public ResponseEntity<Map<String, Long>> folderSizes(@RequestParam(value = "path", required = false) String relativePath,
                                                         @RequestParam(value = "depth", defaultValue = "1") int depth) {
        try {
            return ResponseEntity.ok(storageService.folderSizes(relativePath, depth));
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).build();
        }
    }

    @GetMapping("/media/stream")
    public void streamMedia(@RequestParam("path") String relativePath,
                            @RequestParam(value = "audioTrack", required = false) Integer audioTrack,
                            @RequestParam(value = "start", required = false) Double startSeconds,
                            @RequestHeader HttpHeaders headers,
                            HttpServletResponse resp) throws IOException {
        try {
            Path p = storageService.resolvePath(relativePath);
            if (Files.isDirectory(p) || !Files.exists(p)) {
                resp.sendError(HttpServletResponse.SC_NOT_FOUND);
                return;
            }
            if (startSeconds != null && (!Double.isFinite(startSeconds) || startSeconds < 0)) {
                resp.sendError(HttpServletResponse.SC_BAD_REQUEST);
                return;
            }
            if (audioTrack != null) {
                if (audioTrack < 0) {
                    resp.sendError(HttpServletResponse.SC_BAD_REQUEST);
                    return;
                }
                streamWithAudioTrack(p, audioTrack, startSeconds == null ? 0 : startSeconds, resp);
                return;
            }
            if (startSeconds != null && startSeconds > 0) {
                resp.sendError(HttpServletResponse.SC_BAD_REQUEST);
                return;
            }
            long len = Files.size(p);
            String mt = MediaTypeFactory.getMediaType(p.getFileName().toString())
                    .orElse(MediaType.APPLICATION_OCTET_STREAM).toString();
            resp.setHeader(HttpHeaders.ACCEPT_RANGES, "bytes");
            resp.setContentType(mt);
            List<HttpRange> ranges = headers.getRange();
            long start = 0, end = len - 1;
            if (!ranges.isEmpty()) {
                HttpRange r = ranges.getFirst();
                start = r.getRangeStart(len);
                end = Math.min(r.getRangeEnd(len), start + CHUNK - 1);
                resp.setStatus(HttpServletResponse.SC_PARTIAL_CONTENT);
                resp.setHeader(HttpHeaders.CONTENT_RANGE, "bytes " + start + "-" + end + "/" + len);
            } else {
                resp.setStatus(HttpServletResponse.SC_OK);
            }
            long size = end - start + 1;
            resp.setContentLengthLong(size);
            try (SeekableByteChannel ch = Files.newByteChannel(p)) {
                ch.position(start);
                OutputStream os = resp.getOutputStream();
                ByteBuffer buf = ByteBuffer.allocate(65536);
                long rem = size;
                while (rem > 0) {
                    buf.clear();
                    if (rem < buf.capacity()) buf.limit((int) rem);
                    int n = ch.read(buf);
                    if (n == -1) break;
                    os.write(buf.array(), 0, n);
                    rem -= n;
                }
                os.flush();
            } catch (IOException ignored) {
            }
        } catch (SecurityException e) {
            resp.sendError(HttpServletResponse.SC_FORBIDDEN);
        }
    }

    private void streamWithAudioTrack(Path file, int audioTrack, double startSeconds, HttpServletResponse resp) throws IOException {
        resp.setStatus(HttpServletResponse.SC_OK);
        resp.setContentType("video/mp4");
        resp.setHeader(HttpHeaders.CACHE_CONTROL, "no-cache");

        List<String> command = new ArrayList<>(List.of("ffmpeg", "-nostdin", "-v", "error"));
        if (startSeconds > 0) {
            command.add("-ss");
            command.add(Double.toString(startSeconds));
        }
        command.addAll(List.of(
                "-i", file.toString(),
                "-map", "0:v:0",
                "-map", "0:a:" + audioTrack,
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "192k",
                "-f", "mp4", "-movflags", "frag_keyframe+empty_moov",
                "-"
        ));
        Process process = new ProcessBuilder(command)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();

        try (var in = process.getInputStream()) {
            OutputStream out = resp.getOutputStream();
            in.transferTo(out);
            out.flush();
        } catch (IOException ignored) {
        } finally {
            if (process.isAlive()) {
                process.destroyForcibly();
            }
        }
    }

    @PostMapping("/files/upload")
    public ResponseEntity<Map<String, String>> uploadFile(@RequestParam("file") MultipartFile file) {
        try {
            storageService.storeFile(file);
            return ResponseEntity.ok(Map.of("message", "File uploaded successfully: " + file.getOriginalFilename()));
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("error", "Upload failed: " + e.getMessage()));
        }
    }
}