import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MediaPlayerModal from '../src/components/MediaPlayerModal.jsx';

const file = {name: 'sample.mkv', relativePath: 'Root/sample.mkv', sizeBytes: 1024};
const tracks = {
  duration: 120,
  audio: [
    {index: 0, streamIndex: 1, title: 'ENG (eac3)', language: 'eng', codec: 'eac3', channels: 6, default: true},
    {index: 1, streamIndex: 2, title: 'FRA (aac)', language: 'fra', codec: 'aac', channels: 2, default: false},
  ],
  subtitles: [
    {index: 0, streamIndex: 3, title: 'English (ass)', language: 'eng', codec: 'ass', extractable: true, default: true},
    {index: 1, streamIndex: 4, title: 'Signs (hdmv_pgs_subtitle)', language: 'eng', codec: 'hdmv_pgs_subtitle', extractable: false, default: false},
  ],
};

function renderPlayer() {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue(tracks),
  }));
  render(<MediaPlayerModal file={file} files={[file]} onClose={vi.fn()} onSelect={vi.fn()}/>);
}

function setVideoTime(time) {
  const video = document.querySelector('video');
  Object.defineProperty(video, 'currentTime', {configurable: true, writable: true, value: time});
  Object.defineProperty(video, 'playbackRate', {configurable: true, writable: true, value: 1});
  Object.defineProperty(video, 'paused', {configurable: true, value: false});
  return video;
}

function tapTwice(target) {
  fireEvent.pointerDown(target);
  fireEvent.pointerUp(target);
  fireEvent.pointerDown(target);
  fireEvent.pointerUp(target);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MediaPlayerModal', () => {
  it('renders actual caption and audio metadata and switches both track types', async () => {
    const user = userEvent.setup();
    renderPlayer();

    await user.click(await screen.findByRole('button', {name: 'Tracks'}));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('English (ass)')).toBeInTheDocument();
    expect(within(menu).getByText('eng · ass · #0')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', {name: /English \(ass\)/})).toHaveAttribute('aria-checked', 'true');
    expect(within(menu).getByText('Signs (hdmv_pgs_subtitle)')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', {name: /Signs/})).toBeDisabled();
    expect(within(menu).getByText('ENG (eac3)')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', {name: /ENG/})).toHaveAttribute('aria-checked', 'true');

    await user.click(within(menu).getByRole('menuitemradio', {name: /FRA/}));
    expect(screen.getByTitle('Audio Track')).toHaveValue('1');
    expect(screen.getByTitle('Audio Track')).toHaveDisplayValue('FRA (aac)');

    await user.click(await screen.findByRole('button', {name: 'Tracks'}));
    await user.click(within(screen.getByRole('menu')).getByRole('menuitemradio', {name: /English \(ass\)/}));
    expect(document.querySelector('track')).toHaveAttribute('label', 'English (ass)');
    expect(document.querySelector('track')).toHaveAttribute('srclang', 'eng');
  });

  it.each([2, 3, 5])('persists a %is seek step and uses it for a double tap', async step => {
    const user = userEvent.setup();
    renderPlayer();
    const video = setVideoTime(20);

    await user.click(await screen.findByRole('button', {name: 'Options'}));
    expect(screen.getByLabelText('Double-tap seek step')).toHaveValue('3');
    await user.selectOptions(screen.getByLabelText('Double-tap seek step'), String(step));
    await waitFor(() => expect(localStorage.getItem('lan-streamer:seek-step')).toBe(String(step)));

    tapTwice(screen.getByRole('button', {name: new RegExp(`Double tap to seek forward ${step} seconds`)}));
    expect(video.currentTime).toBe(20 + step);
    expect(await screen.findByText(`+${step}s`)).toBeInTheDocument();
  });

  it('disambiguates a quick double tap from a hold and restores the previous hold speed', async () => {
    vi.useFakeTimers();
    renderPlayer();
    const video = setVideoTime(20);
    const holdZone = screen.getByRole('button', {name: /Hold for 2x fast-forward/});

    tapTwice(holdZone);
    expect(video.currentTime).toBe(23);
    expect(video.playbackRate).toBe(1);

    fireEvent.pointerDown(holdZone);
    await vi.advanceTimersByTimeAsync(361);
    expect(video.playbackRate).toBe(2);
    fireEvent.pointerUp(holdZone);
    expect(video.playbackRate).toBe(1);

    const rewindZone = screen.getByRole('button', {name: 'Hold to rewind'});
    fireEvent.pointerDown(rewindZone);
    await vi.advanceTimersByTimeAsync(361);
    await vi.advanceTimersByTimeAsync(450);
    expect(video.currentTime).toBe(21);
    fireEvent.pointerUp(rewindZone);
  });

  it('shows clear empty states when the media has no embedded tracks', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({duration: 60, audio: [], subtitles: []}),
    }));
    render(<MediaPlayerModal file={file} files={[file]} onClose={vi.fn()} onSelect={vi.fn()}/>);

    await user.click(await screen.findByRole('button', {name: 'Tracks'}));
    expect(screen.getByText('No embedded caption tracks')).toBeInTheDocument();
    expect(screen.getByText('No embedded audio tracks')).toBeInTheDocument();
  });
});
