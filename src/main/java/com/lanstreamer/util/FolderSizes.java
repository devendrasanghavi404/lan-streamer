package com.lanstreamer.util;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.EnumSet;

public final class FolderSizes {
    public static final int MAX_DEPTH = 3;

    private FolderSizes() {
    }

    /** Bytes of the files in dir and its subfolders, up to {@code depth} levels down. */
    public static long sizeOf(Path dir, int depth) {
        long[] total = {0};
        try {
            Files.walkFileTree(dir.toRealPath(), EnumSet.noneOf(FileVisitOption.class), depth + 1, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                    if (attrs.isRegularFile()) total[0] += attrs.size();
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFileFailed(Path file, IOException error) {
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult postVisitDirectory(Path visited, IOException error) {
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ignored) {
            // An unreadable folder counts as whatever was added before the failure.
        }
        return total[0];
    }
}
