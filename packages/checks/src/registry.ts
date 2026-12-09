import { drc, erc } from './kicad.js';
import { power, spice, stock } from './python.js';
import type { CheckAdapter } from './types.js';

/** Milestone 1 evidence, in results-strip order. */
export const ALL_CHECKS: CheckAdapter[] = [erc, drc, spice, power, stock];
