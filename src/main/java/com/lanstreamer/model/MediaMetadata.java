package com.lanstreamer.model;

public record MediaMetadata(
        String id,
        String title,
        String overview,
        String releaseDate,
        String mediaType,
        String posterUrl,
        boolean yearMatch
) {}
