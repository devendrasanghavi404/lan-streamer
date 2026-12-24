package com.lanstreamer.service;

import com.lanstreamer.model.MediaMetadata;
import com.lanstreamer.model.MetadataLookupResponse;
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
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.stream.Stream;

@Service
public class TmdbMetadataService {

    private static final Duration CACHE_TTL = Duration.ofDays(30);
    private static final String CACHE_VERSION = "2";
    private static final int MAX_TITLE_LENGTH = 120;
    private static final int MAX_CANDIDATES = 5;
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

    public MetadataLookupResponse lookup(String rawTitle, Integer year) {
        String title = normalizeTitle(rawTitle);
        validateYear(year);
        if (!enabled) {
            throw new MetadataDisabledException("TMDB lookups are disabled in server configuration.");
        }
        if (readAccessToken == null || readAccessToken.isBlank()) {
            throw new MetadataDisabledException("Configure the TMDB Read Access Token before enabling lookups.");
        }

        String cacheIdentity = title.toLowerCase(Locale.ROOT) + (year == null ? "" : "|" + year);
        String cacheKey = hash(cacheIdentity);
        Optional<CachedMetadata> cached = readCache(cacheKey);
        if (cached.isPresent() && cached.get().cachedAt().plus(CACHE_TTL).isAfter(Instant.now())) {
            return cached.get().response();
        }

        try {
            MetadataLookupResponse response = fetchFromTmdb(title, year, cacheKey);
            writeCache(cacheKey, response);
            return response;
        } catch (RestClientException e) {
            if (cached.isPresent()) {
                return withStaleWarning(cached.get().response(), "TMDB is unavailable; showing locally cached results.");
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

    private MetadataLookupResponse fetchFromTmdb(String title, Integer year, String cacheKey) {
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

        List<TmdbResultRanker.SearchResult> searchResults = searchResults(response);
        List<TmdbResultRanker.RankedResult> ranked = TmdbResultRanker.rank(
                title, year, searchResults, MAX_CANDIDATES);
        List<MediaMetadata> candidates = new ArrayList<>();
        String warning = "";

        for (TmdbResultRanker.RankedResult rankedResult : ranked) {
            TmdbResultRanker.SearchResult result = rankedResult.result();
            String posterKey = hash("tmdb-poster:" + result.mediaType() + ":" + result.id());
            String posterUrl = null;
            if (!result.posterPath().isBlank()
                    && result.posterPath().startsWith("/")
                    && !result.posterPath().contains("..")) {
                Path cachedPoster = cacheDirectory.resolve(posterKey + ".poster");
                try {
                    if (!Files.isRegularFile(cachedPoster)) {
                        byte[] poster = fetchPoster(result.posterPath());
                        if (poster.length > MAX_POSTER_BYTES) {
                            warning = "Some cover images exceeded the local cache size limit.";
                        } else {
                            writePoster(posterKey, poster);
                        }
                    }
                    if (Files.isRegularFile(cachedPoster)) {
                        posterUrl = "/api/metadata/posters/" + posterKey;
                    }
                } catch (RestClientException e) {
                    warning = "Some cover images could not be downloaded.";
                }
            }
            candidates.add(new MediaMetadata(
                    result.id(),
                    result.title(),
                    result.overview(),
                    result.releaseDate(),
                    result.mediaType(),
                    posterUrl,
                    rankedResult.yearMatch()));
        }

        return new MetadataLookupResponse(!candidates.isEmpty(), candidates, false, warning);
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

    private List<TmdbResultRanker.SearchResult> searchResults(Map<String, Object> response) {
        Object results = response == null ? null : response.get("results");
        if (!(results instanceof List<?> entries)) {
            return List.of();
        }
        return entries.stream()
                .filter(Map.class::isInstance)
                .map(Map.class::cast)
                .flatMap(result -> {
                    String mediaType = stringValue(result.get("media_type"));
                    if (!"movie".equals(mediaType) && !"tv".equals(mediaType)) {
                        return Stream.empty();
                    }
                    String id = result.get("id") == null ? "" : String.valueOf(result.get("id"));
                    String title = firstNonBlank(
                            stringValue(result.get("title")),
                            stringValue(result.get("name")));
                    if (id.isBlank() || title.isBlank()) {
                        return Stream.empty();
                    }
                    String releaseDate = firstNonBlank(
                            stringValue(result.get("release_date")),
                            stringValue(result.get("first_air_date")),
                            "");
                    return Stream.of(new TmdbResultRanker.SearchResult(
                            id,
                            title,
                            limit(stringValue(result.get("overview")), 2000),
                            releaseDate,
                            mediaType,
                            stringValue(result.get("poster_path"))));
                })
                .toList();
    }

    private Optional<CachedMetadata> readCache(String cacheKey) {
        Path propertiesPath = cacheDirectory.resolve(cacheKey + ".properties");
        if (!Files.isRegularFile(propertiesPath)) {
            return Optional.empty();
        }
        Properties properties = new Properties();
        try (InputStream input = Files.newInputStream(propertiesPath)) {
            properties.load(input);
            if (!CACHE_VERSION.equals(properties.getProperty("cacheVersion"))) {
                return Optional.empty();
            }
            long cachedAt = Long.parseLong(properties.getProperty("cachedAt"));
            boolean found = Boolean.parseBoolean(properties.getProperty("found", "false"));
            String warning = properties.getProperty("warning", "");
            List<MediaMetadata> candidates = new ArrayList<>();
            if (properties.containsKey("candidateCount")) {
                int candidateCount = Integer.parseInt(properties.getProperty("candidateCount"));
                if (candidateCount < 0 || candidateCount > MAX_CANDIDATES) {
                    throw new IllegalStateException("The local metadata cache has an invalid candidate count.");
                }
                for (int i = 0; i < candidateCount; i++) {
                    String prefix = "candidate." + i + ".";
                    String posterKey = properties.getProperty(prefix + "posterKey", "");
                    String posterUrl = hasCachedPoster(posterKey)
                            ? "/api/metadata/posters/" + posterKey
                            : null;
                    candidates.add(new MediaMetadata(
                            properties.getProperty(prefix + "id", ""),
                            properties.getProperty(prefix + "title", ""),
                            properties.getProperty(prefix + "overview", ""),
                            properties.getProperty(prefix + "releaseDate", ""),
                            properties.getProperty(prefix + "mediaType", ""),
                            posterUrl,
                            Boolean.parseBoolean(properties.getProperty(prefix + "yearMatch", "false"))));
                }
            }
            MetadataLookupResponse response = new MetadataLookupResponse(
                    found, candidates, false, warning);
            return Optional.of(new CachedMetadata(response, Instant.ofEpochMilli(cachedAt)));
        } catch (IOException | NumberFormatException e) {
            throw new IllegalStateException("Could not read the local metadata cache.", e);
        }
    }

    private void writeCache(String cacheKey, MetadataLookupResponse response) {
        Properties properties = new Properties();
        properties.setProperty("cacheVersion", CACHE_VERSION);
        properties.setProperty("cachedAt", Long.toString(Instant.now().toEpochMilli()));
        properties.setProperty("found", Boolean.toString(response.found()));
        properties.setProperty("warning", response.warning());
        properties.setProperty("candidateCount", Integer.toString(response.candidates().size()));
        for (int i = 0; i < response.candidates().size(); i++) {
            MediaMetadata candidate = response.candidates().get(i);
            String prefix = "candidate." + i + ".";
            properties.setProperty(prefix + "id", candidate.id());
            properties.setProperty(prefix + "title", candidate.title());
            properties.setProperty(prefix + "overview", candidate.overview());
            properties.setProperty(prefix + "releaseDate", candidate.releaseDate());
            properties.setProperty(prefix + "mediaType", candidate.mediaType());
            properties.setProperty(prefix + "yearMatch", Boolean.toString(candidate.yearMatch()));
            String posterKey = posterKey(candidate.posterUrl());
            if (posterKey != null) {
                properties.setProperty(prefix + "posterKey", posterKey);
            }
        }

        try {
            Files.createDirectories(cacheDirectory);
            try (OutputStream output = Files.newOutputStream(cacheDirectory.resolve(cacheKey + ".properties"))) {
                properties.store(output, "TMDB title and year candidate cache");
            }
        } catch (IOException e) {
            throw new IllegalStateException("Could not write the local metadata cache.", e);
        }
    }

    private boolean hasCachedPoster(String posterKey) {
        return posterKey != null
                && posterKey.matches("[a-f0-9]{64}")
                && Files.isRegularFile(cacheDirectory.resolve(posterKey + ".poster"));
    }

    private String posterKey(String posterUrl) {
        String prefix = "/api/metadata/posters/";
        if (posterUrl == null || !posterUrl.startsWith(prefix)) {
            return null;
        }
        String key = posterUrl.substring(prefix.length());
        return key.matches("[a-f0-9]{64}") ? key : null;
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

    private void validateYear(Integer year) {
        if (year != null && (year < 1800 || year > 2100)) {
            throw new IllegalArgumentException("Year must be between 1800 and 2100.");
        }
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

    private MetadataLookupResponse withStaleWarning(MetadataLookupResponse response, String warning) {
        return new MetadataLookupResponse(response.found(), response.candidates(), true, warning);
    }

    private record CachedMetadata(MetadataLookupResponse response, Instant cachedAt) {}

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
