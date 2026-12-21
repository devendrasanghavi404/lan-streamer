package com.lanstreamer.service;

import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class TmdbResultRanker {

    private static final double YEAR_MATCH_BONUS = 0.6;
    private static final Pattern WORD_PATTERN = Pattern.compile("[\\p{L}\\p{N}]+");

    private TmdbResultRanker() {}

    public static List<RankedResult> rank(String queryTitle, Integer queryYear, List<SearchResult> results, int limit) {
        Set<String> queryWords = words(queryTitle);
        return results.stream()
                .map(result -> {
                    boolean yearMatch = queryYear != null && queryYear.toString().equals(year(result.releaseDate()));
                    return new RankedResult(result, yearMatch, similarity(queryWords, words(result.title())) + (yearMatch ? YEAR_MATCH_BONUS : 0));
                })
                .sorted(Comparator.comparingDouble(RankedResult::score).reversed())
                .limit(limit)
                .toList();
    }

    private static double similarity(Set<String> query, Set<String> candidate) {
        if (query.isEmpty() || candidate.isEmpty()) {
            return 0;
        }
        Set<String> intersection = new HashSet<>(query);
        intersection.retainAll(candidate);
        Set<String> union = new HashSet<>(query);
        union.addAll(candidate);
        return (double) intersection.size() / union.size();
    }

    private static Set<String> words(String value) {
        Set<String> result = new HashSet<>();
        Matcher matcher = WORD_PATTERN.matcher(value.toLowerCase(Locale.ROOT));
        while (matcher.find()) {
            result.add(matcher.group());
        }
        return result;
    }

    private static String year(String releaseDate) {
        return releaseDate != null && releaseDate.length() >= 4 ? releaseDate.substring(0, 4) : "";
    }

    public record SearchResult(
            String id,
            String title,
            String overview,
            String releaseDate,
            String mediaType,
            String posterPath
    ) {}

    public record RankedResult(SearchResult result, boolean yearMatch, double score) {}
}
