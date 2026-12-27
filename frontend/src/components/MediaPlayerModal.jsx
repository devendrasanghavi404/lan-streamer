import {useCallback, useEffect, useRef, useState} from 'react';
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
    X,
    SkipBack,
    SkipForward,
    SlidersHorizontal
} from 'lucide-react';
import {formatBytes, getFileMeta} from '../utils/fileTypes';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SEEK_STEPS = [2, 3, 5];
const HOLD_SPEEDS = [1, 1.5, 2, 3];
const DOUBLE_TAP_DELAY = 320;
const LONG_PRESS_DELAY = 360;
const CONTROLS_HIDE_DELAY = 2500;
const EMPTY_TRACKS = [];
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
    const controlsTimeoutRef = useRef(null);
    const subtitleInputRef = useRef(null);
    const seekPreviewRef = useRef(null);
    const restoredPathRef = useRef(null);
    const gestureRef = useRef({lastTapAt: 0, lastTapZone: null});
    const keyboardHandlersRef = useRef(null);
    const feedbackTimeoutRef = useRef(null);
    const heldSpeedRef = useRef(null);
    const heldWasPausedRef = useRef(false);
    const [speed, setSpeed] = useState(1);
    const [seekStep, setSeekStep] = useState(() => {
        const stored = Number(localStorage.getItem('lan-streamer:seek-step'));
        return SEEK_STEPS.includes(stored) ? stored : 3;
    });
    const [holdSpeed, setHoldSpeed] = useState(() => {
        const stored = Number(localStorage.getItem('lan-streamer:hold-speed'));
        return HOLD_SPEEDS.includes(stored) ? stored : 2;
    });
    const [ratio, setRatio] = useState('fit');
    const [subUrl, setSubUrl] = useState(null);
    const [subOn, setSubOn] = useState(true);
    const [subtitleTracks, setSubtitleTracks] = useState([]);
    const [activeSubtitle, setActiveSubtitle] = useState(null);
    const [audioTracks, setAudioTracks] = useState([]);
    const [activeAudio, setActiveAudio] = useState(0);
    const [tracksPath, setTracksPath] = useState(null);
    const tracksReady = tracksPath === file.relativePath;
    const currentAudioTracks = tracksReady ? audioTracks : EMPTY_TRACKS;
    const currentSubtitleTracks = tracksReady ? subtitleTracks : EMPTY_TRACKS;
    const activeAudioForFile = currentAudioTracks.some(track => track.index === activeAudio) ? activeAudio : 0;
    const [explicitAudioPath, setExplicitAudioPath] = useState(null);
    const [mediaDuration, setMediaDuration] = useState(0);
    const [seekBase, setSeekBase] = useState(0);
    const [playbackTime, setPlaybackTime] = useState(0);
    const [seekPreview, setSeekPreview] = useState(null);
    const [shouldAutoPlay, setShouldAutoPlay] = useState(true);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const skipSaveOnCleanupRef = useRef(false);
    const [mediaError, setMediaError] = useState('');
    const [copied, setCopied] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [playbackControlsVisible, setPlaybackControlsVisible] = useState(true);
    const [openPlayerMenu, setOpenPlayerMenu] = useState(null);
    const [showAllControls, setShowAllControls] = useState(false);
    const [seekFeedback, setSeekFeedback] = useState('');
    const [subtitlePath, setSubtitlePath] = useState(null);
    const currentSubUrl = subtitlePath === file.relativePath ? subUrl : null;

    const revealPlaybackControls = () => {
        setPlaybackControlsVisible(true);
        window.clearTimeout(controlsTimeoutRef.current);
        if (isPlaying) {
            controlsTimeoutRef.current = window.setTimeout(
                () => setPlaybackControlsVisible(false),
                CONTROLS_HIDE_DELAY
            );
        }
    };

    useEffect(() => {
        window.clearTimeout(controlsTimeoutRef.current);
        if (!isPlaying) return undefined;

        controlsTimeoutRef.current = window.setTimeout(
            () => setPlaybackControlsVisible(false),
            CONTROLS_HIDE_DELAY
        );
        return () => window.clearTimeout(controlsTimeoutRef.current);
    }, [isPlaying]);

    const idx = files.findIndex(item => item.relativePath === file.relativePath);
    const prev = idx > 0 ? files[idx - 1] : null;
    const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null;
    const meta = getFileMeta(file.name, false);
    const isFirefox = typeof navigator !== 'undefined' && /Firefox\//i.test(navigator.userAgent);
    const shouldTranscodeAudio = explicitAudioPath === file.relativePath
        || (isFirefox && currentAudioTracks.length > 0);
    const useCustomControls = shouldTranscodeAudio && mediaDuration > 0;
    const canRenderStream = !isFirefox || tracksReady;
    const streamBaseUrl = `/api/media/stream?path=${encodeURIComponent(file.relativePath)}${
        shouldTranscodeAudio ? `&audioTrack=${activeAudioForFile}` : ''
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
                setTracksPath(file.relativePath);
                if (!data) return;

                const tracks = Array.isArray(data.audio) ? data.audio : [];
                const subtitles = Array.isArray(data.subtitles) ? data.subtitles : [];
                setAudioTracks(tracks);
                setSubtitleTracks(subtitles);
                setActiveAudio(tracks.find(track => track.default)?.index ?? 0);
                if (Number.isFinite(data.duration) && data.duration > 0) {
                    setMediaDuration(data.duration);
                }
                if (isFirefox) {
                    const defaultTrack = tracks.find(track => track.default);
                    if (defaultTrack) setActiveAudio(defaultTrack.index);
                }
                const subtitle = subtitles.find(track => track.extractable && track.default)
                    || subtitles.find(track => track.extractable);

                if (subtitle) {
                    setActiveSubtitle(subtitle.index);
                    setSubUrl(
                        `/api/media/subtitle?path=${encodeURIComponent(file.relativePath)}&track=${subtitle.index}`
                    );
                    setSubtitlePath(file.relativePath);
                    setSubOn(true);
                }
            })
            .catch(error => {
                    if (!cancelled) {
                        console.error('Failed to load media tracks', error);
                        setAudioTracks([]);
                        setSubtitleTracks([]);
                        setActiveAudio(0);
                        setTracksPath(file.relativePath);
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

    useEffect(() => {
        localStorage.setItem('lan-streamer:seek-step', String(seekStep));
    }, [seekStep]);

    useEffect(() => {
        localStorage.setItem('lan-streamer:hold-speed', String(holdSpeed));
    }, [holdSpeed]);

    const loadSub = async event => {
        const fileToLoad = event.target.files?.[0];
        if (!fileToLoad) return;

        const text = await fileToLoad.text();
        const vtt = fileToLoad.name.toLowerCase().endsWith('.srt') ? srtToVtt(text) : text;
        setSubUrl(URL.createObjectURL(new Blob([vtt], {type: 'text/vtt'})));
        setSubtitlePath(file.relativePath);
        setActiveSubtitle('loaded');
        setSubOn(true);
        event.target.value = '';
    };

    const applySubtitleMode = useCallback(() => {
        const video = videoRef.current;
        if (!video?.textTracks) return;
        for (let i = 0; i < video.textTracks.length; i++) {
            video.textTracks[i].mode = subOn ? 'showing' : 'hidden';
        }
    }, [subOn]);

    useEffect(() => {
        applySubtitleMode();
    }, [applySubtitleMode, currentSubUrl]);

    const switchAudio = i => {
        setOpenPlayerMenu(null);
        setExplicitAudioPath(file.relativePath);
        setActiveAudio(i);
        setSeekBase(0);
        setPlaybackTime(0);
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
            const playRequest = video.play();
            playRequest?.catch(error => setMediaError(`Playback failed: ${error.message}`));
        } else {
            video.pause();
        }
    };

    const showSeekFeedback = text => {
        setSeekFeedback(text);
        window.clearTimeout(feedbackTimeoutRef.current);
        feedbackTimeoutRef.current = window.setTimeout(() => setSeekFeedback(''), 900);
    };

    const adjustHeldScrub = seconds => {
        const video = videoRef.current;
        if (!video) return;
        const absoluteTime = seekBase + video.currentTime + seconds;
        if (useCustomControls && absoluteTime < seekBase) {
            seek(seconds);
        } else {
            video.currentTime = Math.max(0, video.currentTime + seconds);
        }
    };

    const stopHeldGesture = () => {
        const gesture = gestureRef.current;
        window.clearTimeout(gesture.holdTimeout);
        window.clearInterval(gesture.holdInterval);
        if (gesture.held && gesture.zone === 'forward') {
            const video = videoRef.current;
            if (video && heldSpeedRef.current !== null) {
                video.playbackRate = heldSpeedRef.current;
                if (heldWasPausedRef.current) video.pause();
            }
            heldSpeedRef.current = null;
            heldWasPausedRef.current = false;
        }
        gesture.held = false;
        gesture.zone = null;
        setSeekFeedback('');
    };

    const beginGesture = (event, zone, allowHold = false) => {
        revealPlaybackControls();
        event.preventDefault();
        event.stopPropagation();
        const gesture = gestureRef.current;
        window.clearTimeout(gesture.holdTimeout);
        window.clearInterval(gesture.holdInterval);
        gesture.zone = zone;
        gesture.held = false;
        if (!allowHold) return;
        gesture.holdTimeout = window.setTimeout(() => {
            gesture.held = true;
            if (zone === 'back') {
                showSeekFeedback('Rewinding');
                adjustHeldScrub(-1);
                gesture.holdInterval = window.setInterval(() => adjustHeldScrub(-1), 450);
            } else {
                const video = videoRef.current;
                if (video) {
                    heldSpeedRef.current = video.playbackRate;
                    heldWasPausedRef.current = video.paused;
                    video.playbackRate = holdSpeed;
                    if (video.paused) {
                        const playRequest = video.play();
                        playRequest?.catch(error => setMediaError(`Playback failed: ${error.message}`));
                    }
                }
                showSeekFeedback(`${holdSpeed}x`);
            }
        }, LONG_PRESS_DELAY);
    };

    const finishGesture = (event, zone) => {
        event.preventDefault();
        event.stopPropagation();
        const gesture = gestureRef.current;
        if (gesture.held) {
            stopHeldGesture();
            gesture.lastTapZone = null;
            gesture.lastTapAt = 0;
            return;
        }

        window.clearTimeout(gesture.holdTimeout);
        const now = Date.now();
        if (gesture.lastTapZone === zone && now - gesture.lastTapAt <= DOUBLE_TAP_DELAY) {
            window.clearTimeout(gesture.tapTimeout);
            gesture.lastTapZone = null;
            gesture.lastTapAt = 0;
            const seconds = zone === 'back' ? -seekStep : seekStep;
            seek(seconds);
            showSeekFeedback(`${seconds > 0 ? '+' : ''}${seconds}s`);
            return;
        }

        gesture.lastTapAt = now;
        gesture.lastTapZone = zone;
        gesture.tapTimeout = window.setTimeout(() => {
            gesture.lastTapZone = null;
            gesture.lastTapAt = 0;
        }, DOUBLE_TAP_DELAY);
    };

    const selectSubtitle = track => {
        setOpenPlayerMenu(null);
        setActiveSubtitle(track ? track.index : null);
        setSubUrl(track
            ? `/api/media/subtitle?path=${encodeURIComponent(file.relativePath)}&track=${track.index}`
            : null);
        setSubtitlePath(file.relativePath);
        setSubOn(Boolean(track));
    };

    const toggleHeldFastForward = () => {
        const video = videoRef.current;
        if (!video || heldSpeedRef.current !== null) return;
        heldSpeedRef.current = video.playbackRate;
        heldWasPausedRef.current = video.paused;
        video.playbackRate = holdSpeed;
        if (video.paused) {
            const playRequest = video.play();
            playRequest?.catch(error => setMediaError(`Playback failed: ${error.message}`));
        }
        showSeekFeedback(`${holdSpeed}x`);
    };

    const restoreHeldFastForward = () => {
        const video = videoRef.current;
        if (video && heldSpeedRef.current !== null) {
            video.playbackRate = heldSpeedRef.current;
            if (heldWasPausedRef.current) video.pause();
        }
        heldSpeedRef.current = null;
        heldWasPausedRef.current = false;
        setSeekFeedback('');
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
        keyboardHandlersRef.current = {seek, toggleHeldFastForward, switchAudio};
    });

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.volume = volume;
        video.muted = isMuted;
        video.playbackRate = speed;
    }, [isMuted, speed, streamUrl, volume]);

    useEffect(() => {
        const onKey = event => {
            const target = event.target;
            if (event.key === 'Escape') {
                if (openPlayerMenu) {
                    setOpenPlayerMenu(null);
                    return;
                }
                if (openPlayerMenu) return;
                if (event.key === ' ' && target instanceof Element && target.closest('button')) return;
                onClose();
                return;
            }
            if (target instanceof Element && (
                target.closest('input, select, textarea, [contenteditable="true"], [role="menu"], [data-player-menu]')
            )) return;
            if (event.altKey && event.key === 'ArrowLeft' && prev) onSelect(prev);
            if (event.altKey && event.key === 'ArrowRight' && next) onSelect(next);
            if (event.key === ' ' || event.key.toLowerCase() === 'k') {
                event.preventDefault();
                togglePlayback();
            } else if (event.key === 'ArrowLeft' && !event.altKey) {
                event.preventDefault();
                keyboardHandlersRef.current.seek(-seekStep);
                showSeekFeedback(`-${seekStep}s`);
            } else if (event.key === 'ArrowRight' && !event.altKey) {
                event.preventDefault();
                keyboardHandlersRef.current.seek(seekStep);
                showSeekFeedback(`+${seekStep}s`);
            } else if (event.key.toLowerCase() === 'l' && !event.repeat) {
                keyboardHandlersRef.current.toggleHeldFastForward();
            } else if (event.key.toLowerCase() === 'c') {
                setSubOn(enabled => !enabled);
            } else if (event.key.toLowerCase() === 'a' && currentAudioTracks.length > 1) {
                const current = currentAudioTracks.findIndex(track => track.index === activeAudio);
                keyboardHandlersRef.current.switchAudio(currentAudioTracks[(current + 1) % currentAudioTracks.length].index);
            }
        };
        const onKeyUp = event => {
            if (event.key.toLowerCase() === 'l') restoreHeldFastForward();
        };
        const onBlur = () => restoreHeldFastForward();

        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onBlur);
        };
    }, [activeAudio, currentAudioTracks, onClose, onSelect, openPlayerMenu, prev, next, seekStep]);

    useEffect(() => () => {
        const gesture = gestureRef.current;
        window.clearTimeout(gesture.holdTimeout);
        window.clearTimeout(gesture.tapTimeout);
        window.clearInterval(gesture.holdInterval);
        if (gesture.held && gesture.zone === 'forward' && videoRef.current && heldSpeedRef.current !== null) {
            videoRef.current.playbackRate = heldSpeedRef.current;
            if (heldWasPausedRef.current) videoRef.current.pause();
        }
        window.clearTimeout(feedbackTimeoutRef.current);
    }, []);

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
        <div className="modal-backdrop media-player-backdrop">
            <div className={`modal-box media-player-modal${meta.type === 'video' ? ' video-player-modal' : ''}`}>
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
                            <div className={`video-stage${!useCustomControls && canRenderStream ? ' native-controls' : ''}`} onPointerMove={revealPlaybackControls}>
                                <video
                                    ref={videoRef}
                                    key={streamUrl}
                                    src={canRenderStream ? streamUrl : undefined}
                                    controls={!useCustomControls && canRenderStream}
                                    autoPlay={shouldAutoPlay && canRenderStream}
                                    onPlay={() => {
                                        setShouldAutoPlay(true);
                                        setIsPlaying(true);
                                    }}
                                    onPause={() => {
                                        setShouldAutoPlay(false);
                                        setIsPlaying(false);
                                        setPlaybackControlsVisible(true);
                                    }}
                                    onTimeUpdate={event => {
                                        setPlaybackTime(seekBase + event.currentTarget.currentTime);
                                    }}
                                    onEnded={() => {
                                        setPlaybackTime(mediaDuration || seekBase + (videoRef.current?.currentTime || 0));
                                        setShouldAutoPlay(false);
                                        setIsPlaying(false);
                                        setPlaybackControlsVisible(true);
                                    }}
                                    onVolumeChange={event => {
                                        setVolume(event.currentTarget.volume);
                                        setIsMuted(event.currentTarget.muted);
                                    }}
                                    onError={() => setMediaError('Playback failed — try another audio track or open in VLC.')}
                                    className="media-video"
                                    style={ratioStyle}
                                >
                                    {currentSubUrl && (
                                        <track
                                            key={currentSubUrl}
                                            kind="subtitles"
                                            src={currentSubUrl}
                                            label={activeSubtitle === 'loaded'
                                                ? 'Loaded subtitle file'
                                                : currentSubtitleTracks.find(track => track.index === activeSubtitle)?.title || 'Subtitle'}
                                            srcLang={currentSubtitleTracks.find(track => track.index === activeSubtitle)?.language}
                                            default
                                            onLoad={applySubtitleMode}
                                            onError={() => {
                                                setSubOn(false);
                                                setMediaError('This subtitle track could not be decoded. Try a text-based track or load a .srt / .vtt file.');
                                            }}
                                        />
                                    )}
                                </video>
                                <div className="gesture-layer" aria-label="Video gestures">
                                    <button
                                        type="button"
                                        className="gesture-zone gesture-zone-left"
                                        aria-label={`Double tap to seek back ${seekStep} seconds; hold to rewind`}
                                        onPointerDown={event => beginGesture(event, 'back')}
                                        onPointerUp={event => finishGesture(event, 'back')}
                                        onPointerCancel={stopHeldGesture}
                                        onContextMenu={event => event.preventDefault()}
                                        onDoubleClick={event => event.preventDefault()}
                                    />
                                    <button
                                        type="button"
                                        className="gesture-zone gesture-hold-zone gesture-hold-zone-left"
                                        aria-label="Hold to rewind"
                                        onPointerDown={event => beginGesture(event, 'back', true)}
                                        onPointerUp={event => finishGesture(event, 'back')}
                                        onPointerCancel={stopHeldGesture}
                                        onContextMenu={event => event.preventDefault()}
                                        onDoubleClick={event => event.preventDefault()}
                                    />
                                    <button
                                        type="button"
                                        className="gesture-zone gesture-zone-right"
                                        aria-label={`Double tap to seek forward ${seekStep} seconds; hold for ${holdSpeed}x`}
                                        onPointerDown={event => beginGesture(event, 'forward')}
                                        onPointerUp={event => finishGesture(event, 'forward')}
                                        onPointerCancel={stopHeldGesture}
                                        onContextMenu={event => event.preventDefault()}
                                        onDoubleClick={event => event.preventDefault()}
                                    />
                                    <button
                                        type="button"
                                        className="gesture-zone gesture-hold-zone gesture-hold-zone-right"
                                        aria-label={`Hold for ${holdSpeed}x fast-forward`}
                                        onPointerDown={event => beginGesture(event, 'forward', true)}
                                        onPointerUp={event => finishGesture(event, 'forward')}
                                        onPointerCancel={stopHeldGesture}
                                        onContextMenu={event => event.preventDefault()}
                                        onDoubleClick={event => event.preventDefault()}
                                    />
                                    <button
                                        type="button"
                                        className={`center-play-toggle${playbackControlsVisible ? '' : ' center-play-toggle-hidden'}`}
                                        onClick={event => {
                                            event.stopPropagation();
                                            togglePlayback();
                                        }}
                                        aria-label={isPlaying ? 'Pause' : 'Play'}
                                        title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
                                        aria-hidden={!playbackControlsVisible && isPlaying}
                                        tabIndex={!playbackControlsVisible && isPlaying ? -1 : 0}
                                    >
                                        {isPlaying ? <Pause size={28}/> : <Play size={28}/>}
                                    </button>
                                    {seekFeedback && (
                                        <div className="gesture-feedback" aria-live="polite">{seekFeedback}</div>
                                    )}
                                </div>
                            </div>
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
                            <div className={`vlc-bar${showAllControls ? ' expanded' : ''}`}>
                                <div className="vlc-quick">
                                    <button type="button" onClick={() => onSelect(prev)} disabled={!prev} aria-label="Previous file">
                                        <SkipBack size={18}/>
                                    </button>
                                    <button type="button" onClick={() => seek(-10)} aria-label="Back 10 seconds">-10s</button>
                                    <button type="button" onClick={() => seek(10)} aria-label="Forward 10 seconds">+10s</button>
                                    <button type="button" onClick={() => onSelect(next)} disabled={!next} aria-label="Next file">
                                        <SkipForward size={18}/>
                                    </button>
                                    <button
                                        type="button"
                                        className={showAllControls ? 'on' : ''}
                                        aria-label="More controls"
                                        aria-expanded={showAllControls}
                                        onClick={() => {
                                            setShowAllControls(value => !value);
                                            setOpenPlayerMenu(null);
                                        }}
                                    >
                                        <SlidersHorizontal size={18}/>
                                    </button>
                                </div>
                                <div className="vlc-grp vlc-seek">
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
                                    {currentAudioTracks.length > 0 && (
                                        <select
                                            value={activeAudioForFile}
                                            onChange={event => switchAudio(+event.target.value)}
                                            title="Audio Track"
                                        >
                                            {currentAudioTracks.map(track => (
                                                <option key={track.index} value={track.index}>
                                                    {track.title || `Track ${track.index + 1}`}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                    <button
                                        className={subOn && currentSubUrl ? 'on' : ''}
                                        onClick={() => setSubOn(enabled => !enabled)}
                                        disabled={!currentSubUrl}
                                        title="Toggle Subtitles"
                                    >
                                        <Subtitles size={14}/> {subOn ? 'CC On' : 'CC Off'}
                                    </button>
                                    <button onClick={() => subtitleInputRef.current?.click()} title="Load .srt / .vtt">
                                        <Upload size={14}/> Sub
                                    </button>
                                    <button
                                        className={openPlayerMenu === 'tracks' ? 'on' : ''}
                                        aria-expanded={openPlayerMenu === 'tracks'}
                                        aria-controls="player-tracks-menu"
                                        onClick={() => setOpenPlayerMenu(menu => menu === 'tracks' ? null : 'tracks')}
                                    >
                                        Tracks
                                    </button>
                                    <button
                                        className={`vlc-options${openPlayerMenu === 'options' ? ' on' : ''}`}
                                        aria-expanded={openPlayerMenu === 'options'}
                                        aria-controls="player-options-menu"
                                        onClick={() => setOpenPlayerMenu(menu => menu === 'options' ? null : 'options')}
                                    >
                                        Options
                                    </button>
                                    <input
                                        ref={subtitleInputRef}
                                        type="file"
                                        accept=".srt,.vtt"
                                        hidden
                                        onChange={loadSub}
                                    />
                                </div>
                                {openPlayerMenu === 'tracks' && (
                                    <div className="player-popover" id="player-tracks-menu" data-player-menu role="menu">
                                        <strong>Captions</strong>
                                        <button
                                            role="menuitemradio"
                                            aria-checked={activeSubtitle === null}
                                            className={activeSubtitle === null ? 'selected' : ''}
                                            onClick={() => selectSubtitle(null)}
                                        >
                                            Off
                                        </button>
                                        {currentSubtitleTracks.length === 0 && (
                                            <span className="track-empty">
                                                {tracksReady ? 'No embedded caption tracks' : 'Loading caption tracks…'}
                                            </span>
                                        )}
                                        {currentSubtitleTracks.map(track => (
                                            <button
                                                key={`subtitle-${track.index}`}
                                                role="menuitemradio"
                                                aria-checked={activeSubtitle === track.index}
                                                disabled={!track.extractable}
                                                className={activeSubtitle === track.index ? 'selected' : ''}
                                                title={track.extractable ? '' : 'This bitmap subtitle cannot be rendered as text'}
                                                onClick={() => selectSubtitle(track)}
                                            >
                                                <span>{track.title || `Subtitle ${track.index + 1}`}</span>
                                                <small>
                                                    {track.language || 'und'} · {track.codec || 'unknown'} · #{track.index}
                                                    {!track.extractable ? ' · Unsupported bitmap' : ''}
                                                </small>
                                            </button>
                                        ))}
                                        {activeSubtitle === 'loaded' && (
                                            <button role="menuitemradio" aria-checked="true" className="selected">
                                                Loaded subtitle file
                                            </button>
                                        )}
                                        <strong>Audio Tracks</strong>
                                        {currentAudioTracks.length === 0 && (
                                            <span className="track-empty">
                                                {tracksReady ? 'No embedded audio tracks' : 'Loading audio tracks…'}
                                            </span>
                                        )}
                                        {currentAudioTracks.map(track => (
                                            <button
                                                key={`audio-${track.index}`}
                                                role="menuitemradio"
                                                aria-checked={activeAudio === track.index}
                                                className={activeAudio === track.index ? 'selected' : ''}
                                                onClick={() => switchAudio(track.index)}
                                            >
                                                <span>{track.title || `Audio ${track.index + 1}`}</span>
                                                <small>
                                                    {track.language || 'und'} · {track.codec || 'unknown'} · #{track.index}
                                                    {track.channels ? ` · ${track.channels}ch` : ''}
                                                </small>
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {openPlayerMenu === 'options' && (
                                    <div className="player-popover player-options" id="player-options-menu" data-player-menu>
                                        <strong>Player Options</strong>
                                        <label>
                                            Double-tap seek
                                            <select aria-label="Double-tap seek step" value={seekStep} onChange={event => setSeekStep(Number(event.target.value))}>
                                                {SEEK_STEPS.map(value => <option key={value} value={value}>{value}s</option>)}
                                            </select>
                                        </label>
                                        <label>
                                            Hold fast-forward
                                            <select aria-label="Hold fast-forward speed" value={holdSpeed} onChange={event => setHoldSpeed(Number(event.target.value))}>
                                                {HOLD_SPEEDS.map(value => <option key={value} value={value}>{value}x</option>)}
                                            </select>
                                        </label>
                                        <small>Space / K play · ← / → seek · hold L fast-forward · C captions · A audio</small>
                                    </div>
                                )}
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
