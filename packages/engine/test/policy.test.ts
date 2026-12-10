import { readFileSync } from 'node:fs';
import { readBoard, setFootprintLocked } from '@copperline/kicad-format';
import { describe, expect, it } from 'vitest';
import { decide } from '../src/policy.js';
import { FIXTURE, PCB } from './helpers.js';

const text = readFileSync(FIXTURE + PCB, 'utf8');
const board = readBoard(text);
const lockedBoard = readBoard(setFootprintLocked(text, 'U6', true));
const agent = { kind: 'agent', name: 'test-agent' } as const;
const u6 = board.footprints.find((f) => f.ref === 'U6')!;
const move = { kind: 'move_part', ref: 'U6', x_mm: u6.x_mm + 1, y_mm: u6.y_mm, rot_deg: u6.rot_deg } as const;
const track = { kind: 'add_track', x1_mm: 120, y1_mm: 120, x2_mm: 121, y2_mm: 120, width_mm: 0.2, layer: 'F.Cu', net: '/GND' } as const;
// A track whose end sits on a U6 pad.
const u6Track = board.tracks.find((t) => u6.pads.some((p) => Math.hypot(p.x_mm - t.x1_mm, p.y_mm - t.y1_mm) < 0.01))!;

describe('decide', () => {
  it('applies whatever the person does', () => {
    expect(decide({ kind: 'person' }, [move], 'takeover', lockedBoard)).toBe('apply');
  });
  it('proposes every agent part move', () => {
    expect(decide(agent, [move], 'watch', board)).toBe('propose');
  });
  it('applies agent track edits in watch mode', () => {
    expect(decide(agent, [track], 'watch', board)).toBe('apply');
  });
  it('proposes agent track edits while the person has taken over', () => {
    expect(decide(agent, [track], 'takeover', board)).toBe('propose');
  });
  it('proposes agent edits to tracks on a locked part', () => {
    expect(u6Track).toBeDefined();
    expect(decide(agent, [{ kind: 'delete_track', uuid: u6Track.uuid }], 'watch', board)).toBe('apply');
    expect(decide(agent, [{ kind: 'delete_track', uuid: u6Track.uuid }], 'watch', lockedBoard)).toBe('propose');
  });
  it('proposes agent lock changes', () => {
    expect(decide(agent, [{ kind: 'set_lock', ref: 'U6', locked: false }], 'watch', lockedBoard)).toBe('propose');
  });
  it('applies agent via edits like track edits, and proposes silk and marks that are not about a locked part', () => {
    expect(decide(agent, [{ kind: 'add_via', x_mm: 1, y_mm: 1, size_mm: 0.6, drill_mm: 0.3, net: 'GND' }], 'watch', board)).toBe('apply');
    expect(decide(agent, [{ kind: 'move_ref_text', ref: 'U6', x_mm: 1, y_mm: 1 }], 'watch', board)).toBe('propose');
    expect(decide(agent, [{ kind: 'set_marks', tag: 't', layer: 'Eco1.User', rects: [] }], 'watch', board)).toBe('propose');
  });
});

describe('autopilot', () => {
  it('applies an agent part move when the person gave it autopilot, in watch mode', () => {
    expect(decide(agent, [move], 'watch', board, { autopilot: true })).toBe('apply');
  });
  it('still proposes after the person takes over, or on a locked part', () => {
    expect(decide(agent, [move], 'takeover', board, { autopilot: true })).toBe('propose');
    expect(decide(agent, [move], 'watch', lockedBoard, { autopilot: true })).toBe('propose');
  });
  it('proposes new parts and a new outline without autopilot', () => {
    expect(decide(agent, [{ kind: 'set_outline', x0_mm: 0, y0_mm: 0, x1_mm: 10, y1_mm: 10 }], 'watch', board)).toBe('propose');
  });
});
