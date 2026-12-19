import { useState, useEffect } from 'react';
import WelcomeScreen from './components/WelcomeScreen';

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
        .then((data) => {
          if (data.authenticated === true) {
            setAuthenticated(true);
          }
        })
        .catch(() => {})
        .finally(() => setCheckingAuth(false));
  }, []);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  if (checkingAuth) {
    return (
        <div className="welcome-wrapper">
          <p style={{ color: 'var(--text-muted)' }}>Connecting to LAN Streamer...</p>
        </div>
    );
  }

  if (!authenticated) {
    return (
        <WelcomeScreen
            theme={theme}
            onToggleTheme={toggleTheme}
            onLoginSuccess={() => setAuthenticated(true)}
        />
    );
  }

  return (
      <div className="welcome-wrapper">
        <div className="welcome-card">
          <h1>Unlocked!</h1>
          <p className="welcome-subtitle">Story 1 complete. Ready for the Dolphin File Explorer in Story 2.</p>
          <button className="primary-btn" onClick={toggleTheme}>
            Toggle {theme === 'dark' ? 'Light' : 'Dark'} Theme
          </button>
        </div>
      </div>
  );
}