import { z } from 'zod';
import { ADDRESS_HELP, ADDRESS_KINDS } from './address.js';
import { FEATURES } from './features.js';
import { PERMISSION_HELP, PERMISSIONS } from './registry.js';

const PREAMBLE = `Copperline is a local studio where a person designs a circuit board with you. The person watches your
changes animate in and can take over at any time. Everything has an address (part:U6, net:/VSYS, finding:rails/vsys-sag,
point:106.9,100@F.Cu); use addresses to read, pin comments and link things in text.`;

/** The agent's instructions: a fixed preamble, then each feature's guidance, in registry order. */
export const instructions = (): string => [PREAMBLE, ...FEATURES.map((f) => `- ${f.guidance}`)].join('\n');

/** The reference page (docs/agent-api.md), generated: `copperline docs` writes it and a test keeps it current. */
export function renderDocs(): string {
  const out: string[] = ['# Copperline agent API', '', 'Generated from `packages/agent-api` by `copperline docs`. Do not edit by hand.', '',
    'Every tool below is an MCP tool, an HTTP call (`GET /api/read/<name>` or `POST /api/do/<name>` with the arguments as JSON) and a CLI command',
    '(`copperline read|do <name> \'<json>\'`).', '', '## Addresses', ''];
  for (const k of ADDRESS_KINDS) out.push(`- \`${ADDRESS_HELP[k]}\``);
  out.push('', '## Permissions', '');
  for (const p of PERMISSIONS) out.push(`- \`${p}\`: ${PERMISSION_HELP[p]}`);
  for (const f of FEATURES) {
    const ds = f.decls.filter((d) => d.who !== 'person');
    if (!ds.length) continue;
    out.push('', `## ${f.id}`, '', f.guidance, '');
    for (const d of ds) {
      const fields = Object.entries(d.input).map(([k, v]) => `${k}${(v as z.ZodType).safeParse(undefined).success ? '?' : ''}`);
      out.push(`- \`${d.name}\` (${d.kind}, needs \`${d.permission}\`): ${d.doc}${d.approval ? ` ${d.approval}` : ''}`,
        `  - arguments: ${fields.length ? fields.join(', ') : 'none'}; example \`${JSON.stringify(d.example)}\``);
    }
    if (f.events.length) out.push(`- events: ${f.events.map((e) => `\`${e}\``).join(', ')}`);
  }
  return out.join('\n') + '\n';
}
