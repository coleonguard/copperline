#!/usr/bin/env node
/**
 * An agent building a board from a one-line description, end to end, over the same HTTP API an AI agent's MCP
 * tools call. It is scripted (no language model): the circuit below is what an agent would work out from the
 * description; every other step (finding footprints, reading their pads, adding parts, placing, routing, cleaning
 * silk, checking, fixing, exporting) goes through the studio and reads its answers back, as an agent must.
 *
 *   node scripts/agent-e2e.mjs <studio session.json> [--log out.jsonl] [--shots dir] [--edge U1,J1] [--sides both] [--outline 30x22]
 *
 * The studio must be running (copperline serve <empty folder>). The session must have autopilot, or every step
 * waits for the person to accept it (the script then waits too, and says so).
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [sessFile, ...rest] = process.argv.slice(2);
const log = rest.includes('--log') ? rest[rest.indexOf('--log') + 1] : undefined;
const edge = rest.includes('--edge') ? rest[rest.indexOf('--edge') + 1].split(',') : undefined;
const sides = rest.includes('--sides') ? rest[rest.indexOf('--sides') + 1] : undefined;
const [W, H] = rest.includes('--outline') ? rest[rest.indexOf('--outline') + 1].split('x').map(Number) : [30, 22];
const shots = rest.includes('--shots') ? rest[rest.indexOf('--shots') + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });
const sess = JSON.parse(readFileSync(sessFile, 'utf8'));
const say = (...a) => { console.log(...a); if (log) appendFileSync(log, JSON.stringify({ t: Date.now(), say: a.join(' ') }) + '\n'); };

async function call(name, args = {}, kind = 'do') {
  const r = await fetch(`${sess.url}/api/${kind}/${name}`, { method: 'POST', headers: { authorization: `Bearer ${sess.token}`, 'content-type': 'application/json', 'x-copperline-agent': sess.name ?? 'e2e-agent' }, body: JSON.stringify(args) });
  const data = await r.json();
  if (log) appendFileSync(log, JSON.stringify({ t: Date.now(), call: name, args, status: r.status, data: summarize(data) }) + '\n');
  if (!r.ok) throw Object.assign(new Error(`${name}: ${r.status} ${data.error ?? ''}`), { status: r.status, data });
  return data;
}
const read = (name, args) => call(name, args, 'read');
const summarize = (d) => JSON.stringify(d).length > 2000 ? { ...(Array.isArray(d) ? { items: d.length } : Object.fromEntries(Object.entries(d).slice(0, 12).map(([k, v]) => [k, JSON.stringify(v).length > 200 ? '…' : v]))) } : d;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The agent's loop: act, then wait on next_events (never polling), look at what came back, decide.
let cursor;
const seen = [];
async function waitFor(match, what) {
  for (;;) {
    const r = await read('next_events', { ...(cursor !== undefined ? { after: cursor } : {}), timeout_s: 30 });
    cursor = r.next_after;
    for (const e of r.events) {
      seen.push(e.kind);
      if (e.kind === 'message') say(`  the person says: ${e.text}`);
      const hit = match(e);
      if (hit) return hit === true ? e : hit;
    }
    if (!r.events.length) say(`  still waiting for ${what}`);
  }
}

/** A change is applied at once under autopilot; otherwise wait for the person's accept (or reject). */
async function applied(change) {
  if (change.state === 'applied') return change;
  if (change.state !== 'proposed') throw new Error(`${change.summary}: ${change.state} ${change.reason ?? ''}`);
  say(`  waiting for the person to accept: ${change.summary}`);
  const e = await waitFor((e) => (e.change === change.id || e.data?.change === change.id) && /accept|reject|applied/.test(e.kind), 'an accept');
  if (/reject/.test(e.kind)) throw new Error(`${change.summary} was rejected: ${e.text ?? ''}`);
  return change;
}

/** Start a layout job, wait for its end event, then look at the board as the studio draws it. */
let shot = 0;
async function job(name, args = {}) {
  const started = await call(name, args);
  say(`  ${name} started (${started.id})`);
  const end = await waitFor((e) => e.kind === 'job' && e.data?.job === started.id && e.data.state !== 'running', `${name} to finish`);
  const j = await read('get_layout_job', { job: started.id });
  if (j.state !== 'done') throw new Error(`${name} ${j.state}: ${j.error ?? end.text}`);
  say(`  ${end.text}`);
  if (j.change) {
    const h = await read('get_history', { limit: 30 });
    await applied((h.items ?? h).find((x) => x.id === j.change));
  }
  const img = await read('snapshot', { view: 'layout' });
  if (shots) {
    const file = `${shots}/${String(++shot).padStart(2, '0')}-${name}.png`;
    writeFileSync(file, Buffer.from(img.png_base64, 'base64'));
    say(`  looked at the board: ${file} (${img.width}×${img.height})`);
  }
  return j;
}

