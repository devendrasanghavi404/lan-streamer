package com.lanstreamer.model;

import java.util.List;

public record MetadataLookupResponse(
        boolean found,
        List<MediaMetadata> candidates,
        boolean stale,
        String warning
) {
    public MetadataLookupResponse {
        candidates = List.copyOf(candidates);
    }
}
