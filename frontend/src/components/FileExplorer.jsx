import { useState, useEffect, useCallback } from 'react';
import { HardDrive, Folder, ArrowUp, RefreshCw, LayoutGrid, List, Sun, Moon, Info, Eye, EyeOff, ChevronRight, Home } from 'lucide-react';
import { getFileMeta, formatBytes } from '../utils/fileTypes';

export default function FileExplorer({ theme, onToggleTheme }) {
    const [path, setPath] = useState('');
    const [items, setItems] = useState([]);
    const [rootFolders, setRootFolders] = useState([]);
    const [view, setView] = useState(() => localStorage.getItem('lan-view') || 'grid');
    const [selected, setSelected] = useState(null);
    const [showHidden, setShowHidden] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const fetchDir = useCallback(async (targetPath) => {
        setLoading(true);
        setError('');
        setSelected(null);
        try {
            const q = targetPath ? `?path=${encodeURIComponent(targetPath)}` : '';
            const res = await fetch(`/api/files/browse${q}`, { credentials: 'include' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            const sorted = [...data].sort((a, b) => (b.isDirectory - a.isDirectory) || a.name.localeCompare(b.name));
            setItems(sorted);
            if (targetPath === '') setRootFolders(sorted.filter((i) => i.isDirectory && !i.name.startsWith('.')));
        } catch (e) {
            setError(`Failed to load folder (${e.message})`);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchDir(path); }, [path, fetchDir]);
    useEffect(() => { localStorage.setItem('lan-view', view); }, [view]);

    const visibleItems = showHidden ? items : items.filter((i) => !i.name.startsWith('.'));
    const crumbs = path ? path.split('/').filter(Boolean) : [];

    const goUp = () => {
        if (!crumbs.length) return;
        setPath(crumbs.slice(0, -1).join('/'));
    };

    const handleItemClick = (item) => {
        if (item.isDirectory) setPath(item.relativePath);
        else setSelected(item);
    };

    const selMeta = selected ? getFileMeta(selected.name, selected.isDirectory) : null;

    return (
        <div className="dolphin-shell">
            <aside className="dolphin-sidebar">
                <div className="sidebar-brand"><HardDrive size={20} /><span>LAN Streamer</span></div>
                <div className="sidebar-section">PLACES</div>
                <button className={`place-btn ${path === '' ? 'active' : ''}`} onClick={() => setPath('')}>
                    <Home size={16} /><span>Root</span>
                </button>
                {rootFolders.map((f) => (
                    <button key={f.relativePath} className={`place-btn ${path === f.relativePath || path.startsWith(f.relativePath + '/') ? 'active' : ''}`} onClick={() => setPath(f.relativePath)}>
                        <Folder size={16} color="#f59e0b" /><span>{f.name}</span>
                    </button>
                ))}
            </aside>

            <div className="dolphin-main">
                <header className="dolphin-toolbar">
                    <div className="toolbar-left">
                        <button className="icon-btn" onClick={goUp} disabled={!path} title="Up"><ArrowUp size={17} /></button>
                        <button className="icon-btn" onClick={() => fetchDir(path)} title="Refresh"><RefreshCw size={16} /></button>
                        <nav className="breadcrumbs">
                            <button className="crumb-btn" onClick={() => setPath('')}>Root</button>
                            {crumbs.map((c, idx) => {
                                const target = crumbs.slice(0, idx + 1).join('/');
                                return (
                                    <span key={target} className="crumb-wrap">
                    <ChevronRight size={14} className="crumb-sep" />
                    <button className="crumb-btn" onClick={() => setPath(target)}>{c}</button>
                  </span>
                                );
                            })}
                        </nav>
                    </div>
                    <div className="toolbar-right">
                        <button className={`icon-btn ${showHidden ? 'active' : ''}`} onClick={() => setShowHidden((s) => !s)} title="Toggle hidden files">
                            {showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
                        </button>
                        <button className={`icon-btn ${view === 'grid' ? 'active' : ''}`} onClick={() => setView('grid')} title="Grid view"><LayoutGrid size={16} /></button>
                        <button className={`icon-btn ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} title="Details view"><List size={16} /></button>
                        <button className="icon-btn" onClick={onToggleTheme} title="Toggle theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
                    </div>
                </header>

                <div className="dolphin-workspace">
                    <main className="dolphin-content">
                        {loading && <div className="status-msg">Loading...</div>}
                        {error && <div className="error-msg">{error}</div>}
                        {!loading && !error && visibleItems.length === 0 && <div className="status-msg">This folder is empty.</div>}

                        {!loading && !error && view === 'grid' && (
                            <div className="file-grid">
                                {visibleItems.map((item) => {
                                    const { Icon, color, label } = getFileMeta(item.name, item.isDirectory);
                                    const isSel = selected?.relativePath === item.relativePath;
                                    return (
                                        <div key={item.relativePath} className={`file-card ${isSel ? 'selected' : ''}`} onClick={() => handleItemClick(item)}>
                                            <div className="card-icon"><Icon size={36} color={color} /></div>
                                            <div className="card-name" title={item.name}>{item.name}</div>
                                            <div className="card-meta">{item.isDirectory ? 'Folder' : `${label} • ${formatBytes(item.sizeBytes)}`}</div>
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
                                    const { Icon, color, label } = getFileMeta(item.name, item.isDirectory);
                                    const isSel = selected?.relativePath === item.relativePath;
                                    return (
                                        <tr key={item.relativePath} className={isSel ? 'selected' : ''} onClick={() => handleItemClick(item)}>
                                            <td className="row-name"><Icon size={18} color={color} /><span>{item.name}</span></td>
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
                            </div>
                        ) : (
                            <div className="status-msg">Select a file to view details.</div>
                        )}
                    </aside>
                </div>

                <footer className="dolphin-statusbar">
                    <span>{visibleItems.length} item{visibleItems.length === 1 ? '' : 's'}</span>
                    <span>/{path}</span>
                </footer>
            </div>
        </div>
    );
}