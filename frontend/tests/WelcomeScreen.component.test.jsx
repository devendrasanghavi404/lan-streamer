import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import WelcomeScreen from '../src/components/WelcomeScreen.jsx';

function renderWelcomeScreen(onLoginSuccess = vi.fn()) {
  render(
    <WelcomeScreen
      theme="dark"
      lowPower={false}
      onToggleTheme={vi.fn()}
      onToggleLowPower={vi.fn()}
      onLoginSuccess={onLoginSuccess}
    />,
  );
  return onLoginSuccess;
}

describe('WelcomeScreen', () => {
  it('submits the trimmed PIN and calls the success callback', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const onLoginSuccess = renderWelcomeScreen();

    await user.type(screen.getByPlaceholderText('••••'), ' 1234 ');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => expect(onLoginSuccess).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pin: '1234' }),
    });
  });

  it('shows an error and clears the PIN after an unauthorized response', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: vi.fn().mockResolvedValue({}),
    }));
    const onLoginSuccess = renderWelcomeScreen();
    const pinInput = screen.getByPlaceholderText('••••');

    await user.type(pinInput, '0000');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(await screen.findByText('Invalid PIN. Please try again.')).toBeInTheDocument();
    expect(pinInput).toHaveValue('');
    expect(onLoginSuccess).not.toHaveBeenCalled();
  });

  it('shows a connection error when the login request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    renderWelcomeScreen();
    const pinInput = screen.getByPlaceholderText('••••');

    fireEvent.change(pinInput, { target: { value: '1234' } });
    fireEvent.submit(pinInput.closest('form'));

    expect(await screen.findByText('Cannot reach LAN Streamer server.')).toBeInTheDocument();
  });
});
