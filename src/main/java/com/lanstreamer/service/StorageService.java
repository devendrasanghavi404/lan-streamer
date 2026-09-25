package com.lanstreamer.service;

import com.lanstreamer.model.FileItem;
import lombok.Getter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.*;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

@Service
@Getter
@SuppressWarnings("unused")
public class StorageService {

    private final Path rootLocation;

    public StorageService(@Value("${lan.storage.path:}") String storagePath) {
        // Default to the user's Videos folder if no path is configured
        if (storagePath == null || storagePath.isBlank()) {
            storagePath = System.getProperty("user.home") + "/Videos";
        }
        this.rootLocation = Paths.get(storagePath).toAbsolutePath().normalize();

        try {
            Files.createDirectories(this.rootLocation);
        } catch (IOException e) {
            throw new RuntimeException("Could not initialize storage directory at " + this.rootLocation, e);
        }
    }

    /**
     * Resolves a relative path and strictly prevents directory traversal attacks.
     */
    public Path resolvePath(String relativePath) {
        if (relativePath == null || relativePath.isBlank()) {
            return rootLocation;
        }

        Path resolvedPath = rootLocation.resolve(relativePath).toAbsolutePath().normalize();

        // Security Guard: Ensure the requested path remains inside the root folder
        if (!resolvedPath.startsWith(rootLocation)) {
            throw new SecurityException("Path traversal attempt blocked!");
        }
        return resolvedPath;
    }

    @SuppressWarnings("unused")
    public List<FileItem> listDirectory(String relativePath) throws IOException {
        Path targetDir = resolvePath(relativePath);

        if (!Files.isDirectory(targetDir)) {
            throw new IllegalArgumentException("Path is not a valid directory.");
        }

        try (Stream<Path> paths = Files.list(targetDir)) {
            return paths.map(this::toFileItem).collect(Collectors.toList());
        }
    }

    private FileItem toFileItem(Path path) {
        boolean isDir = Files.isDirectory(path);
        long size = 0;
        String mimeType = "unknown";

        if (!isDir) {
            try {
                size = Files.size(path);
                mimeType = Files.probeContentType(path);
                if (mimeType == null) {
                    mimeType = "application/octet-stream";
                }
            } catch (IOException ignored) {
            }
        }

        // Standardize path separators for web clients
        String relative = rootLocation.relativize(path).toString().replace("\\", "/");
        return new FileItem(path.getFileName().toString(), relative, isDir, size, mimeType);
    }
}