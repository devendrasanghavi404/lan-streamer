package com.lanstreamer.service;

import com.lanstreamer.model.MediaMetadata;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;

@Service
public class TmdbMetadataService {

    private static final Duration CACHE_TTL = Duration.ofDays(30);
    private static final int MAX_TITLE_LENGTH = 120;
    private static final int MAX_POSTER_BYTES = 5 * 1024 * 1024;
    private static final String POSTER_BASE_URL = "https://image.tmdb.org/t/p/w500";

    private final RestClient restClient;
    private final Path cacheDirectory;

    @Value("${lan.metadata.enabled:false}")
    private boolean enabled;

    @Value("${lan.metadata.tmdb.read-access-token:}")
    private String readAccessToken;

    public TmdbMetadataService(
            @Value("${lan.metadata.cache-path:${user.home}/.lan-streamer/metadata-cache}") String cachePath) {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(10));
        this.restClient = RestClient.builder()
                .baseUrl("https://api.themoviedb.org/3")
                .requestFactory(requestFactory)
                .build();
        this.cacheDirectory = Path.of(cachePath).toAbsolutePath().normalize();
    }

    public MediaMetadata lookup(String rawTitle) {
        String title = normalizeTitle(rawTitle);
        if (!enabled) {
            throw new MetadataDisabledException("TMDB lookups are disabled in server configuration.");
        }
        if (readAccessToken == null || readAccessToken.isBlank()) {
            throw new MetadataDisabledException("Configure the TMDB Read Access Token before enabling lookups.");
        }

        String cacheKey = hash(title.toLowerCase(java.util.Locale.ROOT));
        Optional<CachedMetadata> cached = readCache(cacheKey);
        if (cached.isPresent() && cached.get().cachedAt().plus(CACHE_TTL).isAfter(Instant.now())) {
            return cached.get().metadata();
        }

        try {
            MediaMetadata metadata = fetchFromTmdb(title, cacheKey);
            writeCache(cacheKey, metadata);
            return metadata;
        } catch (RestClientException e) {
            if (cached.isPresent()) {
                return withStaleWarning(cached.get().metadata(), "TMDB is unavailable; showing locally cached metadata.");
            }
            throw new MetadataLookupException("TMDB metadata lookup failed.", e);
        }
    }

    public Optional<Poster> findPoster(String cacheKey) {
        if (cacheKey == null || !cacheKey.matches("[a-f0-9]{64}")) {
            return Optional.empty();
        }
        Path posterPath = cacheDirectory.resolve(cacheKey + ".poster").normalize();
        if (!posterPath.startsWith(cacheDirectory) || !Files.isRegularFile(posterPath)) {
            return Optional.empty();
        }
        try {
            return Optional.of(new Poster(Files.readAllBytes(posterPath), MediaType.IMAGE_JPEG));
        } catch (IOException e) {
            throw new IllegalStateException("Could not read the cached poster.", e);
        }
    }

    private MediaMetadata fetchFromTmdb(String title, String cacheKey) {
        Map<String, Object> response = restClient.get()
                .uri(uriBuilder -> uriBuilder.path("/search/multi")
                        .queryParam("query", title)
                        .queryParam("include_adult", false)
                        .queryParam("language", "en-US")
                        .build())
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + readAccessToken.trim())
                .accept(MediaType.APPLICATION_JSON)
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});

        Map<?, ?> match = firstMediaMatch(response);
        if (match == null) {
            return new MediaMetadata(false, title, "", "", "", null, false, "");
        }

        String mediaType = stringValue(match.get("media_type"));
        String resultTitle = firstNonBlank(stringValue(match.get("title")), stringValue(match.get("name")), title);
        String overview = limit(stringValue(match.get("overview")), 2000);
        String releaseDate = firstNonBlank(
                stringValue(match.get("release_date")),
                stringValue(match.get("first_air_date")),
                "");
        String posterPath = stringValue(match.get("poster_path"));
        String warning = "";

        if (!posterPath.isBlank() && posterPath.startsWith("/") && !posterPath.contains("..")) {
            try {
                byte[] poster = fetchPoster(posterPath);
                if (poster.length <= MAX_POSTER_BYTES) {
                    writePoster(cacheKey, poster);
                } else {
                    warning = "Metadata found, but the poster exceeded the local cache size limit.";
                }
            } catch (RestClientException e) {
                warning = "Metadata found, but the cover image could not be downloaded.";
            }
        }

        String posterUrl = Files.isRegularFile(cacheDirectory.resolve(cacheKey + ".poster"))
                ? "/api/metadata/posters/" + cacheKey
                : null;
        return new MediaMetadata(true, resultTitle, overview, releaseDate, mediaType, posterUrl, false, warning);
    }

    private byte[] fetchPoster(String posterPath) {
        ResponseEntity<byte[]> response = restClient.get()
                .uri(URI.create(POSTER_BASE_URL + posterPath))
                .retrieve()
                .toEntity(byte[].class);
        byte[] body = response.getBody();
        MediaType contentType = response.getHeaders().getContentType();
        if (body == null || contentType == null || !contentType.getType().equals("image")) {
            throw new RestClientException("TMDB returned an invalid poster response.");
        }
        return body;
    }

    private Map<?, ?> firstMediaMatch(Map<String, Object> response) {
        Object results = response == null ? null : response.get("results");
        if (!(results instanceof List<?> entries)) {
            return null;
        }
        return entries.stream()
                .filter(Map.class::isInstance)
                .map(Map.class::cast)
                .filter(result -> {
                    Object mediaType = result.get("media_type");
                    return "movie".equals(mediaType) || "tv".equals(mediaType);
                })
                .findFirst()
                .orElse(null);
    }

    private Optional<CachedMetadata> readCache(String cacheKey) {
        Path propertiesPath = cacheDirectory.resolve(cacheKey + ".properties");
        if (!Files.isRegularFile(propertiesPath)) {
            return Optional.empty();
        }
        Properties properties = new Properties();
        try (InputStream input = Files.newInputStream(propertiesPath)) {
            properties.load(input);
            long cachedAt = Long.parseLong(properties.getProperty("cachedAt"));
            boolean found = Boolean.parseBoolean(properties.getProperty("found", "false"));
            String title = properties.getProperty("title", "");
            Path posterPath = cacheDirectory.resolve(cacheKey + ".poster");
            String posterUrl = Files.isRegularFile(posterPath) ? "/api/metadata/posters/" + cacheKey : null;
            MediaMetadata metadata = new MediaMetadata(
                    found,
                    title,
                    properties.getProperty("overview", ""),
                    properties.getProperty("releaseDate", ""),
                    properties.getProperty("mediaType", ""),
                    posterUrl,
                    false,
                    properties.getProperty("warning", ""));
            return Optional.of(new CachedMetadata(metadata, Instant.ofEpochMilli(cachedAt)));
        } catch (IOException | NumberFormatException e) {
            throw new IllegalStateException("Could not read the local metadata cache.", e);
        }
    }

    private void writeCache(String cacheKey, MediaMetadata metadata) {
        Properties properties = new Properties();
        properties.setProperty("cachedAt", Long.toString(Instant.now().toEpochMilli()));
        properties.setProperty("found", Boolean.toString(metadata.found()));
        properties.setProperty("title", metadata.title());
        properties.setProperty("overview", metadata.overview());
        properties.setProperty("releaseDate", metadata.releaseDate());
        properties.setProperty("mediaType", metadata.mediaType());
        properties.setProperty("warning", metadata.warning());

        try {
            Files.createDirectories(cacheDirectory);
            if (metadata.posterUrl() == null) {
                Files.deleteIfExists(cacheDirectory.resolve(cacheKey + ".poster"));
            }
            try (OutputStream output = Files.newOutputStream(cacheDirectory.resolve(cacheKey + ".properties"))) {
                properties.store(output, "TMDB title-only metadata cache");
            }
        } catch (IOException e) {
            throw new IllegalStateException("Could not write the local metadata cache.", e);
        }
    }

    private void writePoster(String cacheKey, byte[] poster) {
        try {
            Files.createDirectories(cacheDirectory);
            Files.write(cacheDirectory.resolve(cacheKey + ".poster"), poster);
        } catch (IOException e) {
            throw new IllegalStateException("Could not cache the poster locally.", e);
        }
    }

    private String normalizeTitle(String rawTitle) {
        if (rawTitle == null) {
            throw new IllegalArgumentException("A media title is required.");
        }
        if (rawTitle.contains("/") || rawTitle.contains("\\")) {
            throw new IllegalArgumentException("Only a title is accepted; file paths are not allowed.");
        }
        String title = rawTitle.replaceAll("[\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (title.isBlank() || title.length() > MAX_TITLE_LENGTH) {
            throw new IllegalArgumentException("Title must be between 1 and " + MAX_TITLE_LENGTH + " characters.");
        }
        return title;
    }

    private String hash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is unavailable.", e);
        }
    }

    private String stringValue(Object value) {
        return value instanceof String text ? text : "";
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return "";
    }

    private String limit(String value, int maxLength) {
        return value.length() > maxLength ? value.substring(0, maxLength) : value;
    }

    private MediaMetadata withStaleWarning(MediaMetadata metadata, String warning) {
        return new MediaMetadata(metadata.found(), metadata.title(), metadata.overview(),
                metadata.releaseDate(), metadata.mediaType(), metadata.posterUrl(), true, warning);
    }

    private record CachedMetadata(MediaMetadata metadata, Instant cachedAt) {}

    public record Poster(byte[] content, MediaType mediaType) {}

    public static class MetadataDisabledException extends RuntimeException {
        public MetadataDisabledException(String message) {
            super(message);
        }
    }

    public static class MetadataLookupException extends RuntimeException {
        public MetadataLookupException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
