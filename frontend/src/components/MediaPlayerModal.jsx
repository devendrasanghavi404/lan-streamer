import {useEffect, useRef, useState} from 'react';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    Copy,
    Download,
    ExternalLink,
    File,
    Maximize,
    Music,
    Pause,
    Play,
    Subtitles,
    Upload,
    Volume2,
    VolumeX,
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

function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const totalSeconds = Math.floor(seconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainder = totalSeconds % 60;
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
        : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export default function MediaPlayerModal({file, files, onClose, onSelect}) {
    const videoRef = useRef(null);
    const mediaWrapRef = useRef(null);
    const subtitleInputRef = useRef(null);
    const seekPreviewRef = useRef(null);
    const restoredPathRef = useRef(null);
    const [speed, setSpeed] = useState(1);
    const [ratio, setRatio] = useState('fit');
    const [subUrl, setSubUrl] = useState(null);
    const [subOn, setSubOn] = useState(true);
    const [audioTracks, setAudioTracks] = useState([]);
    const [tracksReady, setTracksReady] = useState(false);
    const [mediaDuration, setMediaDuration] = useState(0);
    const [activeAudio, setActiveAudio] = useState(0);
    const [seekBase, setSeekBase] = useState(0);
    const [playbackTime, setPlaybackTime] = useState(0);
    const [seekPreview, setSeekPreview] = useState(null);
    const [shouldAutoPlay, setShouldAutoPlay] = useState(true);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const skipSaveOnCleanupRef = useRef(false);
    const [mediaError, setMediaError] = useState('');
    const [copied, setCopied] = useState(false);

    const idx = files.findIndex(item => item.relativePath === file.relativePath);
    const prev = idx > 0 ? files[idx - 1] : null;
    const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null;
    const meta = getFileMeta(file.name, false);
    const isFirefox = typeof navigator !== 'undefined' && /Firefox\//i.test(navigator.userAgent);
    const shouldTranscodeAudio = activeAudio > 0 || (isFirefox && audioTracks.length > 0);
    const useCustomControls = shouldTranscodeAudio && mediaDuration > 0;
    const canRenderStream = !isFirefox || tracksReady;
    const streamBaseUrl = `/api/media/stream?path=${encodeURIComponent(file.relativePath)}${
        shouldTranscodeAudio ? `&audioTrack=${activeAudio}` : ''
    }`;
    const streamUrl = `${streamBaseUrl}${
        shouldTranscodeAudio && seekBase > 0 ? `&start=${seekBase.toFixed(3)}` : ''
    }`;
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    const ratioStyle = RATIOS.find(item => item.id === ratio)?.style || {};

    useEffect(() => () => revokeObjectUrl(subUrl), [subUrl]);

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
                if (cancelled) return;
                setTracksReady(true);
                if (!data) return;

                const tracks = Array.isArray(data.audio) ? data.audio : [];
                setAudioTracks(tracks);
                if (Number.isFinite(data.duration) && data.duration > 0) {
                    setMediaDuration(data.duration);
                }
                if (isFirefox) {
                    const defaultTrack = tracks.find(track => track.default);
                    if (defaultTrack) setActiveAudio(defaultTrack.index);
                }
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
                    if (!cancelled) {
                        console.error('Failed to load media tracks', error);
                        setTracksReady(true);
                    }
            });

        return () => {
            cancelled = true;
        };
    }, [file.relativePath, isFirefox, meta.type]);

    useEffect(() => {
        if (meta.type !== 'video') return undefined;
        if (isFirefox && !tracksReady) return undefined;

        const video = videoRef.current;
        if (!video) return undefined;

        const storageKey = `lan-streamer:pos:${file.relativePath}`;
        const savePosition = () => {
            const position = seekBase + video.currentTime;
            if (Number.isFinite(position) && position > 1) {
                localStorage.setItem(storageKey, String(Math.floor(position)));
            }
        };
        const restorePosition = () => {
            if (restoredPathRef.current === file.relativePath) return;
            restoredPathRef.current = file.relativePath;
            const savedPosition = Number(localStorage.getItem(storageKey));
            if (
                Number.isFinite(savedPosition) &&
                savedPosition > 5 &&
                Number.isFinite(mediaDuration || video.duration) &&
                savedPosition < (mediaDuration || video.duration) - 10
            ) {
                if (useCustomControls) {
                    setSeekBase(savedPosition);
                    setPlaybackTime(savedPosition);
                } else {
                    video.currentTime = savedPosition;
                }
            }
        };
        const clearPosition = () => localStorage.removeItem(storageKey);

        const interval = window.setInterval(savePosition, 5000);
        video.addEventListener('loadedmetadata', restorePosition);
        if (video.readyState >= 1) restorePosition();
        video.addEventListener('pause', savePosition);
        video.addEventListener('ended', clearPosition);
        window.addEventListener('beforeunload', savePosition);

        return () => {
            if (skipSaveOnCleanupRef.current) {
                skipSaveOnCleanupRef.current = false;
            } else {
                savePosition();
            }
            window.clearInterval(interval);
            video.removeEventListener('loadedmetadata', restorePosition);
            video.removeEventListener('pause', savePosition);
            video.removeEventListener('ended', clearPosition);
            window.removeEventListener('beforeunload', savePosition);
        };
    }, [file.relativePath, isFirefox, mediaDuration, meta.type, seekBase, streamUrl, tracksReady, useCustomControls]);

    const seek = seconds => {
        if (useCustomControls) {
            const target = Math.max(0, Math.min(mediaDuration, playbackTime + seconds));
            seekPreviewRef.current = target;
            setSeekPreview(target);
            commitSeek();
            return;
        }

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
        setSubUrl(URL.createObjectURL(new Blob([vtt], {type: 'text/vtt'})));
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
        setSeekBase(0);
        setPlaybackTime(0);
        setSubUrl(null);
    };

    const commitSeek = () => {
        const target = seekPreviewRef.current;
        if (!Number.isFinite(target)) return;

        const seekTarget = Math.min(Math.max(0, target), Math.max(0, mediaDuration - 0.1));
        const video = videoRef.current;
        setShouldAutoPlay(video ? !video.paused : true);
        setSeekBase(seekTarget);
        setPlaybackTime(seekTarget);
        setSeekPreview(null);
        seekPreviewRef.current = null;
        skipSaveOnCleanupRef.current = seekTarget !== seekBase;
        localStorage.setItem(`lan-streamer:pos:${file.relativePath}`, String(Math.floor(seekTarget)));
    };

    const togglePlayback = () => {
        const video = videoRef.current;
        if (!video) return;

        if (video.paused) {
            video.play().catch(error => setMediaError(`Playback failed: ${error.message}`));
        } else {
            video.pause();
        }
    };

    const setVideoVolume = value => {
        const nextVolume = Number(value);
        setVolume(nextVolume);
        setIsMuted(nextVolume === 0);
        if (videoRef.current) {
            videoRef.current.volume = nextVolume;
            videoRef.current.muted = nextVolume === 0;
        }
    };

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.volume = volume;
        video.muted = isMuted;
        video.playbackRate = speed;
    }, [isMuted, speed, streamUrl, volume]);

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
        const response = await fetch('/api/auth/media-grant', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            credentials: 'include',
            body: JSON.stringify({path: file.relativePath})
        });
        if (!response.ok) {
            throw new Error(`Unable to create a stream link (HTTP ${response.status}).`);
        }
        const {grant} = await response.json();
        return `${window.location.origin}${streamBaseUrl}&grant=${encodeURIComponent(grant)}`;
    };

    const openM3u = async () => {
        try {
            const url = await getVlcUrl();
            const blob = new Blob([`#EXTM3U\n#EXTINF:-1,${file.name}\n${url}\n`], {type: 'audio/x-mpegurl'});
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `${file.name}.m3u`;
            link.click();
            URL.revokeObjectURL(link.href);
        } catch (error) {
            setMediaError(error.message);
        }
    };

    const copyUrl = async () => {
        try {
            const url = await getVlcUrl();
            await navigator.clipboard?.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch (error) {
            setMediaError(error.message);
        }
    };

    return (
        <div className="modal-backdrop">
            <div className="modal-box">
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
                        <a className="icon-btn" href={streamBaseUrl} download={file.name} title="Download">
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
                        <div className="media-wrap" ref={mediaWrapRef}>
                            <video
                                ref={videoRef}
                                key={streamUrl}
                                src={canRenderStream ? streamUrl : undefined}
                                controls={!useCustomControls && canRenderStream}
                                autoPlay={shouldAutoPlay && canRenderStream}
                                onPlay={() => setShouldAutoPlay(true)}
                                onPause={() => setShouldAutoPlay(false)}
                                onTimeUpdate={event => {
                                    setPlaybackTime(seekBase + event.currentTarget.currentTime);
                                }}
                                onEnded={() => {
                                    setPlaybackTime(mediaDuration || seekBase + (videoRef.current?.currentTime || 0));
                                    setShouldAutoPlay(false);
                                }}
                                onVolumeChange={event => {
                                    setVolume(event.currentTarget.volume);
                                    setIsMuted(event.currentTarget.muted);
                                }}
                                onError={() => setMediaError('Playback failed — try another audio track or open in VLC.')}
                                className="media-video"
                                style={ratioStyle}
                            >
                                {subUrl && <track kind="subtitles" src={subUrl} label="Loaded" default/>}
                            </video>
                            {useCustomControls && (
                                <div className="custom-video-controls">
                                    <button
                                        type="button"
                                        onClick={togglePlayback}
                                        aria-label={shouldAutoPlay ? 'Pause' : 'Play'}
                                        title={shouldAutoPlay ? 'Pause' : 'Play'}
                                    >
                                        {shouldAutoPlay ? <Pause size={16}/> : <Play size={16}/>}
                                    </button>
                                    <span className="video-time">{formatTime(seekPreview ?? playbackTime)}</span>
                                    <input
                                        className="video-seek"
                                        type="range"
                                        min="0"
                                        max={mediaDuration}
                                        step="1"
                                        value={Math.min(mediaDuration, seekPreview ?? playbackTime)}
                                        aria-label="Seek"
                                        onChange={event => {
                                            const value = Number(event.target.value);
                                            seekPreviewRef.current = value;
                                            setSeekPreview(value);
                                        }}
                                        onPointerUp={commitSeek}
                                        onKeyUp={commitSeek}
                                        onBlur={commitSeek}
                                    />
                                    <span className="video-time">/ {formatTime(mediaDuration)}</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (isMuted || volume === 0) {
                                                if (volume === 0) setVideoVolume(1);
                                                else setIsMuted(false);
                                            } else {
                                                setIsMuted(true);
                                            }
                                        }}
                                        aria-label={isMuted ? 'Unmute' : 'Mute'}
                                        title={isMuted ? 'Unmute' : 'Mute'}
                                    >
                                        {isMuted || volume === 0 ? <VolumeX size={16}/> : <Volume2 size={16}/>}
                                    </button>
                                    <input
                                        className="video-volume"
                                        type="range"
                                        min="0"
                                        max="1"
                                        step="0.05"
                                        value={isMuted ? 0 : volume}
                                        aria-label="Volume"
                                        onChange={event => setVideoVolume(event.target.value)}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const container = mediaWrapRef.current;
                                            if (document.fullscreenElement) {
                                                document.exitFullscreen();
                                            } else {
                                                container?.requestFullscreen();
                                            }
                                        }}
                                        aria-label="Toggle fullscreen"
                                        title="Fullscreen"
                                    >
                                        <Maximize size={16}/>
                                    </button>
                                </div>
                            )}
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
