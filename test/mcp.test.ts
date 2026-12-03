import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// A local fake of steamcommunity.com's public XML pages. The tests never touch real Steam.
const ID = '76561190000000001';
const PROFILE_XML = `<profile><steamID64>${ID}</steamID64><steamID><![CDATA[TestUser]]></steamID><onlineState>online</onlineState><privacyState>public</privacyState><avatarFull><![CDATA[http://x/a.jpg]]></avatarFull></profile>`;
const GAMES_XML = `<gamesList><games><game><appID>10</appID><name><![CDATA[Counter-Strike]]></name><hoursLast2Weeks>1.5</hoursLast2Weeks><hoursOnRecord>1,234.5</hoursOnRecord></game><game><appID>20</appID><name>Team Fortress</name></game></games></gamesList>`;

let mock: http.Server;
let mockUrl: string;
let web: ChildProcess;
let webPort: number;

before(async () => {
  mock = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/xml');
    if (req.url?.startsWith(`/${ID}/games/`)) return void res.end(GAMES_XML);
    if (req.url?.startsWith(`/${ID}/`)) return void res.end(PROFILE_XML);
    res.end('<response><error><![CDATA[The specified profile could not be found.]]></error></response>');
  }).listen(0);
  await once(mock, 'listening');
  mockUrl = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;

  webPort = 3200 + Math.floor(Math.random() * 500);
  web = spawn('node', ['bin/steam-mcp.mjs', '--http'], {
    env: { ...process.env, PORT: String(webPort), STEAM_COMMUNITY_URL: mockUrl, NODE_ENV: 'production', STEAM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise<void>((resolve, reject) => {
    web.stdout!.on('data', (d) => String(d).includes('Server running') && resolve());
    web.once('exit', () => reject(new Error('http server exited early')));
  });
});

after(() => {
  web?.kill();
  mock?.close();
});

async function checkTools(client: Client) {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['get_library', 'get_player_summary']);
  for (const t of tools) assert.equal(t.inputSchema.type, 'object');

  const summary = await client.callTool({ name: 'get_player_summary', arguments: { steam_id: ID } });
  assert.match(JSON.stringify(summary), /TestUser.*online.*Private: false/);

  const lib = await client.callTool({ name: 'get_library', arguments: { steam_id: ID } });
  assert.match(JSON.stringify(lib), /Counter-Strike \(1235h\)|Counter-Strike \(1234h\)/);
  assert.match(JSON.stringify(lib), /Team Fortress \(0h\)/);

  // clean errors, no credentials involved
  for (const name of ['get_player_summary', 'get_library']) {
    const none = await client.callTool({ name, arguments: {} });
    assert.equal(none.isError, true);
    assert.match(JSON.stringify(none), /No valid Steam ID/);
    const bad = await client.callTool({ name, arguments: { steam_id: 'not-an-id' } });
    assert.equal(bad.isError, true);
  }
  const missing = await client.callTool({ name: 'get_player_summary', arguments: { steam_id: '76561190000000002' } });
  assert.equal(missing.isError, true);
  assert.match(JSON.stringify(missing), /not found/i);
}

test('stdio transport via the bin entry (npx/npm start)', async () => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StdioClientTransport({
      command: 'node',
      args: ['bin/steam-mcp.mjs'],
      env: { ...(process.env as Record<string, string>), STEAM_COMMUNITY_URL: mockUrl, STEAM_USER_ID: '' },
      stderr: 'ignore'
    })
  );
  await checkTools(client);
  await client.close();
});

test('stdio uses STEAM_USER_ID as the default', async () => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StdioClientTransport({
      command: 'node',
      args: ['bin/steam-mcp.mjs'],
      env: { ...(process.env as Record<string, string>), STEAM_COMMUNITY_URL: mockUrl, STEAM_USER_ID: ID },
      stderr: 'ignore'
    })
  );
  assert.match(JSON.stringify(await client.callTool({ name: 'get_player_summary', arguments: {} })), /TestUser/);
  await client.close();
});

test('Streamable HTTP transport (/mcp)', async () => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${webPort}/mcp`)));
  await checkTools(client);
  await client.close();
});

test('SSE transport (/mcp/sse) works for two concurrent clients', async () => {
  const a = new Client({ name: 'a', version: '1' });
  const b = new Client({ name: 'b', version: '1' });
  await a.connect(new SSEClientTransport(new URL(`http://127.0.0.1:${webPort}/mcp/sse`)));
  await b.connect(new SSEClientTransport(new URL(`http://127.0.0.1:${webPort}/mcp/sse`)));
  await checkTools(a);
  await checkTools(b);
  await a.close();
  await b.close();
});

test('health check and OAuth discovery still work', async () => {
  const health = await (await fetch(`http://127.0.0.1:${webPort}/healthz`)).json();
  assert.equal((health as { ok: boolean }).ok, true);
  const meta = (await (await fetch(`http://127.0.0.1:${webPort}/.well-known/oauth-authorization-server`)).json()) as { token_endpoint: string };
  assert.match(meta.token_endpoint, /\/oauth\/token$/);
});
