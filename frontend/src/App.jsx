import { useState, useEffect } from 'react';
import WelcomeScreen from './components/WelcomeScreen';
import FileExplorer from './components/FileExplorer';

export default function App() {
    const [theme, setTheme] = useState(() => localStorage.getItem('lan-theme') || 'dark');
    const [authenticated, setAuthenticated] = useState(false);
    const [checkingAuth, setCheckingAuth] = useState(true);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('lan-theme', theme);
    }, [theme]);

    useEffect(() => {
        fetch('/api/auth/status', { credentials: 'include' })
            .then((res) => (res.ok ? res.json() : { authenticated: false }))
            .then((data) => { if (data.authenticated === true) setAuthenticated(true); })
            .catch(() => {})
            .finally(() => setCheckingAuth(false));
    }, []);

    const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

    const handleLogout = async () => {
        const response = await fetch('/api/auth/logout', {
            method: 'POST',
            credentials: 'include',
        });
        if (!response.ok) {
            throw new Error(`Logout failed (HTTP ${response.status}).`);
        }
        setAuthenticated(false);
    };

    if (checkingAuth) return <div className="welcome-wrapper"><p style={{ color: 'var(--text-muted)' }}>Connecting to LAN Streamer...</p></div>;
    if (!authenticated) return <WelcomeScreen theme={theme} onToggleTheme={toggleTheme} onLoginSuccess={() => setAuthenticated(true)} />;

    return <FileExplorer theme={theme} onToggleTheme={toggleTheme} onLogout={handleLogout} />;
}