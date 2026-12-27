import { useState, useEffect, useMemo, useRef } from 'react';
import { HardDrive, Folder, ArrowUp, RefreshCw, LayoutGrid, List, Sun, Moon, Info, Eye, EyeOff, ChevronRight, Home, Search, X, Play, LogOut, Users, Trash2, Gauge, Database } from 'lucide-react';
import { getFileMeta, formatBytes } from '../utils/fileTypes';
import { PanelLeft, PanelRight } from 'lucide-react';

const NO_SIZES = {};
import { extractMediaTitle, validateMetadataQuery } from '../utils/mediaTitle';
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
    const [metadataOptIn, setMetadataOptIn] = useState(() => localStorage.getItem('lan-metadata-opt-in') === 'true');
    const [metadata, setMetadata] = useState(null);
    const [metadataLoading, setMetadataLoading] = useState(false);
    const [metadataError, setMetadataError] = useState('');
    const [metadataTitle, setMetadataTitle] = useState('');
    const [metadataYear, setMetadataYear] = useState('');
    const [selectedMetadataCandidate, setSelectedMetadataCandidate] = useState(null);
    const [showAllMetadataCandidates, setShowAllMetadataCandidates] = useState(false);
    const metadataRequestId = useRef(0);
    const [showMetadata, setShowMetadata] = useState(false);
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

    const [folderDepth, setFolderDepth] = useState(() => Number(localStorage.getItem('lan-folder-depth') ?? 1));
    const [folderData, setFolderData] = useState({key: '', sizes: NO_SIZES});
    const sizesKey = `${refreshKey}:${folderDepth}:${path}`;
    const sizes = folderData.key === sizesKey ? folderData.sizes : NO_SIZES;
    useEffect(() => {
        localStorage.setItem('lan-folder-depth', String(folderDepth));
        if (!folderDepth) return undefined;
        const controller = new AbortController();
        fetch(`/api/files/folder-sizes?path=${encodeURIComponent(path)}&depth=${folderDepth}`, {credentials: 'include', signal: controller.signal})
            .then(res => res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`)))
            .then(result => setFolderData({key: sizesKey, sizes: result}))
            .catch(() => {
                if (!controller.signal.aborted) setFolderData({key: sizesKey, sizes: NO_SIZES, failed: true});
            });
        return () => controller.abort();
    }, [path, folderDepth, sizesKey]);
    const sizeText = (item) => {
        if (!item.isDirectory) return formatBytes(item.sizeBytes);
        if (item.relativePath in sizes) return formatBytes(sizes[item.relativePath]);
        return !folderDepth || (folderData.key === sizesKey && folderData.failed) ? '—' : '…';
    };
    const toggleSort = (column) => setSortBy(current => current === `${column}-asc` ? `${column}-desc` : `${column}-asc`);

    // Side panes start closed on narrow screens, where they open as drawers.
    const [navOpen, setNavOpen] = useState(() => window.innerWidth > 640 && localStorage.getItem('lan-nav-open') !== 'false');
    const [infoOpen, setInfoOpen] = useState(() => window.innerWidth > 900 && localStorage.getItem('lan-info-open') !== 'false');
    const toggleNav = () => {
        if (window.innerWidth > 640) localStorage.setItem('lan-nav-open', String(!navOpen));
        else setInfoOpen(false);
        setNavOpen(!navOpen);
    };
    const toggleInfo = () => {
        if (window.innerWidth > 900) localStorage.setItem('lan-info-open', String(!infoOpen));
        else setNavOpen(false);
        setInfoOpen(!infoOpen);
    };
    useEffect(() => { localStorage.setItem('lan-metadata-opt-in', String(metadataOptIn)); }, [metadataOptIn]);

    const navigateTo = (targetPath) => {
        if (window.innerWidth <= 640) setNavOpen(false);
        if (targetPath === path) return;
        setLoading(true);
        setError('');
        setSelected(null);
        setMetadata(null);
        setMetadataError('');
        setShowMetadata(false);
        setSearch('');
        setPath(targetPath);
    };

    const refreshDir = () => {
        setLoading(true);
        setError('');
        setSelected(null);
        setMetadata(null);
        setMetadataError('');
        setShowMetadata(false);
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
                const [column, direction] = sortBy.split('-');
                const sign = direction === 'desc' ? -1 : 1;
                const size = (i) => (i.isDirectory ? sizes[i.relativePath] : i.sizeBytes) || 0;
                const kind = (i) => getFileMeta(i.name, i.isDirectory).label;
                let result = 0;
                if (column === 'size') result = size(a) - size(b);
                if (column === 'type') result = kind(a).localeCompare(kind(b));
                return result ? result * sign : a.name.localeCompare(b.name) * (column === 'name' ? sign : 1);
            });
    }, [items, showHidden, search, filterType, sortBy, sizes]);
    const filesOnly=useMemo(()=>visibleItems.filter(i=>!i.isDirectory),[visibleItems]);
    const crumbs = path ? path.split('/').filter(Boolean) : [];
    const goUp = () => { if (crumbs.length) navigateTo(crumbs.slice(0, -1).join('/')); };
    const metadataValidationError = validateMetadataQuery(metadataTitle, metadataYear);
    const handleItemClick = (item) => {
        if (item.isDirectory) {
            navigateTo(item.relativePath);
            return;
        }
        setMetadata(null);
        setMetadataError('');
        setShowMetadata(false);
        setSelected(item);
    };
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

    const beginMetadataLookup = () => {
        if (!selected || selected.isDirectory || !metadataOptIn) return;

        metadataRequestId.current += 1;
        const extracted = extractMediaTitle(selected.name);
        setMetadataLoading(false);
        setMetadataTitle(extracted.title);
        setMetadataYear(extracted.year);
        setMetadata(null);
        setMetadataError('');
        setSelectedMetadataCandidate(null);
        setShowAllMetadataCandidates(false);
        setShowMetadata(true);
    };

    const lookupMetadata = async () => {
        if (metadataValidationError) {
            setMetadataError(metadataValidationError);
            return;
        }

        const requestId = metadataRequestId.current + 1;
        metadataRequestId.current = requestId;
        setMetadataLoading(true);
        setMetadataError('');
        setMetadata(null);
        setSelectedMetadataCandidate(null);
        setShowAllMetadataCandidates(false);
        try {
            const response = await fetch('/api/metadata/lookup', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                credentials: 'include',
                body: JSON.stringify({
                    title: metadataTitle.trim(),
                    year: metadataYear ? Number(metadataYear) : null,
                }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(result.error || `Metadata lookup failed (HTTP ${response.status}).`);
            }
            if (requestId === metadataRequestId.current) {
                setMetadata(result);
            }
        } catch (lookupError) {
            if (requestId === metadataRequestId.current) {
                setMetadataError(lookupError.message || 'Metadata lookup failed.');
            }
        } finally {
            if (requestId === metadataRequestId.current) {
                setMetadataLoading(false);
            }
        }
    };

    const toggleMetadataOptIn = () => {
        const enabled = !metadataOptIn;
        setMetadataOptIn(enabled);
        if (!enabled) {
            setMetadata(null);
            setMetadataError('');
            setSelectedMetadataCandidate(null);
            setShowAllMetadataCandidates(false);
            setShowMetadata(false);
        }
    };

    return (
        <div className={`dolphin-shell${navOpen ? ' nav-open' : ''}${infoOpen ? ' info-open' : ''}`}>
            {(navOpen || infoOpen) && (
                <button type="button" className="pane-scrim" aria-label="Close side panel" onClick={() => {
                    setNavOpen(false);
                    setInfoOpen(false);
                }} />
            )}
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
                <div className="tab-strip">
                    <div className="tab"><Folder size={14} /><span>{crumbs.at(-1) || 'Root'}</span></div>
                </div>
                <header className="dolphin-toolbar">
                    <div className="toolbar-left">
                        <button className="icon-btn" onClick={toggleNav} title="Toggle navigation pane" aria-label="Toggle navigation pane" aria-pressed={navOpen}><PanelLeft size={16} /></button>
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
                        <button className="icon-btn" onClick={toggleInfo} title="Toggle details pane" aria-label="Toggle details pane" aria-pressed={infoOpen}><PanelRight size={16} /></button>
                    </div>
                    <div className="toolbar-right">
                        <div className="search-box">
                            <Search size={14} className="search-icon" />
                            <input type="text" placeholder="Search folder..." value={search} onChange={(e) => setSearch(e.target.value)} />
                            {search && <button className="search-clear" onClick={() => setSearch('')} title="Clear"><X size={13} /></button>}
                        </div>
                    </div>
                </header>
                {logoutError && <div className="error-msg" role="alert">{logoutError}</div>}

                <div className="filter-bar">
                    <div className="filter-pills">
                        {FILTERS.map((f) => (
                            <button key={f.id} className={`pill-btn ${filterType === f.id ? 'active' : ''}`} onClick={() => setFilterType(f.id)}>{f.label}</button>
                        ))}
                    </div>
                    <div className="filter-tools">
                        <button
                            type="button"
                            className={`metadata-opt-in ${metadataOptIn ? 'enabled' : ''}`}
                            aria-pressed={metadataOptIn}
                            onClick={toggleMetadataOptIn}
                        >
                            <Database size={14} /> TMDB {metadataOptIn ? 'On' : 'Off'}
                        </button>
                        {metadataOptIn && selected && !selected.isDirectory && (
                            <button className="metadata-opt-in" onClick={beginMetadataLookup}>
                                <Search size={14} /> Review title
                            </button>
                        )}
                        <span className="metadata-privacy-note">
                            {metadataOptIn ? 'Only the reviewed title and optional year are sent for lookup.' : 'Online title lookups are off.'}
                        </span>
                        <select className="sort-select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort files">
                            <option value="name-asc">Name (A–Z)</option>
                            <option value="name-desc">Name (Z–A)</option>
                            <option value="size-desc">Size (Largest)</option>
                            <option value="size-asc">Size (Smallest)</option>
                            <option value="type-asc">Type (A–Z)</option>
                            <option value="type-desc">Type (Z–A)</option>
                        </select>
                        <select className="sort-select" value={folderDepth} onChange={(e) => setFolderDepth(Number(e.target.value))} aria-label="Folder size depth">
                            <option value={0}>Folder sizes: off</option>
                            {[1, 2, 3].map(level => <option key={level} value={level}>Folder sizes: {level} level{level > 1 ? 's' : ''}</option>)}
                        </select>
                        <div className="command-group">
                        <button className={`icon-btn ${showHidden ? 'active' : ''}`} onClick={() => setShowHidden((s) => !s)} title="Toggle hidden files">{showHidden ? <Eye size={16} /> : <EyeOff size={16} />}</button>
                        <button className={`icon-btn ${view === 'grid' ? 'active' : ''}`} onClick={() => setView('grid')} title="Grid view"><LayoutGrid size={16} /></button>
                        <button className={`icon-btn ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} title="Details view"><List size={16} /></button>
                        <button className="icon-btn" onClick={onToggleTheme} title="Toggle theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
                        <button className={`icon-btn ${lowPower ? 'active' : ''}`} onClick={onToggleLowPower} title={`Low-power mode ${lowPower ? 'on' : 'off'}`} aria-label="Toggle low-power mode" aria-pressed={lowPower}><Gauge size={16} /></button>
                        <button className="icon-btn" onClick={() => { setShowDevices(true); void loadDevices(); }} title="Connected devices" aria-label="Connected devices"><Users size={16} /></button>
                        <button className="icon-btn" onClick={handleLogout} disabled={loggingOut} title="Log out" aria-label="Log out"><LogOut size={16} /></button>
                        </div>
                    </div>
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
                                            <div className="card-meta">{item.isDirectory && !folderDepth ? 'Folder' : `${label} • ${sizeText(item)}`}</div>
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
                                <thead><tr>
                                    {['name', 'type', 'size'].map(column => {
                                        const [by, direction] = sortBy.split('-');
                                        const active = by === column;
                                        return (
                                            <th key={column} aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                                                <button type="button" className="col-sort" onClick={() => toggleSort(column)}>
                                                    {column[0].toUpperCase() + column.slice(1)}
                                                    {active && <span aria-hidden="true">{direction === 'asc' ? ' ↑' : ' ↓'}</span>}
                                                </button>
                                            </th>
                                        );
                                    })}
                                </tr></thead>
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
                                            <td>{sizeText(item)}</td>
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
            {showMetadata && (
                <div className="modal-backdrop" onMouseDown={(event) => {
                    if (event.target === event.currentTarget) setShowMetadata(false);
                }}>
                    <section className="modal-box metadata-modal" role="dialog" aria-modal="true" aria-labelledby="metadata-dialog-title">
                        <header className="modal-head">
                            <div>
                                <div className="modal-title" id="metadata-dialog-title">TMDB metadata</div>
                                <div className="modal-sub">Review the extracted title and year before searching.</div>
                            </div>
                            <button className="icon-btn" onClick={() => setShowMetadata(false)} title="Close" aria-label="Close metadata"><X size={16} /></button>
                        </header>
                        <div className="metadata-dialog-content">
                            <div className="metadata-query-form">
                                <label className="metadata-query-field">
                                    <span>Title</span>
                                    <input
                                        type="text"
                                        value={metadataTitle}
                                        disabled={metadataLoading}
                                        onChange={(event) => {
                                            setMetadataTitle(event.target.value);
                                            setMetadata(null);
                                            setMetadataError('');
                                            setSelectedMetadataCandidate(null);
                                            setShowAllMetadataCandidates(false);
                                        }}
                                        autoFocus
                                    />
                                </label>
                                <label className="metadata-query-field metadata-year-field">
                                    <span>Year (optional)</span>
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        value={metadataYear}
                                        disabled={metadataLoading}
                                        onChange={(event) => {
                                            setMetadataYear(event.target.value);
                                            setMetadata(null);
                                            setMetadataError('');
                                            setSelectedMetadataCandidate(null);
                                        }}
                                    />
                                </label>
                                <span className="metadata-query-hint">
                                    Only the reviewed title and optional year are sent. Your filename and path are not.
                                </span>
                                {metadataValidationError && <span className="metadata-query-error" role="status">{metadataValidationError}</span>}
                                <div className="metadata-query-actions">
                                    <button
                                        type="button"
                                        className="primary-btn"
                                        onClick={() => void lookupMetadata()}
                                        disabled={metadataLoading || Boolean(metadataValidationError)}
                                    >
                                        {metadataLoading ? 'Searching…' : 'Search TMDB'}
                                    </button>
                                </div>
                            </div>
                            {metadataLoading && <div className="status-msg">Looking up title...</div>}
                            {metadataError && <div className="error-msg" role="alert">{metadataError}</div>}
                            {metadata && !metadata.found && <div className="status-msg">No TMDB match found for this title.</div>}
                            {metadata?.found && (
                                <>
                                    <div className="metadata-candidates" role="group" aria-label="TMDB matches">
                                        {(selectedMetadataCandidate && !showAllMetadataCandidates
                                            ? metadata.candidates.filter((candidate) =>
                                                candidate.id === selectedMetadataCandidate.id
                                                && candidate.mediaType === selectedMetadataCandidate.mediaType)
                                            : metadata.candidates
                                        ).map((candidate) => {
                                            const isSelected = selectedMetadataCandidate?.id === candidate.id
                                                && selectedMetadataCandidate?.mediaType === candidate.mediaType;
                                            return (
                                                <button
                                                    type="button"
                                                    className={`metadata-candidate ${isSelected ? 'selected' : ''}`}
                                                    key={`${candidate.mediaType}-${candidate.id}`}
                                                    aria-pressed={isSelected}
                                                    onClick={() => {
                                                        setSelectedMetadataCandidate(candidate);
                                                        setShowAllMetadataCandidates(false);
                                                    }}
                                                >
                                                    {candidate.posterUrl
                                                        ? <img src={candidate.posterUrl} alt="" />
                                                        : <span className="metadata-candidate-placeholder">No poster</span>}
                                                    <span className="metadata-candidate-copy">
                                                        <strong>{candidate.title}</strong>
                                                        <span>{[candidate.mediaType, candidate.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ')}</span>
                                                        {candidate.yearMatch && <span className="metadata-year-match">Year match</span>}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {selectedMetadataCandidate && metadata.candidates.length > 1 && (
                                        <button
                                            type="button"
                                            className="metadata-candidates-toggle"
                                            aria-expanded={showAllMetadataCandidates}
                                            onClick={() => setShowAllMetadataCandidates((showAll) => !showAll)}
                                        >
                                            {showAllMetadataCandidates
                                                ? 'Hide other matches'
                                                : `Show ${metadata.candidates.length - 1} other matches`}
                                        </button>
                                    )}
                                    {!selectedMetadataCandidate && (
                                        <div className="status-msg">Select a match to view its details.</div>
                                    )}
                                </>
                            )}
                            {selectedMetadataCandidate && (
                                <div className="metadata-result">
                                    {selectedMetadataCandidate.posterUrl && (
                                        <img
                                            className="metadata-poster"
                                            src={selectedMetadataCandidate.posterUrl}
                                            alt={`Cover art for ${selectedMetadataCandidate.title}`}
                                        />
                                    )}
                                    <div className="metadata-copy">
                                        <strong>{selectedMetadataCandidate.title}</strong>
                                        <span>{[selectedMetadataCandidate.mediaType, selectedMetadataCandidate.releaseDate].filter(Boolean).join(' · ')}</span>
                                        {selectedMetadataCandidate.overview && <p>{selectedMetadataCandidate.overview}</p>}
                                    </div>
                                </div>
                            )}
                            {metadata?.warning && <div className="metadata-warning">{metadata.warning}</div>}
                            <div className="tmdb-attribution" aria-label="TMDB credits">
                                <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer" aria-label="The Movie Database">
                                    <img src="/tmdb-logo.svg" alt="The Movie Database" />
                                </a>
                                <span>This product uses the TMDB API but is not endorsed or certified by TMDB.</span>
                            </div>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}