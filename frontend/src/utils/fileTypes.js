import {File, FileArchive, FileCode, FileText, Film, Folder, Image, Music} from 'lucide-react';

const EXT_MAP = {
    video: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v'],
    audio: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'],
    image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'],
    doc: ['pdf', 'txt', 'md', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz'],
    code: ['js', 'jsx', 'java', 'py', 'html', 'css', 'json', 'xml', 'properties'],
};

export function getFileMeta(name, isDir) {
    if (isDir) return {type: 'folder', label: 'Folder', Icon: Folder, color: '#f59e0b'};
    const ext=name.includes('.')?name.split('.').pop().toLowerCase():'';
    if (EXT_MAP.video.includes(ext)) return {type: 'video', label: ext.toUpperCase(), Icon: Film, color: '#ec4899'};
    if (EXT_MAP.audio.includes(ext)) return {type: 'audio', label: ext.toUpperCase(), Icon: Music, color: '#8b5cf6'};
    if (EXT_MAP.image.includes(ext)) return {type: 'image', label: ext.toUpperCase(), Icon: Image, color: '#10b981'};
    if (EXT_MAP.doc.includes(ext)) return {type: 'doc', label: ext.toUpperCase(), Icon: FileText, color: '#3b82f6'};
    if (EXT_MAP.archive.includes(ext)) return {
        type: 'archive',
        label: ext.toUpperCase(),
        Icon: FileArchive,
        color: '#f97316'
    };
    if (EXT_MAP.code.includes(ext)) return {type: 'code', label: ext.toUpperCase(), Icon: FileCode, color: '#06b6d4'};
    return {type: 'other', label: ext ? ext.toUpperCase() : 'FILE', Icon: File, color: '#94a3b8'};
}

export function formatBytes(bytes) {
    if (bytes == null || bytes === 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}