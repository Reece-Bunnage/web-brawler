import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { MSG, join, ready, setMode, startMatch } from '../shared/protocol.js';

async function until(check, label, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const latest = (c) => c.messages.findLast((m) => m.type === MSG.SNAPSHOT);

for (const count of [1, 2, 8]) {
  const port = 3190 + count;
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), GAME_SEED: '9' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let started = false;
  server.stdout.on('data', (d) => { if (String(d).includes('listening')) started = true; });
  const clients = [];
  try {
    await until(() => started, 'server starts');
    for (let i = 0; i < count; i++) {
      const ws = new WebSocket(`ws://localhost:${port}`), c = { ws, messages: [] };
      clients.push(c);
      ws.on('message', (d) => { const m = JSON.parse(d);c.messages.push(m);if (m.type === MSG.WELCOME) c.id = m.yourId; });
      ws.on('open', () => ws.send(JSON.stringify(join(`Ally ${i + 1}`))));
      await until(() => c.id, 'player joins');
    }
    const host = clients[0];
    if (count === 1) {
      host.ws.send(JSON.stringify(ready(true)));host.ws.send(JSON.stringify(startMatch()));
      await until(() => host.messages.some((m) => m.type === MSG.ERROR), 'PvP still requires two humans');
      assert.ok(!host.messages.some((m) => m.type === MSG.MATCH_START));
    }
    host.ws.send(JSON.stringify(setMode('survival')));
    for (const c of clients) c.ws.send(JSON.stringify(ready(true)));
    await until(() => host.messages.some((m) => m.type === MSG.LOBBY_STATE && m.modeId === 'survival'
      && m.players.length === count && m.players.every((p) => p.ready)), 'co-op room ready');
    host.ws.send(JSON.stringify(startMatch()));
    await until(() => clients.every((c) => latest(c)?.fighters.some((f) => f.isNpc)), 'NPC snapshots reach everyone');
    for (const c of clients) {
      const s = latest(c);
      assert.equal(s.modeId, 'survival');assert.equal(s.survival.wave, 1);
      assert.equal(s.fighters.filter((f) => !f.isNpc).length, count);
      assert.ok(s.fighters.filter((f) => !f.isNpc).every((f) => f.team === 'players' && f.weaponId === 'katana' && f.maxHp === 150));
      assert.ok(s.fighters.some((f) => f.isNpc && f.team === 'enemies' && f.spawnFrames > 0));
      assert.equal(s.drops.length, 0);
    }
    await until(() => host.messages.some((m) => m.type === MSG.SNAPSHOT
      && m.fighters.some((f) => f.isNpc && f.attackWindup > 0)), 'AI pursues and warns before attacking');
    const reference = host.messages.find((m) => m.type === MSG.SNAPSHOT && m.fighters.some((f) => f.isNpc && f.attackWindup > 0));
    await until(() => clients.every((c) => c.messages.some((m) => m.type === MSG.SNAPSHOT
      && m.tick === reference.tick && m.fighters.some((f) => f.attackWindup > 0))), 'same NPC warning reaches all clients');
    if (count === 1) {
      await until(() => latest(host)?.fighters.find((f) => f.id === host.id)?.hp < 150, 'finite NPC damage');
      assert.ok(latest(host).fighters.find((f) => f.id === host.id).hp > 0, 'one NPC swing does not kill a human');
    }
    if (count === 2) {
      clients[1].ws.terminate();
      await until(() => latest(host)?.fighters.filter((f) => !f.isNpc).length === 1, 'one remaining human continues');
      assert.ok(!host.messages.some((m) => m.type === MSG.MATCH_END));
    }
    console.log(`Sword Survival online: ${count} humans, NPC spawn/AI/telegraph synchronization passed`);
  } finally {
    for (const c of clients) c.ws.terminate();server.kill();
  }
}
