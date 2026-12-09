import { addTrack, deleteTrack, moveFootprint, setFootprintLocked } from '@copperline/kicad-format';
import type { Op } from './types.js';

/** Apply ops in order to board text. Throws EditError when an op no longer fits the board. */
export function applyOps(text: string, ops: Op[]): string {
  return ops.reduce((t, op) => {
    switch (op.kind) {
      case 'move_part': return moveFootprint(t, op.ref, op.x_mm, op.y_mm, op.rot_deg);
      case 'delete_track': return deleteTrack(t, op.uuid);
      case 'add_track': {
        const { kind: _k, ...track } = op;
        return addTrack(t, track).text;
      }
      case 'set_lock': return setFootprintLocked(t, op.ref, op.locked);
    }
  }, text);
}

export function describeOp(op: Op): string {
  switch (op.kind) {
    case 'move_part': return `Move ${op.ref} to (${op.x_mm.toFixed(2)}, ${op.y_mm.toFixed(2)}) mm, ${op.rot_deg}°`;
    case 'delete_track': return `Delete track ${op.uuid.slice(0, 8)}`;
    case 'add_track': return `Add ${op.width_mm} mm track on ${op.layer}, net ${op.net}`;
    case 'set_lock': return `${op.locked ? 'Lock' : 'Unlock'} ${op.ref}`;
  }
}
