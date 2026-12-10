import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The view area carries the view's name as a class (stage layout, stage schematic, stage split, stage 3d). A style
// rule for one of those names on its own also styles the view area itself: `.schematic { position: absolute;
// inset: 0 }` turned the whole view area into a full-window layer over the top bar, tabs and results.
const css = readFileSync(join(__dirname, '../src/theme.css'), 'utf8');
const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');

describe('view names as classes', () => {
  const views = [...app.matchAll(/\['(\w+)', '[^']+'\]/g)].map((m) => m[1]!).filter((v) => ['layout', 'schematic', 'split', '3d'].includes(v));
  it('are the four views', () => expect(views.sort()).toEqual(['3d', 'layout', 'schematic', 'split']));
  it('are styled only together with .stage, never on their own', () => {
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
    const bad = selectors.flatMap((s) => s.split(',')).map((s) => s.trim())
      .filter((s) => views.some((v) => new RegExp(`(^|[\\s>+~])\\.${v}(?![\\w-])`).test(s)));
    expect(bad).toEqual([]);
  });
});
