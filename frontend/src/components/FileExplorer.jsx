import { useState, useEffect, useMemo } from 'react';
import { HardDrive, Folder, ArrowUp, RefreshCw, LayoutGrid, List, Sun, Moon, Info, Eye, EyeOff, ChevronRight, Home, Search, X, Play, LogOut, Users, Trash2, Gauge } from 'lucide-react';
import { getFileMeta, formatBytes } from '../utils/fileTypes';
import MediaPlayerModal from './MediaPlayerModal';

const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'video', label: 'Videos' },
    { id: 'audio', label: 'Audio' },
    { id: 'image', label: 'Images' },
    { id: 'doc', label: 'Docs' },
];

export default function FileExplorer({ theme, lowPower, onToggleTheme, onToggleLowPower, onLogout }) {
    const [path, setPath] = useState('');
    const [items, setItems] = useState([]);
    const [rootFolders, setRootFolders] = useState([]);
    const [view, setView] = useState(() => localStorage.getItem('lan-view') || 'grid');
    const [selected, setSelected] = useState(null);
    const [activeFile,setActiveFile]=useState(null);
    const [showHidden, setShowHidden] = useState(false);
    const [search, setSearch] = useState('');
    const [filterType, setFilterType] = useState('all');
    const [sortBy, setSortBy] = useState('name-asc');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [logoutError, setLogoutError] = useState('');
    const [loggingOut, setLoggingOut] = useState(false);
    const [showDevices, setShowDevices] = useState(false);
    const [devices, setDevices] = useState([]);
    const [maxSessions, setMaxSessions] = useState(5);
    const [devicesLoading, setDevicesLoading] = useState(false);
    const [devicesError, setDevicesError] = useState('');
    const [refreshKey, setRefreshKey] = useState(0);

    useEffect(() => {
        let cancelled = false;

        const loadDirectory = async () => {
            try {
                const q = path ? `?path=${encodeURIComponent(path)}` : '';
                const res = await fetch(`/api/files/browse${q}`, { credentials: 'include' });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                if (cancelled) return;

                setItems(data);
                if (path === '') {
                    setRootFolders(data.filter((i) => i.isDirectory && !i.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name)));
                }
                setError('');
            } catch (e) {
                if (!cancelled) setError(`Failed to load folder (${e.message})`);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        loadDirectory();
        return () => {
            cancelled = true;
        };
    }, [path, refreshKey]);

    useEffect(() => { localStorage.setItem('lan-view', view); }, [view]);

    const navigateTo = (targetPath) => {
        if (targetPath === path) return;
        setLoading(true);
        setError('');
        setSelected(null);
        setSearch('');
        setPath(targetPath);
    };

    const refreshDir = () => {
        setLoading(true);
        setError('');
        setSelected(null);
        setSearch('');
        setRefreshKey(key => key + 1);
    };

    const visibleItems = useMemo(() => {
        const q = search.trim().toLowerCase();
        return items
            .filter((i) => showHidden || !i.name.startsWith('.'))
            .filter((i) => !q || i.name.toLowerCase().includes(q))
            .filter((i) => filterType === 'all' || i.isDirectory || getFileMeta(i.name, false).type === filterType)
            .sort((a, b) => {
                if (a.isDirectory !== b.isDirectory) return b.isDirectory - a.isDirectory;
                if (sortBy === 'name-desc') return b.name.localeCompare(a.name);
                if (sortBy === 'size-desc') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
                if (sortBy === 'size-asc') return (a.sizeBytes || 0) - (b.sizeBytes || 0);
                if (sortBy === 'type') return getFileMeta(a.name, a.isDirectory).label.localeCompare(getFileMeta(b.name, b.isDirectory).label) || a.name.localeCompare(b.name);
                return a.name.localeCompare(b.name);
            });
    }, [items, showHidden, search, filterType, sortBy]);
    const filesOnly=useMemo(()=>visibleItems.filter(i=>!i.isDirectory),[visibleItems]);
    const crumbs = path ? path.split('/').filter(Boolean) : [];
    const goUp = () => { if (crumbs.length) navigateTo(crumbs.slice(0, -1).join('/')); };
    const handleItemClick = (item) => { if (item.isDirectory) navigateTo(item.relativePath); else setSelected(item); };
    const selMeta = selected ? getFileMeta(selected.name, selected.isDirectory) : null;

    const handleLogout = async () => {
        setLoggingOut(true);
        setLogoutError('');
        try {
            await onLogout();
        } catch (logoutFailure) {
            setLogoutError(logoutFailure.message || 'Unable to log out.');
        } finally {
            setLoggingOut(false);
        }
    };

    const loadDevices = async () => {
        setDevicesLoading(true);
        setDevicesError('');
        try {
            const response = await fetch('/api/auth/devices', { credentials: 'include' });
            if (!response.ok) throw new Error(`Could not load devices (HTTP ${response.status}).`);
            const result = await response.json();
            setDevices(result.devices);
            setMaxSessions(result.maxSessions);
        } catch (loadError) {
            setDevicesError(loadError.message || 'Could not load connected devices.');
        } finally {
            setDevicesLoading(false);
        }
    };

    const revokeDevice = async (deviceId) => {
        setDevicesError('');
        try {
            const response = await fetch(`/api/auth/devices/${encodeURIComponent(deviceId)}/revoke`, {
                method: 'POST',
                credentials: 'include',
            });
            if (!response.ok) throw new Error(`Could not revoke session (HTTP ${response.status}).`);
            await loadDevices();
        } catch (revokeError) {
            setDevicesError(revokeError.message || 'Could not revoke this session.');
        }
    };

    return (
        <div className="dolphin-shell">
            <aside className="dolphin-sidebar">
                <div className="sidebar-brand"><HardDrive size={20} /><span>LAN Streamer</span></div>
                <div className="sidebar-section">PLACES</div>
                <button className={`place-btn ${path === '' ? 'active' : ''}`} onClick={() => navigateTo('')}><Home size={16} /><span>Root</span></button>
                {rootFolders.map((f) => (
                    <button key={f.relativePath} className={`place-btn ${path === f.relativePath || path.startsWith(f.relativePath + '/') ? 'active' : ''}`} onClick={() => navigateTo(f.relativePath)}>
                        <Folder size={16} color="#f59e0b" /><span>{f.name}</span>
                    </button>
                ))}
            </aside>

            <div className="dolphin-main">
                <header className="dolphin-toolbar">
                    <div className="toolbar-left">
                        <button className="icon-btn" onClick={goUp} disabled={!path} title="Up"><ArrowUp size={17} /></button>
                        <button className="icon-btn" onClick={refreshDir} title="Refresh"><RefreshCw size={16} /></button>
                        <nav className="breadcrumbs">
                            <button className="crumb-btn" onClick={() => navigateTo('')}>Root</button>
                            {crumbs.map((c, idx) => {
                                const target = crumbs.slice(0, idx + 1).join('/');
                                return (
                                    <span key={target} className="crumb-wrap">
                    <ChevronRight size={14} className="crumb-sep" />
                    <button className="crumb-btn" onClick={() => navigateTo(target)}>{c}</button>
                  </span>
                                );
                            })}
                        </nav>
                    </div>
                    <div className="toolbar-right">
                        <div className="search-box">
                            <Search size={14} className="search-icon" />
                            <input type="text" placeholder="Search folder..." value={search} onChange={(e) => setSearch(e.target.value)} />
                            {search && <button className="search-clear" onClick={() => setSearch('')} title="Clear"><X size={13} /></button>}
                        </div>
                        <button className={`icon-btn ${showHidden ? 'active' : ''}`} onClick={() => setShowHidden((s) => !s)} title="Toggle hidden files">{showHidden ? <Eye size={16} /> : <EyeOff size={16} />}</button>
                        <button className={`icon-btn ${view === 'grid' ? 'active' : ''}`} onClick={() => setView('grid')} title="Grid view"><LayoutGrid size={16} /></button>
                        <button className={`icon-btn ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} title="Details view"><List size={16} /></button>
                        <button className="icon-btn" onClick={onToggleTheme} title="Toggle theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
                        <button className={`icon-btn ${lowPower ? 'active' : ''}`} onClick={onToggleLowPower} title={`Low-power mode ${lowPower ? 'on' : 'off'}`} aria-label="Toggle low-power mode" aria-pressed={lowPower}><Gauge size={16} /></button>
                        <button className="icon-btn" onClick={() => { setShowDevices(true); void loadDevices(); }} title="Connected devices" aria-label="Connected devices"><Users size={16} /></button>
                        <button className="icon-btn" onClick={handleLogout} disabled={loggingOut} title="Log out" aria-label="Log out"><LogOut size={16} /></button>
                    </div>
                </header>
                {logoutError && <div className="error-msg" role="alert">{logoutError}</div>}

                <div className="filter-bar">
                    <div className="filter-pills">
                        {FILTERS.map((f) => (
                            <button key={f.id} className={`pill-btn ${filterType === f.id ? 'active' : ''}`} onClick={() => setFilterType(f.id)}>{f.label}</button>
                        ))}
                    </div>
                    <select className="sort-select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort files">
                        <option value="name-asc">Name (A–Z)</option>
                        <option value="name-desc">Name (Z–A)</option>
                        <option value="size-desc">Size (Largest)</option>
                        <option value="size-asc">Size (Smallest)</option>
                        <option value="type">Type</option>
                    </select>
                </div>

                <div className="dolphin-workspace">
                    <main className="dolphin-content">
                        {loading && <div className="status-msg">Loading...</div>}
                        {error && <div className="error-msg">{error}</div>}
                        {!loading && !error && visibleItems.length === 0 && <div className="status-msg">{search || filterType !== 'all' ? 'No matching files.' : 'This folder is empty.'}</div>}

                        {!loading && !error && view === 'grid' && (
                            <div className="file-grid">
                                {visibleItems.map((item) => {
                                    const { Icon, color, label, type } = getFileMeta(item.name, item.isDirectory);
                                    const isSel = selected?.relativePath === item.relativePath;
                                    return (
                                        <div key={item.relativePath} className={`file-card ${isSel ? 'selected' : ''}`} onClick={() => handleItemClick(item)}>
                                            <div className="card-icon"><Icon size={36} color={color} /></div>
                                            <div className="card-name" title={item.name}>{item.name}</div>
                                            <div className="card-meta">{item.isDirectory ? 'Folder' : `${label} • ${formatBytes(item.sizeBytes)}`}</div>
                                            {isSel && ['video', 'audio'].includes(type) && (
                                                <button
                                                    type="button"
                                                    className="row-play-btn"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setActiveFile(item);
                                                    }}
                                                    title="Play"
                                                    aria-label={`Play ${item.name}`}
                                                >
                                                    <Play size={14} />
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {!loading && !error && view === 'list' && (
                            <table className="file-table">
                                <thead><tr><th>Name</th><th>Type</th><th>Size</th></tr></thead>
                                <tbody>
                                {visibleItems.map((item) => {
                                    const { Icon, color, label, type } = getFileMeta(item.name, item.isDirectory);
                                    const isSel = selected?.relativePath === item.relativePath;
                                    return (
                                        <tr key={item.relativePath} className={isSel ? 'selected' : ''} onClick={() => handleItemClick(item)}>
                                            <td className="row-name">
                                                <Icon size={18} color={color} />
                                                <span>{item.name}</span>
                                                {isSel && ['video', 'audio'].includes(type) && (
                                                    <button
                                                        type="button"
                                                        className="row-play-btn"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            setActiveFile(item);
                                                        }}
                                                        title="Play"
                                                        aria-label={`Play ${item.name}`}
                                                    >
                                                        <Play size={14} />
                                                    </button>
                                                )}
                                            </td>
                                            <td><span className="type-badge">{label}</span></td>
                                            <td>{item.isDirectory ? '—' : formatBytes(item.sizeBytes)}</td>
                                        </tr>
                                    );
                                })}
                                </tbody>
                            </table>
                        )}
                    </main>

                    <aside className="dolphin-info">
                        <div className="info-header"><Info size={16} /><span>Information</span></div>
                        {selected && selMeta ? (
                            <div className="info-body">
                                <div className="info-preview"><selMeta.Icon size={56} color={selMeta.color} /></div>
                                <div className="info-title">{selected.name}</div>
                                <dl className="info-dl">
                                    <dt>Type</dt><dd>{selMeta.label}</dd>
                                    <dt>Size</dt><dd>{formatBytes(selected.sizeBytes)}</dd>
                                    <dt>MIME</dt><dd className="mono">{selected.mimeType || 'unknown'}</dd>
                                    <dt>Path</dt><dd className="mono">{selected.relativePath}</dd>
                                </dl>
                                <div className="info-actions"><button className="primary-btn" onClick={()=>setActiveFile(selected)}>Open / Play</button></div>
                            </div>
                        ) : <div className="status-msg">Select a file to view details.</div>}
                    </aside>
                </div>

                <footer className="dolphin-statusbar">
                    <span>{visibleItems.length} item{visibleItems.length === 1 ? '' : 's'}</span>
                    <span>/{path}</span>
                </footer>
            </div>
            {activeFile&&<MediaPlayerModal key={activeFile.relativePath} file={activeFile} files={filesOnly} onClose={()=>setActiveFile(null)} onSelect={setActiveFile}/>}
            {showDevices && (
                <div className="modal-backdrop" onMouseDown={(event) => {
                    if (event.target === event.currentTarget) setShowDevices(false);
                }}>
                    <section className="modal-box devices-modal" role="dialog" aria-modal="true" aria-labelledby="devices-title">
                        <header className="modal-head">
                            <div>
                                <div className="modal-title" id="devices-title">Connected devices</div>
                                <div className="modal-sub">{devices.length} of {maxSessions} sessions</div>
                            </div>
                            <button className="icon-btn" onClick={() => setShowDevices(false)} title="Close" aria-label="Close devices"><X size={16} /></button>
                        </header>
                        <div className="devices-list">
                            {devicesError && <div className="error-msg" role="alert">{devicesError}</div>}
                            {devicesLoading && <div className="status-msg">Loading devices...</div>}
                            {!devicesLoading && !devicesError && devices.length === 0 && <div className="status-msg">No active sessions.</div>}
                            {devices.map((device) => (
                                <article className="device-card" key={device.id}>
                                    <div className="device-details">
                                        <strong>{device.current ? 'This device' : `Session …${device.id.slice(-6)}`}</strong>
                                        <span>{device.ipAddress}</span>
                                        <span>{device.userAgent}</span>
                                        <span>Connected: {new Date(device.connectedAt).toLocaleString()}</span>
                                        <span>Last active: {new Date(device.lastActiveAt).toLocaleString()}</span>
                                    </div>
                                    {!device.current && (
                                        <button className="icon-btn" onClick={() => void revokeDevice(device.id)} title="Revoke session" aria-label="Revoke session">
                                            <Trash2 size={16} />
                                        </button>
                                    )}
                                </article>
                            ))}
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}