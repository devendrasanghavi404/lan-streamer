# Epic 2: Explorer and Opt-In Metadata

**Goal:** Keep LAN Streamer lightweight and offline-first while making optional
online metadata lookups private, understandable, and useful.

Metadata lookup remains disabled by default and is initiated explicitly by the
user. Only a media title and, when available, a release-year hint may be sent
to TMDB; filesystem paths and credentials must remain private.

## Stories

- **S02-01: Lightweight theme toggle** — implemented and manually accepted.
- **S02-02: Opt-in metadata and cover cache** — implemented; manual acceptance in progress.
- [S02-03: Smart filename title extraction](../stories/S02-03-smart-filename-title-extraction.md) — proposed.
- [S02-04: TMDB result disambiguation and fixtures](../stories/S02-04-tmdb-result-disambiguation-and-fixtures.md) — proposed; depends on S02-03.
