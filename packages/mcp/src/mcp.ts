/**
 * MCP connector: lets an agent (Claude Code, Cursor, Codex, ...) work in the open studio. Every tool is built
 * from the declarations in @copperline/agent-api when the server starts; nothing here is written per tool.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentDecls, instructions, PERMISSION_HELP, type Decl } from '@copperline/agent-api';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export interface Session { url: string; token: string; agent_token?: string; dir: string }
export interface McpOptions { home?: string; /** Overrides COPPERLINE_TOKEN. */ token?: string }

function readSession(home: string): Session {
  const file = join(home, 'session.json');
  if (!existsSync(file)) throw new Error('Copperline is not running: start it with `copperline serve <project dir>`');
  return JSON.parse(readFileSync(file, 'utf8')) as Session;
}

/** The tool description: what it does, how approval works, and the permission it needs. */
export const describeTool = (d: Decl): string =>
  [d.doc, d.approval, d.permission === 'read' ? '' : `Needs the ${d.permission} permission (${PERMISSION_HELP[d.permission]}).`].filter(Boolean).join(' ');

export function createMcpServer(opts: McpOptions = {}): McpServer {
  const home = opts.home ?? process.env.COPPERLINE_HOME ?? join(homedir(), '.copperline');
  const server = new McpServer({ name: 'copperline', version: '0.2.0' }, { instructions: instructions() });
  const clientName = (): string => server.server.getClientVersion()?.name ?? 'agent';

  const call = async (d: Decl, args: unknown): Promise<unknown> => {
    const s = readSession(home);
    const token = opts.token ?? process.env.COPPERLINE_TOKEN ?? s.agent_token;
    if (!token) throw new Error('No agent token: set COPPERLINE_TOKEN (Connect agent in the studio gives one)');
    let res: Response;
    try {
      res = await fetch(`${s.url}/api/${d.kind === 'read' ? 'read' : 'do'}/${d.name}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-copperline-agent': clientName() },
        body: JSON.stringify(args ?? {}),
      });
    } catch {
      throw new Error(`Copperline is not answering at ${s.url}: is the studio still running?`);
    }
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data;
  };

  for (const d of agentDecls()) {
    server.registerTool(d.name, { description: describeTool(d), inputSchema: d.input }, async (args: unknown) => {
      try {
        const data = await call(d, args);
        // A picture is shown as one; the rest is JSON.
        if (d.name === 'snapshot') {
          const { png_base64, ...meta } = data as { png_base64: string };
          return { content: [{ type: 'image' as const, data: png_base64, mimeType: 'image/png' }, { type: 'text' as const, text: JSON.stringify(meta) }] };
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 1) }] };
      } catch (e) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) }], isError: true };
      }
    });
  }
  return server;
}

export async function runStdio(opts: McpOptions = {}): Promise<void> {
  await createMcpServer(opts).connect(new StdioServerTransport());
}
