import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { extractMediaTitle, validateMetadataQuery } from '../src/utils/mediaTitle.js';

test('extracts title and year from release-style filenames', () => {
    assert.deepEqual(
        extractMediaTitle('The.Happytime.Murders.2018.720p.BluRay.x264-[YTS.AM].mp4'),
        { title: 'The Happytime Murders', year: '2018' },
    );
    assert.deepEqual(
        extractMediaTitle('The.Dark.Knight.2008.1080p.BluRay.x265.mkv'),
        { title: 'The Dark Knight', year: '2008' },
    );
});

test('extracts years and titles from the observed HAR filenames', () => {
    assert.deepEqual(
        extractMediaTitle('Baththa (2026) 1080p 10bit DS4K NF WEBRip x265 HEVC [Hindi DDP 5.1 + Tamil DDP 5.1] ESub - BunnyJMB.mkv'),
        { title: 'Baththa', year: '2026' },
    );
    assert.deepEqual(
        extractMediaTitle('Ella McCay 2025 1080p WEB-DL HEVC x265 5.1 BONE.mkv'),
        { title: 'Ella McCay', year: '2025' },
    );
    assert.deepEqual(
        extractMediaTitle('Coyote vs Acme 2026 1080p WEBRip 10Bit DDP5.1 x265-NeoNoir.mkv'),
        { title: 'Coyote vs Acme', year: '2026' },
    );
    assert.deepEqual(
        extractMediaTitle('Sacrifice 2025 Okko 1080p WEB-DL x264.mkv'),
        { title: 'Sacrifice', year: '2025' },
    );
});

test('preserves meaningful words and leaves a title without a year intact', () => {
    assert.deepEqual(
        extractMediaTitle('Coyote.vs.Acme.mkv'),
        { title: 'Coyote vs Acme', year: '' },
    );
    assert.deepEqual(
        extractMediaTitle('The.Matrix.1999.Extended.Cut.mkv'),
        { title: 'The Matrix', year: '1999' },
    );
    assert.deepEqual(
        extractMediaTitle('1984.mkv'),
        { title: '1984', year: '' },
    );
});

test('does not silently truncate overlong titles and validates an optional year', () => {
    const title = `${'A'.repeat(121)}.mkv`;
    assert.equal(extractMediaTitle(title).title.length, 121);
    assert.equal(validateMetadataQuery('The Happytime Murders', '2018'), '');
    assert.equal(validateMetadataQuery('  ', ''), 'Enter a title to search.');
    assert.equal(validateMetadataQuery('A'.repeat(121), ''), 'Title must be 120 characters or fewer.');
    assert.equal(validateMetadataQuery('The Happytime Murders', '2101'), 'Year must be between 1800 and 2100.');
});

test('cleans the ten Batman filename fixtures', () => {
    const fixtures = readFileSync(new URL('../../src/test/resources/lookup_sample_tests.csv', import.meta.url), 'utf8')
        .trim()
        .split(/\r?\n/)
        .slice(1);

    assert.equal(fixtures.length, 10);
    for (const fixture of fixtures) {
        const [fileName, expectedTitle, expectedYear] = fixture.split(',');
        assert.deepEqual(extractMediaTitle(fileName), {
            title: expectedTitle,
            year: expectedYear,
        }, fileName);
    }
});