const DESCRIPTION = 'A small USB-C powered board: 3.3 V from an LDO, a green power LED, and a 4-pin I2C header (3V3, GND, SDA, SCL) with pull-ups.';

// What an agent works out from the description: the circuit, as parts with the footprint it searched for.
const CIRCUIT = [
  { ref: 'J1', want: 'USB_C_Receptacle_GCT_USB4105', value: 'USB-C', pins: { A4: 'VBUS', B4: 'VBUS', A9: 'VBUS', B9: 'VBUS', A1: 'GND', B1: 'GND', A12: 'GND', B12: 'GND', SH: 'GND', A5: 'CC1', B5: 'CC2' } },
  { ref: 'R1', want: 'Resistor_SMD:R_0402_1005Metric', value: '5.1k', pins: { 1: 'CC1', 2: 'GND' } },
  { ref: 'R2', want: 'Resistor_SMD:R_0402_1005Metric', value: '5.1k', pins: { 1: 'CC2', 2: 'GND' } },
  { ref: 'U1', want: 'Package_TO_SOT_SMD:SOT-23-5', value: 'AP2112K-3.3', pins: { 1: 'VBUS', 2: 'GND', 3: 'VBUS', 5: 'V3V3' } },
  { ref: 'C1', want: 'Capacitor_SMD:C_0603_1608Metric', value: '1u', pins: { 1: 'VBUS', 2: 'GND' } },
  { ref: 'C2', want: 'Capacitor_SMD:C_0603_1608Metric', value: '1u', pins: { 1: 'V3V3', 2: 'GND' } },
  { ref: 'R3', want: 'Resistor_SMD:R_0402_1005Metric', value: '1k', pins: { 1: 'V3V3', 2: 'LED_A' } },
  { ref: 'D1', want: 'LED_SMD:LED_0603_1608Metric', value: 'green', pins: { 2: 'LED_A', 1: 'GND' } },
  { ref: 'R4', want: 'Resistor_SMD:R_0402_1005Metric', value: '4.7k', pins: { 1: 'V3V3', 2: 'SDA' } },
  { ref: 'R5', want: 'Resistor_SMD:R_0402_1005Metric', value: '4.7k', pins: { 1: 'V3V3', 2: 'SCL' } },
  { ref: 'J2', want: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', value: 'I2C', pins: { 1: 'V3V3', 2: 'GND', 3: 'SDA', 4: 'SCL' } },
];

const t0 = Date.now();
cursor = (await read('next_events', { timeout_s: 0.1 })).next_after; // start listening from now
say(`Task: ${DESCRIPTION}`);
const me = await read('whoami');
say(`Session ${me.name}: ${me.grants.join(', ')}${me.grants.includes('autopilot') ? '' : ' (no autopilot: the person accepts each step)'}`);
const start = await read('board_summary');
say(`Board ${me.project}: ${start.parts?.length ?? 0} parts to start with`);
await call('set_focus', { note: start.parts?.length ? `Laying out ${me.project}` : `Building: ${DESCRIPTION}` });

if (start.parts?.length) {
  say(`The board already has its parts: laying it out (steps 1-2 skipped)`);
} else {
  say('1. Footprints');
  const parts = [];
  for (const p of CIRCUIT) {
    let id = p.want;
    if (!id.includes(':')) {
      const found = await read('find_footprint', { text: p.want, limit: 5 });
      if (!found.footprints.length) throw new Error(`no footprint for ${p.ref} (${p.want})`);
      id = found.footprints[0].id;
    }
    const fp = await read('get_footprint', { id });
    const numbers = new Set(fp.pads.map((x) => x.number));
    const unknown = Object.keys(p.pins).filter((n) => !numbers.has(String(n)));
    if (unknown.length) throw new Error(`${p.ref}: ${id} has no pad ${unknown.join(', ')} (pads: ${[...numbers].join(' ')})`);
    parts.push({ ref: p.ref, footprint: id, value: p.value, pins: p.pins });
    say(`  ${p.ref} ${id} (${fp.pads.length} pads, ${fp.size_mm.join(' × ')} mm)`);
  }

  say('2. Parts on the board');
  await applied(await call('add_parts', { parts, summary: `Add the ${parts.length} parts for: ${DESCRIPTION}` }));
  await call('set_outline', { w_mm: W, h_mm: H, summary: `A ${W} × ${H} mm board` }).then(applied);
  const placed = await read('board_summary');
  say(`  ${placed.parts.length} parts, ${placed.nets.length} nets`);
}

say('3. Place');
const placeArgs = { ...(start.parts?.length ? {} : { iterations: 20000 }), ...(edge ? { edge_parts: edge } : {}), ...(sides ? { sides } : {}) };
const placed1 = await job('place', placeArgs);
if (placed1.failed?.length) {
  // Not every part fits: place again, letting the board grow to what the parts need.
  say(`  ${placed1.failed.join(', ')} did not fit on the board: placing again, growing the board`);
  await job('place', { ...placeArgs, grow: true });
}
say('4. Route');
await job('route', {});
say('5. Silkscreen');
await job('clean_silk', {});

say('6. Check');
let drc = (await call('run_checks', { only: ['drc', 'erc'] })).find((v) => v.check === 'drc');
say(`  DRC: ${drc.verdict}, ${drc.headline?.value ?? '?'} ${drc.headline?.unit ?? ''}`);
const unfixable = [];
for (let round = 1; round <= 3 && drc.verdict !== 'pass'; round++) {
  // Read every finding and pick the job that fixes each kind, as an agent does from the messages.
  const full = await read('get_evidence', { check: 'drc', limit: 500 });
  const kinds = {};
  for (const f of full.items ?? []) {
    const parts = [...f.message.matchAll(/ of ([A-Z]+[0-9]+)\b/g)].map((m) => m[1]);
    const k = /unconnected|not connected|missing connection/i.test(f.message) ? 'unconnected'
      : /silk/i.test(f.message) ? 'silkscreen'
      // Two pads of one part too close: the footprint or the rules, not the routing.
      : /clearance|hole/i.test(f.message) && parts.length >= 2 && new Set(parts).size === 1 && !/track|via/i.test(f.message) ? 'footprint'
      : /clearance|short|track|via|hole/i.test(f.message) ? 'copper' : 'other';
    (kinds[k] ??= []).push(f.message);
  }
  say(`  round ${round}: ${Object.entries(kinds).map(([k, v]) => `${v.length} ${k}`).join(', ')}`);
  for (const m of [...(kinds.other ?? []), ...(kinds.footprint ?? [])]) if (!unfixable.includes(m)) unfixable.push(m);
  if (!kinds.copper && !kinds.unconnected && !kinds.silkscreen) break;
  const ran = [];
  if (kinds.unconnected) ran.push(await job('route', {}));
  if (kinds.copper) ran.push(await job('repair_routes', {}));
  if (kinds.silkscreen) ran.push(await job('clean_silk', {}));
  // A job that found nothing to change leaves no change behind: trying again would find the same.
  if (!ran.some((j) => j.change)) {
    for (const k of ['unconnected', 'copper', 'silkscreen']) for (const m of kinds[k] ?? []) if (!unfixable.includes(m)) unfixable.push(m);
    say('  the jobs changed nothing: stopping here');
    break;
  }
  drc = (await call('run_checks', { only: ['drc'] })).find((v) => v.check === 'drc');
  say(`  DRC: ${drc.verdict}, ${drc.headline?.value ?? '?'} ${drc.headline?.unit ?? ''}`);
}
if (unfixable.length) {
  say(`  ${unfixable.length} finding(s) the layout jobs could not fix:`);
  for (const m of unfixable.slice(0, 8)) say(`    ${m.slice(0, 150)}`);
  await call('comment', { anchor: 'check:drc', text: `${unfixable.length} DRC finding(s) the layout jobs could not fix (a footprint, rule or library, or no room to route). For example: ${unfixable[0].slice(0, 200)}` });
}

say('7. Export');
let exported;
try {
  exported = await call('export_fab', {});
} catch (e) {
  if (e.status !== 409) throw e;
  // Checks that are not passing block the package: say which, and let the person decide.
  say(`  refused: ${e.data.error}`);
  const asked = await call('ask', { question: `The board is routed and DRC is ${drc.verdict}. ${e.data.error.replace(/ Fix them.*$/, '')} Export the fab package anyway?`, choices: ['Export anyway', 'Not yet'], timeout_s: 50 });
  const answer = asked.answer ?? (await waitFor((ev) => ev.kind === 'message' && `thread:${ev.thread}` === asked.thread && ev.text, 'the person to answer')).text;
  say(`  the person answered: ${answer}`);
  if (answer === 'Export anyway') exported = await call('export_fab', { force: true });
}
if (exported) {
  say(`  wrote ${exported.zip}: ${exported.files?.length ?? '?'} files`);
  if (exported.unsourced?.length) {
    say(`  ${exported.unsourced.length} parts have no JLCPCB part number yet: ${exported.unsourced.join(', ')}`);
    await call('comment', { text: `Fab package written (${exported.zip}). ${exported.note}` });
  }
}
const end = await read('board_summary');
await call('comment', { text: `Done: ${start.parts?.length ? 'laid out the board:' : DESCRIPTION} ${end.parts.length} parts, ${end.tracks} tracks, ${end.vias} vias. DRC ${drc.verdict}.` });
say(`Done in ${Math.round((Date.now() - t0) / 1000)} s; events seen: ${[...new Set(seen)].join(', ')}`);
