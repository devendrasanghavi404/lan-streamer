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
const RATIOS = [{id: 'fit', l: 'Fit', s: {objectFit: 'contain'}}, {
    id: 'crop',
    l: 'Crop',
    s: {objectFit: 'cover'}
}, {id: 'stretch', l: 'Stretch', s: {objectFit: 'fill'}}, {
    id: '16/9',
    l: '16:9',
    s: {aspectRatio: '16/9', objectFit: 'cover'}
}, {id: '4/3', l: '4:3', s: {aspectRatio: '4/3', objectFit: 'cover'}}, {
    id: '21/9',
    l: '21:9',
    s: {aspectRatio: '21/9', objectFit: 'cover'}
}];

function srtToVtt(t) {
    return 'WEBVTT\n\n' + t.replace(/\r+/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

export default function MediaPlayerModal({file, files, onClose, onSelect}) {
    const vRef = useRef(null), subInputRef = useRef(null);
    const [speed, setSpeed] = useState(1);
    const [ratio, setRatio] = useState('fit');
    const [subUrl, setSubUrl] = useState(null);
    const [subOn, setSubOn] = useState(true);
    const [audioTracks, setAudioTracks] = useState([]);
    const [activeAudio, setActiveAudio] = useState(0);
    const [copied, setCopied] = useState(false);
    const idx = files.findIndex(f => f.relativePath === file.relativePath);
    const prev = idx > 0 ? files[idx - 1] : null;
    const next = idx >= 0 && idx < files.length - 1 ? files[idx + 1] : null;
    const meta = getFileMeta(file.name, false);
    const streamUrl = `/api/media/stream?path=${encodeURIComponent(file.relativePath)}`;
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    useEffect(() => {
        setSpeed(1);
        setRatio('fit');
        setSubUrl(u => {
            if (u) URL.revokeObjectURL(u);
            return null;
        });
        setAudioTracks([]);
    }, [file.relativePath]);
    const seek = sec => {
        if (vRef.current) vRef.current.currentTime = Math.max(0, vRef.current.currentTime + sec);
    };
    const changeSpeed = s => {
        setSpeed(s);
        if (vRef.current) vRef.current.playbackRate = s;
    };
    const loadSub = async e => {
        const f = e.target.files?.[0];
        if (!f) return;
        const txt = await f.text();
        const vtt = f.name.toLowerCase().endsWith('.srt') ? srtToVtt(txt) : txt;
        if (subUrl) URL.revokeObjectURL(subUrl);
        setSubUrl(URL.createObjectURL(new Blob([vtt], {type: 'text/vtt'})));
        setSubOn(true);
        e.target.value = '';
    };
    useEffect(() => {
        const v = vRef.current;
        if (!v || !v.textTracks?.length) return;
        for (let i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = subOn ? 'showing' : 'hidden';
    }, [subOn, subUrl]);
    const onMeta = () => {
        const v = vRef.current;
        if (!v?.audioTracks) return;
        const list = Array.from(v.audioTracks).map((t, i) => ({i, label: t.label || t.language || `Track ${i + 1}`}));
        setAudioTracks(list);
    };
    const switchAudio = i => {
        const v = vRef.current;
        if (!v?.audioTracks) return;
        for (let k = 0; k < v.audioTracks.length; k++) v.audioTracks[k].enabled = (k === i);
        setActiveAudio(i);
    };
    useEffect(() => {
        const onKey = e => {
            if (e.key === 'Escape') onClose();
            if (e.altKey && e.key === 'ArrowLeft' && prev) onSelect(prev);
            if (e.altKey && e.key === 'ArrowRight' && next) onSelect(next);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, onSelect, prev, next]);
    const getVlcUrl = async () => {
        const r = await fetch('/api/auth/status', {credentials: 'include'}).then(x => x.json()).catch(() => ({}));
        return `${window.location.origin}${streamUrl}${r.token ? `&token=${encodeURIComponent(r.token)}` : ''}`;
    };
    const openM3u = async () => {
        const u = await getVlcUrl();
        const b = new Blob([`#EXTM3U\n#EXTINF:-1,${file.name}\n${u}\n`], {type: 'audio/x-mpegurl'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `${file.name}.m3u`;
        a.click();
        URL.revokeObjectURL(a.href);
    };
    const copyUrl = async () => {
        const u = await getVlcUrl();
        navigator.clipboard?.writeText(u);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };
    const ratioStyle = RATIOS.find(r => r.id === ratio)?.s || {};
    return (<div className="modal-backdrop" onClick={onClose}>
        <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
                <div className="modal-title" title={file.name}>{file.name} <span
                    className="modal-sub">({formatBytes(file.sizeBytes)})</span></div>
                <div className="modal-actions">{(meta.type === 'video' || meta.type === 'audio') && <>
                    <button className="icon-btn" onClick={copyUrl} title="Copy Stream URL for VLC">{copied ?
                        <Check size={16}/> : <Copy size={16}/>}</button>
                    <button className="icon-btn" onClick={openM3u} title="Download .m3u playlist for VLC"><ExternalLink
                        size={16}/></button>
                </>}<a className="icon-btn" href={streamUrl} download={file.name} title="Download"><Download size={16}/></a>
                    <button className="icon-btn" onClick={onClose} title="Close (Esc)"><X size={16}/></button>
                </div>
            </div>
            <div className="modal-body">{prev &&
                <button className="nav-arrow left" onClick={() => onSelect(prev)} title="Previous (Alt+←)"><ChevronLeft
                    size={24}/></button>}{meta.type === 'video' && <div className="media-wrap">
                <video ref={vRef} key={streamUrl} src={streamUrl} controls autoPlay onLoadedMetadata={onMeta}
                       className="media-video" style={ratioStyle}>{subUrl &&
                    <track kind="subtitles" src={subUrl} label="Loaded" default/>}</video>
                <div className="vlc-bar">
                    <div className="vlc-grp">{[-20, -10, -5, 5, 10, 20].map(s => <button key={s}
                                                                                         onClick={() => seek(s)}>{s > 0 ? `+${s}s` : `${s}s`}</button>)}</div>
                    <div className="vlc-grp"><select value={speed} onChange={e => changeSpeed(+e.target.value)}
                                                     title="Speed">{SPEEDS.map(s => <option key={s}
                                                                                            value={s}>{s}x</option>)}</select><select
                        value={ratio} onChange={e => setRatio(e.target.value)} title="Aspect / Crop">{RATIOS.map(r =>
                        <option key={r.id} value={r.id}>{r.l}</option>)}</select>{audioTracks.length > 1 &&
                        <select value={activeAudio} onChange={e => switchAudio(+e.target.value)}
                                title="Audio Track">{audioTracks.map(t => <option key={t.i}
                                                                                  value={t.i}>{t.label}</option>)}</select>}
                        <button className={subOn && subUrl ? 'on' : ''} onClick={() => setSubOn(s => !s)}
                                disabled={!subUrl} title="Toggle Subtitles"><Subtitles
                            size={14}/> {subOn ? 'CC On' : 'CC Off'}</button>
                        <button onClick={() => subInputRef.current?.click()} title="Load .srt / .vtt"><Upload
                            size={14}/> Sub
                        </button>
                        <input ref={subInputRef} type="file" accept=".srt,.vtt" hidden onChange={loadSub}/></div>
                </div>
            </div>}{meta.type === 'audio' && <div className="audio-wrap"><Music size={64} color="#8b5cf6"/>
                <audio ref={vRef} key={streamUrl} src={streamUrl} controls autoPlay className="media-audio"/>
            </div>}{meta.type === 'image' && <img src={streamUrl} alt={file.name} className="media-img"/>}{isPdf &&
                <iframe src={streamUrl} title={file.name}
                        className="media-pdf"/>}{!['video', 'audio', 'image'].includes(meta.type) && !isPdf &&
                <div className="audio-wrap"><File size={56} color="#94a3b8"/><p>No preview for {meta.label}.</p><a
                    className="primary-btn" style={{width: 'auto', padding: '8px 16px', textDecoration: 'none'}}
                    href={streamUrl} download={file.name}>Download</a></div>}{next &&
                <button className="nav-arrow right" onClick={() => onSelect(next)} title="Next (Alt+→)"><ChevronRight
                    size={24}/></button>}</div>
        </div>
    </div>);
}