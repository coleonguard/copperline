import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Project } from '../src/project.js';
import type { EngineEvent } from '../src/types.js';
import { tempProject } from './helpers.js';

let dir: string;
let project: Project;
let now = 1_000;
beforeEach(async () => {
  dir = await tempProject();
  project = await Project.open(dir, () => now);
});
const agent = { kind: 'agent', name: 'Claude Code' } as const;
const person = { kind: 'person' } as const;
const u6 = () => project.board().footprints.find((f) => f.ref === 'U6')!;
const moveU6 = (dx: number) => ({ kind: 'move_part', ref: 'U6', x_mm: u6().x_mm + dx, y_mm: u6().y_mm, rot_deg: u6().rot_deg }) as const;
const track = () => project.board().tracks[0]!;

describe('threads', () => {
  it('stores a comment on a part and the agent reply with actions', async () => {
    const events: EngineEvent[] = [];
    project.events.on((e) => events.push(e));
    const t = await project.comment(person, 'part:U6', 'Too close to the edge?');
    const del = { kind: 'delete_track', uuid: track().uuid } as const;
    const reply = await project.say(t.id, agent, 'Yes. Pick one:', [
      { label: 'Move 2 mm left', ops: [moveU6(-2)], summary: 'Move U6 2 mm left' },
      { label: 'Drop the stub', ops: [del], summary: 'Delete stub' },
      { label: 'Keep as is' },
    ]);
    const msg = reply.messages.at(-1)!;
    expect(msg.actions.map((a) => a.label)).toEqual(['Move 2 mm left', 'Drop the stub', 'Keep as is']);
    // Thread actions are always proposals, even a track edit the agent could otherwise apply.
    const changes = msg.actions.filter((a) => a.change_id).map((a) => project.history().find((c) => c.id === a.change_id)!);
    expect(changes.map((c) => c.state)).toEqual(['proposed', 'proposed']);
    expect(changes.every((c) => c.thread === t.id)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'copperline/threads.json'), 'utf8')).threads[0].messages).toHaveLength(2);
    expect(events.filter((e) => e.type === 'thread')).toHaveLength(2);
  });

  it('pressing a proposal action accepts it and rejects the other choices', async () => {
    const t = await project.comment(person, 'part:U6', 'Move it?');
    const r = await project.say(t.id, agent, 'Which way?', [
      { label: 'Left', ops: [moveU6(-1)], summary: 'U6 left' },
      { label: 'Right', ops: [moveU6(1)], summary: 'U6 right' },
    ]);
    const msg = r.messages.at(-1)!;
    const before = u6().x_mm;
    const after = await project.act(t.id, msg.id, 1);
    expect(u6().x_mm).toBeCloseTo(before + 1, 6);
    const [left, right] = msg.actions.map((a) => project.history().find((c) => c.id === a.change_id)!);
    expect(right!.state).toBe('applied');
    expect(left!.state).toBe('rejected');
    expect(after.messages.at(-1)!.actions.map((a) => a.chosen ?? false)).toEqual([false, true]);
    await expect(project.act(t.id, msg.id, 0)).rejects.toThrow(/already answered/);
  });

  it('pressing a reply action posts its label as the person answer', async () => {
    const t = await project.comment(agent, 'part:U6', 'Keep U6 on top?');
    const r = await project.say(t.id, agent, '', [{ label: 'Keep top' }, { label: 'Bottom' }]);
    const after = await project.act(t.id, r.messages.at(-1)!.id, 0);
    expect(after.messages.at(-1)).toMatchObject({ author: person, text: 'Keep top' });
  });

  it('wakes a waiting agent on person activity, and times out empty', async () => {
    const t = await project.comment(person, null, 'Hello');
    const seq = project.activitySeq();
    expect(await project.waitForActivity(seq, 30)).toEqual([]);
    const waiting = project.waitForActivity(seq, 5_000);
    await project.say(t.id, agent, 'Hi');            // agent messages do not wake the agent
    await project.say(t.id, person, 'Route the USB pair?');
    const got = await waiting;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'message', thread: t.id, text: 'Route the USB pair?' });
    // Past activity is returned at once.
    expect(await project.waitForActivity(0, 5_000)).toHaveLength(2);
  });

  it('reports accepts and rejects done by the person as activity', async () => {
    const c = await project.submit(agent, [moveU6(1)], 'U6 right');
    const seq = project.activitySeq();
    await project.reject(c.id, 'not now');
    expect(await project.waitForActivity(seq, 10)).toEqual([expect.objectContaining({ kind: 'rejected', change: c.id, text: 'not now' })]);
  });

  it('persists threads, resolves them and validates input', async () => {
    const t = await project.comment(person, 'point:150,100', 'Mounting hole here?');
    await project.resolve(t.id, true);
    const again = await Project.open(dir, () => now);
    expect(again.threads()).toEqual([expect.objectContaining({ id: t.id, resolved: true, anchor: 'point:150,100' })]);
    await expect(project.comment(person, 'part:U999', 'x')).rejects.toThrow(/no part U999/);
    await expect(project.comment(person, null, '  ')).rejects.toThrow(/empty/);
    await expect(project.say(t.id, agent, 'x', [{ label: 'a'.repeat(25) }])).rejects.toThrow(/24/);
    await expect(project.say(t.id, agent, 'x', [{ label: 'a' }, { label: 'b' }, { label: 'c' }, { label: 'd' }])).rejects.toThrow(/three/);
    expect(existsSync(join(dir, 'copperline/threads.json'))).toBe(true);
  });

  it('reads older threads.json anchors as addresses, keeping where the pin was', async () => {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(join(dir, 'copperline'), { recursive: true });
    const old = (id: string, anchor: unknown) => ({ id, anchor, resolved: false, created_ms: 1, messages: [] });
    writeFileSync(join(dir, 'copperline/threads.json'), JSON.stringify({ threads: [
      old('a', { ref: 'U6' }), old('b', { x_mm: 150, y_mm: 100 }), old('c', { check: 'drc', item: 2, x_mm: 120.5, y_mm: 99 }), old('d', null)] }));
    const p = await Project.open(dir, () => now);
    expect(p.threads().map((t) => [t.anchor, t.at])).toEqual([
      ['part:U6', undefined], ['point:150,100', { x_mm: 150, y_mm: 100 }], ['check:drc', { x_mm: 120.5, y_mm: 99 }], [null, undefined]]);
  });

  it('pins a part thread where the part is, and rejects text that is not an address', async () => {
    const t = await project.comment(person, 'part:U6', 'here');
    expect(t.at).toEqual({ x_mm: u6().x_mm, y_mm: u6().y_mm });
    await expect(project.comment(person, 'U6', 'x')).rejects.toThrow(/not an address/);
  });

  it('keeps what the person had on screen and who they mention', async () => {
    const context = { view: 'layout', layer: 'top', selection: ['part:U6'], drawer: 'rails' };
    const t = await project.comment(person, null, 'Is this OK, @Cursor?', { context });
    expect(t.messages[0]).toEqual(expect.objectContaining({ context, mentions: ['cursor'] }));
    const [a] = await project.waitForActivity(0, 0).then((xs) => xs.filter((x) => x.kind === 'message'));
    expect(a).toEqual(expect.objectContaining({ mentions: ['cursor'], data: { context }, addresses: [`thread:${t.id}`] }));
  });

  it('stores view-action buttons; pressing one shows something but answers nothing', async () => {
    const t = await project.comment(person, null, 'show me');
    const said = await project.say(t.id, agent, 'Here:', [{ label: 'Open rails', action: 'open_check', args: { check: 'rails' } }, { label: 'Keep it' }]);
    const m = said.messages.at(-1)!;
    expect(m.actions[0]).toEqual({ label: 'Open rails', action: 'open_check', args: { check: 'rails' } });
    const seq = project.activitySeq();
    const after = await project.act(t.id, m.id, 0);
    // The question stays open: no answer posted, nothing chosen, and it can be pressed again.
    expect(after.messages).toHaveLength(said.messages.length);
    expect(after.messages.at(-1)!.actions.some((a) => a.chosen)).toBe(false);
    await project.act(t.id, m.id, 0);
    const heard = (await project.waitForActivity(seq, 0));
    expect(heard.map((a) => [a.kind, a.thread, a.text])).toEqual([['view', t.id, 'The person pressed "Open rails"'], ['view', t.id, 'The person pressed "Open rails"']]);
    const answered = await project.act(t.id, m.id, 1);
    expect(answered.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Keep it' }));
    expect(project.history().length).toBe(0);
  });

  it('withdraws the proposals offered beside a plain answer when the person picks the answer', async () => {
    const t = await project.comment(person, 'part:U6', 'Too close?');
    const said = await project.say(t.id, agent, 'Options:', [{ label: 'Keep as is' }, { label: 'Move', ops: [moveU6(1)], summary: 'Move U6' }]);
    const m = said.messages.at(-1)!;
    const offered = m.actions[1]!.change_id!;
    expect(project.history().find((c) => c.id === offered)!.state).toBe('proposed');
    await project.act(t.id, m.id, 0);
    const c = project.history().find((x) => x.id === offered)!;
    expect(c.state).toBe('rejected');
    expect(c.reason).toBe('chose "Keep as is"');
  });

  it('puts applied and proposed changes on the feed', async () => {
    await project.submit(agent, [moveU6(1)], 'Nudge U6');
    const kinds = (await project.waitForActivity(0, 0)).map((a) => [a.kind, a.text]);
    expect(kinds).toContainEqual(['change', 'Claude Code proposed: Nudge U6']);
  });
});

