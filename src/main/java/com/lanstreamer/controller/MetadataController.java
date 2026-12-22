package com.lanstreamer.controller;

import com.lanstreamer.model.MetadataLookupRequest;
import com.lanstreamer.model.MetadataLookupResponse;
import com.lanstreamer.service.TmdbMetadataService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/metadata")
public class MetadataController {

    private final TmdbMetadataService metadataService;

    public MetadataController(TmdbMetadataService metadataService) {
        this.metadataService = metadataService;
    }

    @PostMapping("/lookup")
    public ResponseEntity<?> lookup(@RequestBody MetadataLookupRequest payload) {
        try {
            MetadataLookupResponse metadata = metadataService.lookup(payload.title(), payload.year());
            return ResponseEntity.ok()
                    .headers(noStoreHeaders())
                    .body(metadata);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                    .headers(noStoreHeaders())
                    .body(Map.of("error", e.getMessage()));
        } catch (TmdbMetadataService.MetadataDisabledException e) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .headers(noStoreHeaders())
                    .body(Map.of("error", e.getMessage()));
        } catch (TmdbMetadataService.MetadataLookupException e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                    .headers(noStoreHeaders())
                    .body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/posters/{cacheKey}")
    public ResponseEntity<byte[]> poster(@PathVariable String cacheKey) {
        return metadataService.findPoster(cacheKey)
                .map(poster -> ResponseEntity.ok()
                        .contentType(poster.mediaType())
                        .cacheControl(CacheControl.maxAge(java.time.Duration.ofDays(30)).cachePrivate())
                        .body(poster.content()))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    private HttpHeaders noStoreHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.setCacheControl(CacheControl.noStore());
        return headers;
    }
}
