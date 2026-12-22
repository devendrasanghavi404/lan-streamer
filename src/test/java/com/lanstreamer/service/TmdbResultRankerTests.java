package com.lanstreamer.service;

import org.junit.jupiter.api.Test;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TmdbResultRankerTests {

    @Test
    void requestedYearRanksTheMatchingPetSemataryAheadOfTheOlderFilm() {
        List<TmdbResultRanker.SearchResult> results = List.of(
                result("1989", "Pet Sematary", "1989-04-21"),
                result("2019", "Pet Sematary", "2019-04-04"));

        List<TmdbResultRanker.RankedResult> ranked = TmdbResultRanker.rank(
                "Pet Sematary", 2019, results, 5);

        assertEquals("2019", ranked.getFirst().result().id());
        assertTrue(ranked.getFirst().yearMatch());
        assertEquals("1989", ranked.getLast().result().id());
    }

    @Test
    void exactTitleRemainsAheadOfAnUnrelatedSameYearResult() {
        List<TmdbResultRanker.SearchResult> results = List.of(
                result("arrival-2018", "Psychic vs Human: Death Spirit S 2018 - Arrival Edition", "2018-09-16"),
                result("arrival-2016", "Arrival", "2016-11-11"));

        List<TmdbResultRanker.RankedResult> ranked = TmdbResultRanker.rank(
                "Arrival", 2018, results, 5);

        assertEquals("arrival-2016", ranked.getFirst().result().id());
        assertEquals("arrival-2018", ranked.getLast().result().id());
    }

    @Test
    void yearHintCanRankTheCorrectBatmanFilmAheadOfAnExactOlderTitle() {
        List<TmdbResultRanker.SearchResult> results = List.of(
                result("batman-1989", "Batman", "1989-06-23"),
                result("batman-begins-2005", "Batman Begins", "2005-06-10"));

        List<TmdbResultRanker.RankedResult> ranked = TmdbResultRanker.rank(
                "Batman", 2005, results, 5);

        assertEquals("batman-begins-2005", ranked.getFirst().result().id());
        assertTrue(ranked.getFirst().yearMatch());
    }

    @Test
    void candidateCountIsBoundedByRequestedLimit() {
        List<TmdbResultRanker.SearchResult> results = List.of(
                result("1", "Batman", "1989-01-01"),
                result("2", "Batman Returns", "1992-01-01"),
                result("3", "Batman Forever", "1995-01-01"),
                result("4", "Batman & Robin", "1997-01-01"),
                result("5", "Batman Begins", "2005-01-01"),
                result("6", "The Batman", "2022-01-01"));

        assertEquals(5, TmdbResultRanker.rank("Batman", null, results, 5).size());
    }

    @Test
    void batmanFixtureRanksEachExpectedReleaseYearFirst() throws Exception {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                Objects.requireNonNull(getClass().getResourceAsStream("/lookup_sample_tests.csv")),
                StandardCharsets.UTF_8))) {
            List<String> rows = reader.lines().skip(1).toList();
            assertEquals(10, rows.size());

            for (int i = 0; i < rows.size(); i++) {
                String[] fields = rows.get(i).split(",", -1);
                String title = fields[1];
                int year = Integer.parseInt(fields[2]);
                String expectedMatch = fields[3];
                String otherYear = year == 1989 ? "2022" : "1989";
                List<TmdbResultRanker.SearchResult> results = List.of(
                        result("older-" + i, expectedMatch, otherYear + "-01-01"),
                        result("match-" + i, expectedMatch, year + "-01-01"));

                assertEquals(expectedMatch, TmdbResultRanker.rank(title, year, results, 5)
                        .getFirst().result().title(), fields[0]);
            }
        }
    }

    private TmdbResultRanker.SearchResult result(String id, String title, String releaseDate) {
        return new TmdbResultRanker.SearchResult(id, title, "", releaseDate, "movie", "");
    }
}
