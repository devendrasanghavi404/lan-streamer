package com.lanstreamer.service;

import com.lanstreamer.model.FileItem;
import lombok.Getter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import java.io.IOException;
import java.nio.file.*;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import com.lanstreamer.util.FolderSizes;
import java.util.Map;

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

    /** Sizes of the folders directly inside relativePath, keyed by their relative path. */
    public Map<String, Long> folderSizes(String relativePath, int depth) throws IOException {
        Path targetDir = resolvePath(relativePath);
        int levels = Math.clamp(depth, 0, FolderSizes.MAX_DEPTH);
        try (Stream<Path> paths = Files.list(targetDir)) {
            return paths.filter(Files::isDirectory).collect(Collectors.toMap(
                    path -> rootLocation.relativize(path).toString().replace("\\", "/"),
                    path -> FolderSizes.sizeOf(path, levels)));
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
    /**
     * Secures file uploads by forcing them into a dedicated 'Shared/Uploads' directory.
     * Prevents path traversal via filename manipulation.
     */
    public void storeFile(MultipartFile file) throws IOException {
        if (file.isEmpty() || file.getOriginalFilename() == null) {
            throw new IllegalArgumentException("Cannot store an empty file.");
        }

        // Force creation of the isolated upload directory
        Path uploadDir = rootLocation.resolve("Shared/Uploads").normalize();
        Files.createDirectories(uploadDir);

        // Sanitize the filename to prevent traversal (e.g., "../../hacked.sh")
        String originalName = file.getOriginalFilename();
        String safeFileName = Path.of(originalName).getFileName().toString();

        Path destinationFile = uploadDir.resolve(safeFileName);

        // Final safety check
        if (!destinationFile.getParent().equals(uploadDir)) {
            throw new SecurityException("Cannot store file outside current directory.");
        }

        file.transferTo(destinationFile);
    }
}