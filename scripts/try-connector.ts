// Tries the connector for AI apps (docs/mcp-server.md) on this computer, with nothing deployed and none of your documents: `pnpm try:connector`.
//
// It runs the Worker in its offline mode with a few sample documents, kept in .cache/try-connector, and puts a small proxy in front of it
// that lets only the connector's own addresses through. To let Claude reach it, run a tunnel to the proxy yourself
// (`ssh -R 80:localhost:3160 nokey@localhost.run`) and add https://<the tunnel's name>/api/mcp as a custom connector. Not a Cloudflare quick
// tunnel: trycloudflare.com answers 403 to Claude's requests (user agent `Claude-User`), so sign-in works and the tools never load.
//
// Anyone who has the tunnel's address counts as signed in here, which is why this never uses real documents or settings: it reads
// neither .dev.vars nor the dev or production databases.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = path.join(root, 'server');
const cache = path.join(root, '.cache/try-connector');
const PORT = Number(process.env.TRY_PORT ?? 3160);
const WORKER = PORT + 1;
const SAMPLES: [name: string, text: string][] = [
  ['Lentil soup.md', '# Lentil soup\n\nRed lentils, cumin, lemon. Simmer for 30 minutes and add the lemon at the end.'],
  ['Orcas trip.md', '# Orcas trip\n\nThe ferry leaves Anacortes at 9:05 in the morning. Be there 45 minutes early.\n\n- Bring the blue tent\n- Dinner is booked for 7 on Saturday'],
  ['Book club.md', '# Book club\n\nNext month is Middlemarch. Priya is hosting, and we read up to chapter 20.'],
];

mkdirSync(cache, { recursive: true });
mkdirSync(path.join(server, '.no-assets'), { recursive: true });
// An empty env file, named outright, so wrangler doesn't pick up .dev.vars and its real keys.
const noSecrets = path.join(cache, 'empty.env');
writeFileSync(noSecrets, '');
const common = ['--config', 'wrangler.jsonc', '--env', 'local', '--persist-to', cache];
const migrated = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DIRECTORY', '--local', ...common], { cwd: server, encoding: 'utf8', env: { ...process.env, CI: '1' } });
if (migrated.status !== 0) {
  console.error(migrated.stdout, migrated.stderr);
  process.exit(1);
}
const vars = ['--var', 'MCP_EMAILS:sample@example.com', '--var', 'DEV_USER:sample@example.com'];
const worker = spawn('pnpm', ['exec', 'wrangler', 'dev', '--port', String(WORKER), '--inspector-port', '0', '--env-file', noSecrets, ...common, ...vars], { cwd: server, stdio: ['ignore', 'ignore', 'inherit'] });
worker.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => worker.kill('SIGTERM'));
process.on('exit', () => worker.kill('SIGTERM'));

const api = `http://localhost:${WORKER}`;
const here = `http://localhost:${PORT}`;
for (let i = 0; ; i++) {
  if (await fetch(`${api}/api/health`).then((r) => r.ok, () => false)) break;
  if (i > 120) throw new Error('the Worker did not start');
  await new Promise((resolve) => setTimeout(resolve, 500));
}
const headers = { 'x-dev-origin': here, origin: here };
const existing = (await (await fetch(`${api}/api/documents`, { headers })).json()) as unknown[];
if (!existing.length) for (const [name, text] of SAMPLES) await fetch(`${api}/api/documents?name=${encodeURIComponent(name)}`, { method: 'POST', headers, body: text });

createServer((incoming, outgoing) => {
  const url = URL.parse(incoming.url ?? '/', here);
  if (!url || !/^\/(api\/mcp$|api\/oauth\/|\.well-known\/oauth-)/.test(url.pathname)) return void outgoing.writeHead(404).end('Only the connector is here.');
  const host = incoming.headers.host ?? '';
  const origin = /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? `http://${host}` : `https://${host}`;
  console.log(`${incoming.method} ${url.pathname}`);
  const forward = request({ host: 'localhost', port: WORKER, method: incoming.method, path: url.pathname + url.search, headers: { ...incoming.headers, host: `localhost:${WORKER}`, 'x-dev-origin': origin } }, (answer) => {
    outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(outgoing);
  });
  forward.on('error', () => (outgoing.headersSent ? outgoing.destroy() : void outgoing.writeHead(502).end()));
  incoming.on('error', () => forward.destroy());
  incoming.pipe(forward);
}).listen(PORT, 'localhost', () => {
  const sample = new URLSearchParams({ response_type: 'code', client_id: 'claude', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: 'A'.repeat(43), code_challenge_method: 'S256' });
  console.log(`
The connector is running with ${SAMPLES.length} sample documents (Ctrl+C stops it).

  The page Claude opens:  ${here}/api/oauth/authorize?${sample}
  See and disconnect:     ${here}/api/oauth/connections
  For Claude to reach it: ssh -R 80:localhost:${PORT} nokey@localhost.run
                          then add https://<the name it prints>/api/mcp as a custom connector
`);
});
