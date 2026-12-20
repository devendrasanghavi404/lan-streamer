import {useEffect, useRef, useState} from 'react';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    Copy,
    Download,
    ExternalLink,
    File,
    Music,
    Subtitles,
    Upload,
    X
} from 'lucide-react';
import {formatBytes, getFileMeta} from '../utils/fileTypes';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const RATIOS = [
    {id: 'fit', label: 'Fit', style: {objectFit: 'contain'}},
    {id: 'crop', label: 'Crop', style: {objectFit: 'cover'}},
    {id: 'stretch', label: 'Stretch', style: {objectFit: 'fill'}},
    {id: '16/9', label: '16:9', style: {aspectRatio: '16/9', objectFit: 'cover'}},
    {id: '4/3', label: '4:3', style: {aspectRatio: '4/3', objectFit: 'cover'}},
    {id: '21/9', label: '21:9', style: {aspectRatio: '21/9', objectFit: 'cover'}}
];

function srtToVtt(text) {
    return `WEBVTT\n\n${text.replace(/\r+/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
}

function revokeObjectUrl(url) {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
}

export default function MediaPlayerModal({file, files, onClose, onSelect}) {
    const videoRef = useRef(null);
    const subtitleInputRef = useRef(null);
    const [speed, setSpeed] = useState(1);
    const [ratio, setRatio] = useState('fit');
    const [subUrl, setSubUrl] = useState(null);
    const [subOn, setSubOn] = useState(true);
    const [audioTracks, setAudioTracks] = useState([]);
    const [activeAudio, setActiveAudio] = useState(0);
    const [muted, setMuted] = useState(false);
    const [mediaError, setMediaError] = useState('');
    const [copied, setCopied] = useState(false);

    const idx = files.findIndex(item => item.relativePath === file.relativePath);
    const prev = idx > 0 ? files[idx - 1] : null;
    const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null;
    const meta = getFileMeta(file.name, false);
    const streamUrl = `/api/media/stream?path=${encodeURIComponent(file.relativePath)}${
        activeAudio > 0 ? `&audioTrack=${activeAudio}` : ''
    }`;
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    const ratioStyle = RATIOS.find(item => item.id === ratio)?.style || {};

    useEffect(() => {
        setSpeed(1);
        setRatio('fit');
        setSubOn(true);
        setActiveAudio(0);
        setMuted(false);
        setMediaError('');
        setSubUrl(url => {
            revokeObjectUrl(url);
            return null;
        });
        setAudioTracks([]);
    }, [file.relativePath]);

    useEffect(() => {
        if (meta.type !== 'video') return undefined;

        let cancelled = false;
        const tracksUrl = `/api/media/tracks?path=${encodeURIComponent(file.relativePath)}`;

        fetch(tracksUrl, {credentials: 'include'})
            .then(response => {
                if (!response.ok) {
                    throw new Error(`Track request failed with status ${response.status}`);
                }
                return response.json();
            })
            .then(data => {
                if (!data || cancelled) return;

                setAudioTracks(Array.isArray(data.audio) ? data.audio : []);
                const subtitle = (Array.isArray(data.subtitles) ? data.subtitles : [])
                    .find(track => track.extractable);

                if (subtitle) {
                    setSubUrl(
                        `/api/media/subtitle?path=${encodeURIComponent(file.relativePath)}&track=${subtitle.index}`
                    );
                    setSubOn(true);
                }
            })
            .catch(error => {
                if (!cancelled) console.error('Failed to load media tracks', error);
            });

        return () => {
            cancelled = true;
        };
    }, [file.relativePath, meta.type]);

    const seek = seconds => {
        if (videoRef.current) {
            videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime + seconds);
        }
    };

    const changeSpeed = value => {
        setSpeed(value);
        if (videoRef.current) videoRef.current.playbackRate = value;
    };

    const loadSub = async event => {
        const fileToLoad = event.target.files?.[0];
        if (!fileToLoad) return;

        const text = await fileToLoad.text();
        const vtt = fileToLoad.name.toLowerCase().endsWith('.srt') ? srtToVtt(text) : text;
        setSubUrl(url => {
            revokeObjectUrl(url);
            return URL.createObjectURL(new Blob([vtt], {type: 'text/vtt'}));
        });
        setSubOn(true);
        event.target.value = '';
    };

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !video.textTracks?.length) return;

        for (let i = 0; i < video.textTracks.length; i++) {
            video.textTracks[i].mode = subOn ? 'showing' : 'hidden';
        }
    }, [subOn, subUrl]);

    const switchAudio = i => {
        setActiveAudio(i);
        setSubUrl(null);
    };

    useEffect(() => {
        const onKey = event => {
            if (event.key === 'Escape') onClose();
            if (event.altKey && event.key === 'ArrowLeft' && prev) onSelect(prev);
            if (event.altKey && event.key === 'ArrowRight' && next) onSelect(next);
        };

        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, onSelect, prev, next]);

    const getVlcUrl = async () => {
        const response = await fetch('/api/auth/status', {credentials: 'include'})
            .then(result => result.json())
            .catch(() => ({}));
        return `${window.location.origin}${streamUrl}${response.token ? `&token=${encodeURIComponent(response.token)}` : ''}`;
    };

    const openM3u = async () => {
        const url = await getVlcUrl();
        const blob = new Blob([`#EXTM3U\n#EXTINF:-1,${file.name}\n${url}\n`], {type: 'audio/x-mpegurl'});
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${file.name}.m3u`;
        link.click();
        URL.revokeObjectURL(link.href);
    };

    const copyUrl = async () => {
        const url = await getVlcUrl();
        navigator.clipboard?.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div className="modal-backdrop" onClick={onClose}>
            <div className="modal-box" onClick={event => event.stopPropagation()}>
                <div className="modal-head">
                    <div className="modal-title" title={file.name}>
                        {file.name}
                        <span className="modal-sub"> ({formatBytes(file.sizeBytes)})</span>
                    </div>
                    <div className="modal-actions">
                        {(meta.type === 'video' || meta.type === 'audio') && (
                            <>
                                <button className="icon-btn" onClick={copyUrl} title="Copy Stream URL for VLC">
                                    {copied ? <Check size={16}/> : <Copy size={16}/>}
                                </button>
                                <button className="icon-btn" onClick={openM3u} title="Download .m3u playlist for VLC">
                                    <ExternalLink size={16}/>
                                </button>
                            </>
                        )}
                        <a className="icon-btn" href={streamUrl} download={file.name} title="Download">
                            <Download size={16}/>
                        </a>
                        <button className="icon-btn" onClick={onClose} title="Close (Esc)">
                            <X size={16}/>
                        </button>
                    </div>
                </div>

                <div className="modal-body">
                    {prev && (
                        <button className="nav-arrow left" onClick={() => onSelect(prev)} title="Previous (Alt+←)">
                            <ChevronLeft size={24}/>
                        </button>
                    )}

                    {meta.type === 'video' && (
                        <div className="media-wrap">
                            <video
                                ref={videoRef}
                                key={streamUrl}
                                src={streamUrl}
                                controls
                                autoPlay
                                muted={muted}
                                onVolumeChange={() => {
                                    if (videoRef.current) setMuted(videoRef.current.muted);
                                }}
                                onError={() => setMediaError('Playback failed — try another audio track or open in VLC.')}
                                className="media-video"
                                style={ratioStyle}
                            >
                                {subUrl && <track kind="subtitles" src={subUrl} label="Loaded" default/>}
                            </video>
                            {mediaError && <div className="error-banner" role="alert">{mediaError}</div>}
                            <div className="vlc-bar">
                                <div className="vlc-grp">
                                    {[-20, -10, -5, 5, 10, 20].map(seconds => (
                                        <button key={seconds} onClick={() => seek(seconds)}>
                                            {seconds > 0 ? `+${seconds}s` : `${seconds}s`}
                                        </button>
                                    ))}
                                </div>
                                <div className="vlc-grp">
                                    <select value={speed} onChange={event => changeSpeed(+event.target.value)} title="Speed">
                                        {SPEEDS.map(value => (
                                            <option key={value} value={value}>{value}x</option>
                                        ))}
                                    </select>
                                    <select
                                        value={ratio}
                                        onChange={event => setRatio(event.target.value)}
                                        title="Aspect / Crop"
                                    >
                                        {RATIOS.map(item => (
                                            <option key={item.id} value={item.id}>{item.label}</option>
                                        ))}
                                    </select>
                                    {audioTracks.length > 0 && (
                                        <select
                                            value={activeAudio}
                                            onChange={event => switchAudio(+event.target.value)}
                                            title="Audio Track"
                                        >
                                            {audioTracks.map(track => (
                                                <option key={track.index} value={track.index}>
                                                    {track.title || `Track ${track.index + 1}`}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                    <button
                                        className={subOn && subUrl ? 'on' : ''}
                                        onClick={() => setSubOn(enabled => !enabled)}
                                        disabled={!subUrl}
                                        title="Toggle Subtitles"
                                    >
                                        <Subtitles size={14}/> {subOn ? 'CC On' : 'CC Off'}
                                    </button>
                                    <button onClick={() => subtitleInputRef.current?.click()} title="Load .srt / .vtt">
                                        <Upload size={14}/> Sub
                                    </button>
                                    <input
                                        ref={subtitleInputRef}
                                        type="file"
                                        accept=".srt,.vtt"
                                        hidden
                                        onChange={loadSub}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {meta.type === 'audio' && (
                        <div className="audio-wrap">
                            <Music size={64} color="#8b5cf6"/>
                            <audio key={streamUrl} src={streamUrl} controls autoPlay className="media-audio"/>
                        </div>
                    )}
                    {meta.type === 'image' && <img src={streamUrl} alt={file.name} className="media-img"/>}
                    {isPdf && <iframe src={streamUrl} title={file.name} className="media-pdf"/>}
                    {!['video', 'audio', 'image'].includes(meta.type) && !isPdf && (
                        <div className="audio-wrap">
                            <File size={56} color="#94a3b8"/>
                            <p>No preview for {meta.label}.</p>
                            <a
                                className="primary-btn"
                                style={{width: 'auto', padding: '8px 16px', textDecoration: 'none'}}
                                href={streamUrl}
                                download={file.name}
                            >
                                Download
                            </a>
                        </div>
                    )}

                    {next && (
                        <button className="nav-arrow right" onClick={() => onSelect(next)} title="Next (Alt+→)">
                            <ChevronRight size={24}/>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
