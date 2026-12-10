import { describe, expect, it } from 'vitest';
import { stepTweens, type Tween } from '../src/board/scene';

// The board redraws (a new board arrives) while a route's tracks are still drawing in: the redraw destroys those
// graphics. Their animations must end quietly, not touch the destroyed graphics (Pixi throws on clear()).
describe('animations of destroyed graphics', () => {
  const linear = (t: number) => t;
  it('are dropped without running, while the rest go on', () => {
    const gone = { destroyed: true };
    const live = { destroyed: false };
    const ran: string[] = [];
    const tweens: Tween[] = [
      { t0: 0, dur: 100, ease: linear, step: () => ran.push('gone'), done: () => ran.push('gone done'), owner: gone },
      { t0: 0, dur: 100, ease: linear, step: (p) => ran.push(`live ${p}`), owner: live },
      { t0: 0, dur: 100, ease: linear, step: (p) => ran.push(`free ${p}`) },
    ];
    const left = stepTweens(tweens, 50);
    expect(ran).toEqual(['live 0.5', 'free 0.5']);
    expect(left).toHaveLength(2);
    expect(stepTweens(left, 100)).toHaveLength(0);
  });
});
