import {render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect, test, vi} from 'vitest';
import FileExplorer from '../src/components/FileExplorer';

const item = (name, isDirectory, sizeBytes = 0) => ({name, relativePath: name, isDirectory, sizeBytes});

test('sorts folders by size from the column header and collapses a pane', async () => {
    localStorage.clear();
    localStorage.setItem('lan-view', 'list');
    vi.stubGlobal('fetch', vi.fn(async url => ({
        ok: true,
        json: async () => String(url).includes('folder-sizes')
            ? {Big: 500, Small: 5}
            : [item('Big', true), item('Small', true), item('a.mp4', false, 10)],
    })));
    const user = userEvent.setup();
    const {container} = render(<FileExplorer theme="dark" lowPower={false} onToggleTheme={() => {}} onToggleLowPower={() => {}} onLogout={() => {}}/>);
    const names = () => [...container.querySelectorAll('.row-name span')].map(node => node.textContent);

    await user.click(await screen.findByRole('button', {name: 'Size'}));
    await waitFor(() => expect(names()).toEqual(['Small', 'Big', 'a.mp4']));
    await user.click(screen.getByRole('button', {name: 'Size'}));
    expect(names()).toEqual(['Big', 'Small', 'a.mp4']);

    await user.click(screen.getByRole('button', {name: 'Toggle navigation pane'}));
    expect(container.querySelector('.dolphin-shell')).not.toHaveClass('nav-open');
});
