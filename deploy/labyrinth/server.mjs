// The labyrinth.629fm.com relay: the desktop app's private server (app/lib/privateHost.mjs, bundled as host.mjs) run
// headless. The game's own relay (relay.mjs) runs in miniflare; the front on :7777 mints guest tokens
// (POST /private/token) and pipes every WebSocket upgrade to it. Rooms and the signing key live in /data.
// Access control is Caddy's (forward_auth to the raycaster's 629fm session): every player reaches the front through
// Caddy, so the front's per-address player cap sees one address and does not limit anything here.
import { Miniflare, supportedCompatibilityDate } from 'miniflare';
import { startHost } from './host.mjs';

const host = await startHost({
  dir: process.env.DATA_DIR ?? '/data',
  relayScript: new URL('./relay.mjs', import.meta.url).pathname,
  Miniflare,
  compatibilityDate: supportedCompatibilityDate,
  port: Number(process.env.PORT ?? 7777),
  maxPlayers: 10,
  name: process.env.SERVER_NAME ?? 'Labyrinth',
  listenHost: '0.0.0.0',
});
console.log(`relay up on :${host.port} (compatibility ${supportedCompatibilityDate})`);

let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: stopping relay`);
    await host.stop().catch((e) => console.error('stop failed:', e));
    process.exit(0);
  });
}
