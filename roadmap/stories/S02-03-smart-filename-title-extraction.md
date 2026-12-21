# S02-03: Smart Filename Title Extraction

**Status:** Proposed
**Priority:** P1
**Epic:** [Epic 2](../epics/EPIC-02-fluent-explorer-and-metadata.md)

## User story

As a user with release-style media filenames, I want LAN Streamer to extract a
likely title and release year and let me review them before lookup, so technical
filename tags do not degrade TMDB search results.

## Acceptance criteria

- A filename such as `Batman.2005.WEBDL.AAC.mkv` produces a proposed title of
  `Batman` and a separate year hint of `2005`.
- A filename such as `The.Dark.Knight.2008.1080p.BluRay.x265.mkv` preserves
  `The Dark Knight` and extracts `2008`.
- Common source, resolution, codec, and audio tags are removed without
  discarding meaningful title words or punctuation.
- The extracted title and year are shown in an editable preview before the
  user explicitly starts a lookup.
- Users can correct ambiguous or misparsed filenames; unrecognized words are
  not silently dropped when the parser is uncertain.
- The normalized title respects the backend's 120-character limit. Overlong
  input is reported clearly rather than silently truncated.
- Only the user-approved title and optional year hint are sent to the server;
  no relative path, full path, or credential is included in the lookup request.
- Metadata lookup remains opt-in and does not run automatically during browsing.

## Out of scope

- Choosing among multiple TMDB results; tracked in S02-04.
- Writing metadata into media files or sidecar files.
- Calling TMDB automatically or sending any file path to TMDB.

## Verification

- Add focused tests for filename parsing, year extraction, ambiguous titles,
  extension handling, common release tags, and the 120-character boundary.
- Verify manually that the preview can be edited and only the approved title
  and year are submitted.
