import { useState, useEffect, useRef } from 'react';
import { HardDrive, Sun, Moon, Lock, Gauge } from 'lucide-react';

function getGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
}

export default function WelcomeScreen({ theme, lowPower, onToggleTheme, onToggleLowPower, onLoginSuccess }) {
    const [pin, setPin] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const inputRef = useRef(null);

    useEffect(() => {
        inputRef.current?.focus();
    }, []);

    async function handleSubmit(e) {
        e.preventDefault();
        if (!pin.trim()) return;

        setLoading(true);
        setError('');

        try {
            const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ pin: pin.trim() }),
            });

            if (res.ok) {
                onLoginSuccess();
            } else {
                const result = await res.json().catch(() => ({}));
                setError(result.error || (res.status === 401
                    ? 'Invalid PIN. Please try again.'
                    : `Login failed (HTTP ${res.status}).`));
                setPin('');
                inputRef.current?.focus();
            }
        } catch {
            setError('Cannot reach LAN Streamer server.');
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="welcome-wrapper">
            <div className="preference-controls">
                <button className="theme-toggle-btn" onClick={onToggleTheme} type="button">
                    {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
                    <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
                </button>
                <button className="theme-toggle-btn" onClick={onToggleLowPower} type="button" aria-pressed={lowPower}>
                    <Gauge size={18} />
                    <span>{lowPower ? 'Low power on' : 'Low power off'}</span>
                </button>
            </div>

            <div className="welcome-card">
                <div className="welcome-icon">
                    <HardDrive size={28} />
                </div>
                <h1>{getGreeting()}</h1>
                <p className="welcome-subtitle">Enter your home Wi-Fi PIN to access LAN Streamer</p>

                <form onSubmit={handleSubmit}>
                    <input
                        ref={inputRef}
                        type="password"
                        inputMode="numeric"
                        className="pin-input"
                        placeholder="••••"
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                        disabled={loading}
                    />

                    {error && <div className="error-msg">{error}</div>}

                    <button className="primary-btn" type="submit" disabled={loading || !pin.trim()}>
                        {loading ? 'Checking...' : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Lock size={16} /> Unlock
              </span>
                        )}
                    </button>
                </form>
            </div>
        </div>
    );
}