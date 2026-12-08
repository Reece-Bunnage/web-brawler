// Real WebSocket rooms verify arena sizing and moving geometry reach all peers.
// Run with: node test/arenas.online.test.js
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { MSG, join, ready, setMode, startMatch } from '../shared/protocol.js';
import { createInitialState } from '../shared/simulation.js';
import { arenaLevel } from '../shared/arenas.js';
import { LEVELS } from '../shared/levels.js';

async function until(check, label) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const cases = LEVELS.filter((l) => l.tag === 'saber').flatMap((l) =>
  (l.id === 'reactor' ? [2, 4, 8] : [2, 8]).map((count) => ({ id: l.id, count })));
for (const { id, count } of cases) {
  const configs = Array.from({ length: count }, (_, i) => ({ id: `p${i}` }));
  let seed = 1;
  while (LEVELS[createInitialState(configs, seed, null, 'saber').levelIndex].id !== id) seed++;
  const port = 3160 + count;
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), GAME_SEED: String(seed) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let started = false;
  server.stdout.on('data', (data) => { if (String(data).includes('listening')) started = true; });
  const clients = [];
  try {
    await until(() => started, 'server listening');
    for (let i = 0; i < count; i++) {
      const ws = new WebSocket(`ws://localhost:${port}`);
      const client = { ws, messages: [] };
      clients.push(client);
      ws.on('message', (data) => client.messages.push(JSON.parse(data)));
      ws.on('open', () => ws.send(JSON.stringify(join(`Player ${i}`))));
      await until(() => client.messages.some((m) => m.type === MSG.WELCOME), 'join');
    }
    const host = clients[0];
    host.ws.send(JSON.stringify(setMode('saber')));
    await until(() => clients.every((c) => c.messages.some((m) =>
      m.type === MSG.LOBBY_STATE && m.modeId === 'saber')), 'mode broadcast');
    for (const c of clients) c.ws.send(JSON.stringify(ready(true)));
    await until(() => host.messages.some((m) => m.type === MSG.LOBBY_STATE
      && m.players.length === count && m.players.every((p) => p.ready)), 'ready room');
    host.ws.send(JSON.stringify(startMatch()));
    await until(() => clients.every((c) => c.messages.some((m) =>
      m.type === MSG.SNAPSHOT && m.phase === 'playing' && m.arena?.frame > 10)), 'moving arena');
    const expected = count === 2 ? 'compact' : count === 4 ? 'standard' : 'expanded';
    for (const c of clients) {
      const snaps = c.messages.filter((m) => m.type === MSG.SNAPSHOT);
      const snap = snaps.at(-1);
      assert.equal(snap.arena.size, expected);
      assert.equal(snap.fighters.length, count);
      assert.ok(snap.fighters.every((f) => f.alive));
      assert.equal(LEVELS[snap.levelIndex].id, id);
      assert.ok(snaps.filter((s) => s.phase === 'countdown').every((s) => s.arena.frame === 0));
      assert.ok(snap.arena.crystals && snap.arena.bridges, 'round-local terrain state reaches clients');
      assert.ok(Array.isArray(snap.killFeed), 'authoritative kill feed reaches clients');
      assert.ok(Array.isArray(snap.roundHighlights), 'authoritative highlights reach clients');
      const resolved = arenaLevel(snap);
      assert.ok(resolved.width > 0 && resolved.height > 0);
    }
    const reference = host.messages.find((m) => m.type === MSG.SNAPSHOT && m.arena?.frame > 10);
    await until(() => clients.every((c) => c.messages.some((m) => m.type === MSG.SNAPSHOT
      && m.tick === reference.tick && m.arena.frame === reference.arena.frame)), 'peers agree on arena clock');
    console.log(`saber arena online: ${id}, ${count} players, ${expected} layout passed`);
  } finally {
    for (const c of clients) c.ws.terminate();
    server.kill();
  }
}
