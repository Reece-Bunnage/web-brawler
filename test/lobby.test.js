import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { PLAYER_COLORS, colorFor, normalizeSettings, SABER_MAPS } from '../shared/lobby.js';
import { createInitialState, stepGame } from '../shared/simulation.js';
import { LEVELS } from '../shared/levels.js';
import { DT } from '../shared/constants.js';

const room = new Room();
const socket = () => ({ OPEN: 1, readyState: 1, messages: [], send(raw) { this.messages.push(JSON.parse(raw)); }, close() {} });
const a = socket(), b = socket();
room.handleJoin(a, { name: 'Alice' });room.handleJoin(b, { name: 'Bob' });
const [alice, bob] = [...room.players.values()];
const send = (s, type, extra = {}) => room.handleMessage(s, JSON.stringify({ type, ...extra }));
send(a, 'SET_MODE', { modeId: 'saber' });
send(b, 'SET_SETTINGS', { settings: { roundWins: 10 } });
assert.equal(room.settings.roundWins, 5, 'only host sets rules');
send(a, 'READY', { ready: true });send(b, 'READY', { ready: true });
send(a, 'SET_SETTINGS', { settings: { roundWins: 10, teams: 'always', map: SABER_MAPS[0].id } });
assert.ok([...room.players.values()].every(p => !p.ready), 'rule changes reset ready');
assert.equal(b.messages.at(-1).settings.roundWins, 10, 'rules broadcast to guest');
send(b, 'SELECT_COLOR', { colorId: alice.colorId });
assert.equal(bob.colorId, 'red', 'taken color rejected');
send(b, 'SELECT_COLOR', { colorId: 'invalid' });assert.equal(bob.colorId, 'red');
send(a, 'READY', { ready: true });send(b, 'READY', { ready: true });
send(b, 'SELECT_COLOR', { colorId: 'green' });
assert.equal(alice.ready, true, 'another player changing color keeps your ready check');
assert.equal(bob.ready, false, 'changing your color clears only your ready check');
assert.equal(b.messages.at(-1).players.find(p => p.id === bob.id).colorId, 'green');
send(a, 'READY', { ready: true });send(b, 'READY', { ready: true });
send(b, 'SELECT_COLOR', { colorId: 'green' });
send(a, 'SET_SETTINGS', { settings: room.settings });
send(a, 'SET_MODE', { modeId: 'saber' });
assert.ok([...room.players.values()].every(p => p.ready), 'unchanged selections do not reset ready checks');
send(a, 'START_MATCH');assert.equal(room.game, null, 'team game requires both sides');
send(b, 'SELECT_COLOR', { colorId: 'gold' });
send(a, 'READY', { ready: true });send(b, 'READY', { ready: true });
send(a, 'START_MATCH');
try {
  assert.ok(room.game, 'host can start with both sides');
  assert.equal(room.game.state.settings.roundWins, 10);
  assert.equal(room.game.state.teamRound, true);
  assert.equal(room.game.state.fighters[alice.id].team, 'light');
  assert.equal(room.game.state.fighters[bob.id].team, 'dark');
  assert.equal(room.game.state.fighters[bob.id].color, colorFor('gold').color);
  room.game.broadcastSnapshot();
  assert.equal(b.messages.at(-1).settings.roundWins, 10);
  assert.equal(b.messages.at(-1).fighters.find(f => f.id === bob.id).colorId, 'gold');
  send(b, 'SELECT_COLOR', { colorId: 'orange' });assert.equal(bob.colorId, 'gold', 'cannot change mid-match');
} finally { room.game?.stop(); }
room.onMatchOver();
assert.equal(room.settings.roundWins, 10, 'rematch keeps rules');
assert.equal(bob.colorId, 'gold', 'rematch keeps color');
room.handleDisconnect(b);
const c = socket();room.handleJoin(c, { name: 'Casey' });
send(c, 'SELECT_COLOR', { colorId: 'gold' });
assert.equal([...room.players.values()].at(-1).colorId, 'gold', 'departed colors are released');

assert.deepEqual(normalizeSettings({ roundWins: -1, teams: 'bad', map: '../server.js' }), { roundWins: 5, teams: 'mixed', map: 'random' });
const configs = PLAYER_COLORS.map((c, i) => ({ id: 'p' + i, colorId: c.id }));
for (const count of [2, 3, 4, 5, 6, 7, 8]) {
  let s = createInitialState(configs.slice(0, count), 7, null, 'saber', { teams: 'always', roundWins: 10, map: SABER_MAPS[0].id });
  for (let round = 0; round < 3; round++) {
    assert.equal(s.teamRound, true);
    const fighters = Object.values(s.fighters);
    const masters = fighters.filter(f => f.isMaster);
    assert.equal(masters.length, count % 2);
    for (const f of fighters) {
      if (f.preferredSide !== 'random') assert.equal(f.team, colorFor(f.colorId).side);
      if (f.isMaster) assert.ok(fighters.filter(g => g.team === f.team).length < count / 2);
      assert.equal(f.hp, f.isMaster ? 200 : 100);
      assert.equal(f.throwsLeft, f.isMaster ? 8 : 5);
    }
    assert.equal(new Set(Object.values(s.fighters).map(f => f.x)).size, count, 'distinct team spawns');
    assert.equal(LEVELS[s.levelIndex].id, SABER_MAPS[0].id, 'fixed map survives round resets');
    s.phase = 'roundEnd';s.roundEndTimer = 1;s = stepGame(s, {}, DT);
  }
  s.fighters.p0.roundWins = 5;s.phase = 'roundEnd';s.roundEndTimer = 1;
  s = stepGame(s, {}, DT);assert.equal(s.phase, 'countdown', 'first to ten does not end at five');
  s.fighters.p0.roundWins = 10;s.phase = 'roundEnd';s.roundEndTimer = 1;
  s = stepGame(s, {}, DT);assert.equal(s.phase, 'ended');
}
const selected = ['purple', 'gold'].map(colorId => ({id: colorId, colorId}));
let duel = createInitialState(selected, 15, null, 'saber', { teams: 'always' });
for (let round = 0; round < 24; round++) {
  assert.ok(duel.teamRound);
  assert.equal(duel.fighters.purple.team, 'light');
  assert.equal(duel.fighters.gold.team, 'dark');
  duel.phase = 'roundEnd';
  duel.roundEndTimer = 1;
  duel = stepGame(duel, {}, DT);
}
const solo = createInitialState(configs, 7, null, 'saber', { teams: 'off' });assert.equal(solo.teamRound, false);
for(let seed=1;seed<20;seed++) {
  const s = createInitialState(configs, seed, null, 'saber', { teams: 'mixed' });
  if(s.teamRound) for(const f of Object.values(s.fighters)) {
    if(f.preferredSide !== 'random') assert.equal(f.team, colorFor(f.colorId).side);
  }
}
console.log('Lobby colors, permissions, settings, sides, snapshots, rematches, maps and win targets passed.');
