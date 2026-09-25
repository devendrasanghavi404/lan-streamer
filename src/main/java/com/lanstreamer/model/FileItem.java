package com.lanstreamer.model;

public record FileItem(
        String name,
        String relativePath,
        boolean isDirectory,
        long sizeBytes,
        String mimeType
) {}