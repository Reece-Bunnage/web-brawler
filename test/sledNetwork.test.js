import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { Room } from '../server/room.js';
import { SLED, inkUsed } from '../shared/sled.js';

// Exercise actual WebSocket messages, including the return to the lobby.
const server = http.createServer();
const wss = new WebSocketServer({ server });
const room = new Room();
wss.on('connection', socket => room.addConnection(socket));
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const clients = [];
const testTrack = [
  [[130, 320], [220, 320], [480, 470], [600, 480], [760, 400]],
  [[920, 660], [1400, 740], [2000, 740], [2600, 650], [3300, 650]],
];
async function client(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  clients.push(ws);
  const messages = [], waiting = new Set();
  ws.on('message', raw => {
    const msg = JSON.parse(raw); messages.push(msg);
    for (const listener of waiting) listener(msg);
  });
  await once(ws, 'open');
  const send = msg => ws.send(JSON.stringify(msg));
  const receive = predicate => {
    const existing = messages.find(predicate); if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(listener); reject(new Error('Timed out awaiting sled message')); }, 3000);
      const listener = msg => { if (predicate(msg)) { clearTimeout(timer); waiting.delete(listener); resolve(msg); } };
      waiting.add(listener);
    });
  };
  send({ type: 'JOIN', name });
  const welcome = await receive(m => m.type === 'WELCOME');
  return { send, receive, messages, id: welcome.yourId };
}
try {
  const a = await client('Alice'), b = await client('Bob');
  a.send({ type: 'SET_MODE', modeId: 'sled' });
  await b.receive(m => m.type === 'LOBBY_STATE' && m.modeId === 'sled');
  a.send({ type: 'READY', ready: true }); b.send({ type: 'READY', ready: true });
  await a.receive(m => m.type === 'LOBBY_STATE' && m.players.every(p => p.ready));
  a.send({ type: 'START_MATCH' });
  const [startA, startB] = await Promise.all([
    a.receive(m => m.type === 'MATCH_START'), b.receive(m => m.type === 'MATCH_START'),
  ]);
  assert.equal(startA.modeId, 'sled'); assert.equal(startB.modeId, 'sled');
  a.send({ type: 'SLED_ACTION', action: 'track', track: [[[0, 0], [3600, 0], [3600, 1800]]] });
  const clipped = await a.receive(m => m.type === 'SLED_STATE' && m.track && inkUsed(m.track) >= SLED.ink - 0.01);
  assert.ok(inkUsed(clipped.track) <= SLED.ink + 1e-8, 'ink limit is authoritative over WebSockets');
  a.send({ type: 'SLED_ACTION', action: 'track', track: [] });
  await a.receive(m => m.type === 'SLED_STATE' && m.track?.length === 0);
  assert.ok(b.messages.filter(m => m.type === 'SLED_STATE').every(m => m.track === undefined || m.track.length === 0));
  b.send({ type: 'SLED_ACTION', action: 'test' });
  await b.receive(m => m.type === 'SLED_STATE' && m.testing);
  a.send({ type: 'SLED_ACTION', action: 'submit' });
  await a.receive(m => m.type === 'ERROR' && m.message.includes('Land a jump'));
  a.send({ type: 'SLED_ACTION', action: 'track', track: testTrack });
  a.send({ type: 'SLED_ACTION', action: 'test' });
  await a.receive(m => m.type === 'SLED_STATE' && m.testing);
  for (let i = 0; i < 300; i++) room.game.state.step();
  a.send({ type: 'SLED_ACTION', action: 'submit', name: 'Big Air' });
  await a.receive(m => m.type === 'SLED_STATE' && m.submitted);
  a.send({ type: 'SLED_ACTION', action: 'input', lean: -1 });
  room.game.state.remaining = 1;
  room.game.state.step(); // build -> preview
  assert.equal(room.game.state.order.length, 1, 'only explicit submissions enter the tour');
  assert.equal(room.game.state.trackName, 'Big Air');
  room.game.state.remaining = 1;
  room.game.state.step(); // preview -> first attempt
  a.send({ type: 'SLED_ACTION', action: 'restart' });
  await a.receive(m => m.type === 'SLED_STATE' && m.phase === 'ride' && m.players.find(p => p.id === a.id)?.attempt === 2);
  a.send({ type: 'SLED_ACTION', action: 'restart' });
  const done = await a.receive(m => m.type === 'SLED_STATE' && m.phase === 'ride' && m.players.find(p => p.id === a.id)?.finished);
  assert.equal(done.players.find(p => p.id === a.id).attempt, 2, 'only two scored attempts are available online');
  // Fast-forward phase boundaries without changing production timers.
  while (room.game) {
    room.game.state.remaining = 1;
    room.game.accumulator = 17;
    room.game.lastTime = performance.now();
    room.game.pump();
  }
  const end = await a.receive(m => m.type === 'MATCH_END');
  assert.equal(end.modeId, 'sled'); assert.equal(end.standings.length, 2);
  assert.equal(end.standings.find(p => p.id === a.id).mapScore, 0);
  assert.equal(end.standings.find(p => p.id === b.id).mapScore, null);
  await b.receive(m => m.type === 'MATCH_END');
  assert.ok([...room.players.values()].every(p => !p.ready));
  assert.equal(room.game, null);
  console.log('Sketch Sled WebSockets: two-client start, private drafts, testing, tour completion, standings and lobby reset passed.');
} finally {
  room.game?.stop();
  for (const ws of clients) ws.terminate();
  await new Promise(resolve => wss.close(resolve));
  await new Promise(resolve => server.close(resolve));
}
