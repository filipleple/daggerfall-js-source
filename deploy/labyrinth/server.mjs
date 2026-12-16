// The labyrinth.629fm.com relay: the game's own relay (relay.mjs, run in miniflare exactly as the desktop app's private
// server runs it, app/lib/privateHost.mjs) behind a front on :7777 that signs players in with their 629fm account.
//
// POST /private/token: the request's cookie is the raycaster's 629fm session (same site, Caddy passes it through);
// SESSION_URL (the raycaster's GET /session) says whose it is. The token's subject and name are that account's, never
// what the page asked for, so two players can't share a name and a name can't be taken. No session, no token.
// Every WebSocket upgrade is piped to the relay, which refuses a hello without a token signed by this host's key.
// Caddy's forward_auth gates /daggerfall/relay/* as well; the token check here does not depend on it.
// The world (Durable Object storage) and the signing key live in DATA_DIR.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Miniflare, supportedCompatibilityDate } from 'miniflare';
import { hostKeys, tokenMinter } from './host.mjs';

const DATA_DIR = process.env.DATA_DIR ?? '/data';
const PORT = Number(process.env.PORT ?? 7777);
const SESSION_URL = process.env.SESSION_URL ?? 'http://go-backend:8080/session';
const SERVER_NAME = process.env.SERVER_NAME ?? 'Labyrinth';
const TOKEN_TTL_S = 300;   // privateHost.mjs's token life; the relay is told the same bound below
const NAME_MAX = 24;       // src/net/wire.js NAME_MAX

const { privateKey, publicB64 } = await hostKeys(DATA_DIR);
const mint = tokenMinter(privateKey);
const mf = new Miniflare({
  modules: true,
  script: fs.readFileSync(new URL('./relay.mjs', import.meta.url), 'utf8'),
  compatibilityDate: supportedCompatibilityDate,
  durableObjects: { ROOMS: 'Room' },
  durableObjectsPersist: path.resolve(DATA_DIR, 'world'),
  bindings: { IDENTITY_PUBLIC_KEY: publicB64, IDENTITY_MAX_TTL_S: String(TOKEN_TTL_S) },
  host: '127.0.0.1',
  port: 0,
});
const relayPort = Number(new URL(String(await mf.ready)).port);

/** The 629fm account behind this request's cookie: `{ id, username }`, or null (with the session service's status). */
async function accountOf(req) {
  const cookie = req.headers.cookie;
  if (!cookie) return { user: null, status: 401 };
  try {
    const res = await fetch(SESSION_URL, { headers: { cookie }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { user: null, status: res.status === 403 ? 403 : res.status >= 500 ? 503 : 401 };
    const u = await res.json();
    return Number.isSafeInteger(u?.id) && typeof u?.username === 'string' && u.username ? { user: u } : { user: null, status: 503 };
  } catch (e) {
    console.warn('session check failed:', e?.message ?? e);
    return { user: null, status: 503 };
  }
}

/** A 629fm username as a display name the relay accepts: printable ASCII, at most NAME_MAX. */
const displayName = (username) => [...username].filter((ch) => ch >= ' ' && ch <= '~').join('').trim().slice(0, NAME_MAX);

const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (req.method === 'GET' && url.pathname === '/private/info') { send(res, 200, { ok: true, name: SERVER_NAME }); return; }
  if (req.method === 'POST' && url.pathname === '/private/token') {
    req.resume();   // the page's own subject and name are not used
    const { user, status } = await accountOf(req);
    if (!user) { send(res, status, { error: status === 503 ? 'accounts unavailable' : 'not signed in' }); return; }
    const n = displayName(user.username);
    const tok = n ? await mint({ s: `u629_${user.id}`, n }).catch(() => null) : null;
    if (!tok) { console.warn(`no token for 629fm user ${user.id} (${JSON.stringify(user.username)}): name not accepted`); send(res, 400, { error: 'bad name' }); return; }
    send(res, 200, { tok });
    return;
  }
  send(res, 404, { error: 'no such path' });
});

/** The upgrade's request line and headers, as they came, for the relay's port. */
function headOf(req) {
  let s = `${req.method} ${req.url} HTTP/1.1\r\n`;
  for (let i = 0; i < req.rawHeaders.length; i += 2) s += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
  return s + '\r\n';
}

server.on('upgrade', (req, sock, head) => {
  const up = net.connect(relayPort, '127.0.0.1', () => { up.write(headOf(req)); if (head?.length) up.write(head); sock.pipe(up); up.pipe(sock); });
  const end = () => { sock.destroy(); up.destroy(); };
  up.on('error', end); sock.on('error', end); up.on('close', end); sock.on('close', end);
});

server.listen(PORT, '0.0.0.0', () => console.log(`relay up on :${PORT} (compatibility ${supportedCompatibilityDate}, sessions from ${SESSION_URL})`));

let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: stopping relay`);
    server.close();
    server.closeAllConnections?.();
    await mf.dispose().catch((e) => console.error('stop failed:', e));
    process.exit(0);
  });
}
