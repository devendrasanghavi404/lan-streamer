const YEAR_PATTERN = /\b((?:18|19|20)\d{2}|2100)\b/g;
const TECHNICAL_MARKER_PATTERN = /\b(?:\d{3,4}p|[248]k|web[\s-]?dl|web[\s-]?rip|blu[\s-]?ray|b[dr]rip|hdrip|dvdrip|hdtv|cam(?:rip)?|remux|nf|netflix|amzn|amazon|dsnp|ds4k|hmax|hulu|okko|x26[45]|h26[45]|hevc|avc|av1|10bit|8bit|hdr10\+?|hdr|dovi|aac|ddp\d*(?:\s+\d)?|eac3|ac3|dts(?:[\s-]?hd)?|truehd|atmos|flac|mp3|esub|subbed|dubbed)\b|\b(?:2|5|7)\s+[01]\b/i;
const RELEASE_GROUP_PATTERN = /(?:-\s*)?\[(?:yts(?:\s+am)?|rarbg|eztv|tgx|bunnyjmb|neonoir)\]\s*$/i;

export function extractMediaTitle(fileName) {
    if (typeof fileName !== 'string') {
        return { title: '', year: '' };
    }

    const stem = fileName.replace(/\.[^.]+$/, '');
    const normalized = stem.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return { title: '', year: '' };
    }

    const technicalMatch = TECHNICAL_MARKER_PATTERN.exec(normalized);
    const releaseGroupMatch = RELEASE_GROUP_PATTERN.exec(normalized);
    const yearMatches = [...normalized.matchAll(YEAR_PATTERN)];
    const yearMatch = yearMatches.find((match) => (
        match.index > 0
        && normalized.slice(0, match.index).trim()
        && (!technicalMatch || match.index < technicalMatch.index)
    ));

    const cutoffs = [
        yearMatch?.index,
        technicalMatch?.index,
        releaseGroupMatch?.index,
    ].filter(Number.isInteger);
    const cutoff = cutoffs.length ? Math.min(...cutoffs) : normalized.length;
    const title = normalized.slice(0, cutoff)
        .replace(/[\s([{_-]+$/, '')
        .trim();

    return {
        title,
        year: yearMatch ? yearMatch[1] : '',
    };
}

export function validateMetadataQuery(title, year) {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
        return 'Enter a title to search.';
    }
    if (normalizedTitle.length > 120) {
        return 'Title must be 120 characters or fewer.';
    }
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1800 || Number(year) > 2100)) {
        return 'Year must be between 1800 and 2100.';
    }
    return '';
}
