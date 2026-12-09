import { drc, erc } from './kicad.js';
import { antenna } from './antenna.js';
import { magnet, power, rails, spice, stock, thermal } from './python.js';
import type { CheckAdapter } from './types.js';

/** Evidence, in results-strip order. */
export const ALL_CHECKS: CheckAdapter[] = [erc, drc, spice, power, rails, thermal, magnet, antenna, stock];
