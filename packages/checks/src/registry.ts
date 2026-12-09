import { drc, erc } from './kicad.js';
import { magnet, power, spice, stock, thermal } from './python.js';
import type { CheckAdapter } from './types.js';

/** Evidence, in results-strip order. */
export const ALL_CHECKS: CheckAdapter[] = [erc, drc, spice, power, thermal, magnet, stock];
