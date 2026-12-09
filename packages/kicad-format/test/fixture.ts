import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FIXTURE_DIR = fileURLToPath(new URL('../../../fixtures/TL-SN-002/', import.meta.url));
export const fixturePcb = (): string => readFileSync(FIXTURE_DIR + 'TL-SN-002.kicad_pcb', 'utf8');
