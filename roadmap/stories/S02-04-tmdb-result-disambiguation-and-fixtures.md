# S02-04: TMDB Result Disambiguation and Fixtures

**Status:** Proposed
**Priority:** P1
**Epic:** [Epic 2](../epics/EPIC-02-fluent-explorer-and-metadata.md)
**Depends on:** [S02-03](S02-03-smart-filename-title-extraction.md)

## User story

As a user, I want to review plausible TMDB matches before applying metadata, so
an ambiguous or incomplete filename does not silently select the wrong movie or
TV title.

## Acceptance criteria

- TMDB search returns up to five plausible movie/TV candidates rather than
  silently treating the first result as confirmed.
- Each candidate shows enough information to distinguish it, including title,
  release year when available, media type, and poster when available.
- The parsed year hint is used to improve candidate ranking/filtering where the
  TMDB endpoint supports it; it does not prevent the user from seeing other
  plausible matches.
- The user explicitly selects a candidate before its metadata is shown as the
  confirmed match.
- Empty results, unavailable TMDB, and malformed responses have clear UI
  feedback and do not appear as successful matches.
- Add `lookup_sample_tests.csv` as an offline regression fixture containing
  filename, expected cleaned title, expected year, and expected TMDB title for
  ten representative English-language Batman films.
- Automated tests use controlled/mock TMDB responses and the fixture; they do
  not require internet access or a real API token.
- Existing privacy requirements remain: the title and optional year only go
  to the backend lookup, the TMDB token stays server-side, and metadata remains
  disabled by default and explicitly user-initiated.

## Suggested Batman fixture coverage

Include representative cases for *Batman* (1989), *Batman Returns* (1992),
*Batman Forever* (1995), *Batman & Robin* (1997), *Batman Begins* (2005),
*The Dark Knight* (2008), *The Dark Knight Rises* (2012), *Batman: Mask of the
Phantasm* (1993), *Batman: The Killing Joke* (2016), and *The Batman* (2022).
This is a regression set, not a popularity ranking or a claim about live TMDB
search ordering.

## Out of scope

- Writing selected metadata into media files or sidecars.
- Guaranteeing a match when the filename contains too little information.
- Live network calls from automated tests.
