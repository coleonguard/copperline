import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readBoard } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { BoardScene } from '../src/board/scene';

const board = readBoard(readFileSync(resolve(process.cwd(), '../../fixtures/TL-SN-002/TL-SN-002.kicad_pcb'), 'utf8'));

// Found by the UI sweep: an agent's focus arrives before Pixi has started (or after the view closed), and
// the focus label read app.screen from a renderer that is not there: "Cannot read properties of undefined
// (reading 'screen')". Calls on a scene that is not running must do nothing.
describe('a board scene that is not running', () => {
  it('ignores focus and view calls before it starts', () => {
    const s = new BoardScene();
    s.setBoard(board);
    expect(() => { s.setFocus({ note: 'Checking the rail to U1', x_mm: 1, y_mm: 2, at_ms: 0 }); s.setFocus({ note: 'U1', ref: 'U1', at_ms: 0 }); s.setFocus(null); s.fit(); s.resize(); }).not.toThrow();
  });

  it('ignores them after it is destroyed', () => {
    const s = new BoardScene();
    s.setBoard(board);
    s.destroy();
    expect(() => { s.setFocus({ note: 'x', x_mm: 1, y_mm: 2, at_ms: 0 }); s.setFocus(null); s.fit(); s.resize(); s.centerOn(1, 2); }).not.toThrow();
  });
});
