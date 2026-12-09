import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { snapshotSpec } from '../src/Snapshot';
import { GoTo, RichText } from '../src/threads/RichText';

afterEach(cleanup);

describe('links in agent messages', () => {
  it('turn [label](cl:address) into a button that goes there, and leave anything else as text', () => {
    const go = vi.fn();
    render(<GoTo.Provider value={go}><p><RichText text="See [U6](cl:part:U6) and [this](cl:nope) or [site](https://x.invalid)." /></p></GoTo.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'U6' }));
    expect(go).toHaveBeenCalledWith('part:U6');
    expect(screen.queryByRole('button', { name: 'this' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'site' })).toBeNull();
    expect(document.body.textContent).toContain('[site](https://x.invalid)');
  });
});

describe('snapshot spec', () => {
  it('reads the view, layer, region and overlay, and ignores what it cannot use', () => {
    const q = (o: unknown) => `?snapshot=${encodeURIComponent(JSON.stringify(o))}`;
    expect(snapshotSpec('')).toBeNull();
    expect(snapshotSpec('?snapshot=%7Bbad')).toBeNull();
    expect(snapshotSpec(q({ view: 'layout', layer: 'top', region: [1, 2, 3, 4], overlay: 'thermal' }))).toEqual({ view: 'layout', layer: 'top', region: [1, 2, 3, 4], overlay: 'thermal' });
    expect(snapshotSpec(q({ view: 'nonsense', region: [1, 'x', 3, 4] }))).toEqual({ view: 'layout' });
  });
});

describe('plain text of a message', () => {
  it('shows a link by its label where links cannot be pressed', async () => {
    const { plainText } = await import('../src/threads/RichText');
    expect(plainText('No: [U6](cl:part:U6) clears [J9](cl:part:J9); see [x](https://e.invalid).')).toBe('No: U6 clears J9; see [x](https://e.invalid).');
  });
});
