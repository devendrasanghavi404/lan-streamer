package com.lanstreamer.model;

public record MediaMetadata(
        boolean found,
        String title,
        String overview,
        String releaseDate,
        String mediaType,
        String posterUrl,
        boolean stale,
        String warning
) {}
