import assert from 'node:assert/strict';
import { createInitialState, stepGame, predictFighterStep, EMPTY_INPUT } from '../shared/simulation.js';
import { DT, FIGHTER_HURTBOX } from '../shared/constants.js';
import { LEVELS } from '../shared/levels.js';
import { GameServer } from '../server/gameServer.js';
const input = p => ({ ...EMPTY_INPUT, ...p });
for (let count = 2; count <= 8; count++) {
  const configs = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, colorId: 'red' }));
  let s = createInitialState(configs, count, null, 'juggernaut', { teams: 'off' });
  assert.deepEqual(s, createInitialState(configs, count, null, 'juggernaut', { teams: 'off' }));
  const turns = new Set();
  for (let round = 0; round < count; round++) {
    const all = Object.values(s.fighters), jedi = all.find(f => f.isJedi), squad = all.filter(f => !f.isJedi);
    assert.equal(all.filter(f => f.isJedi).length, 1);assert.ok(!turns.has(jedi.id));turns.add(jedi.id);
    assert.equal(jedi.weaponId, 'saber');assert.equal(jedi.hp, 150 + 50 * (count - 2));
    assert.equal(jedi.team, 'dark');assert.equal(jedi.facing, -1);
    assert.ok(squad.every(f => f.hp === 100 && f.weaponId === 'blaster' && f.blasterAmmo === 12 && f.team === 'light'));
    assert.ok(squad.every(f => f.x < jedi.x));
    assert.equal(new Set(all.map(f => `${f.x},${f.y}`)).size, count);
    s.phase = 'roundEnd';s.roundEndTimer = 1;s = stepGame(s, {}, DT);
  }
  assert.equal(turns.size, count);
}
function setup() {
  const s = createInitialState([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 3, 0, 'juggernaut');s.phase = 'playing';
  const jedi = Object.values(s.fighters).find(f => f.isJedi), squad = Object.values(s.fighters).filter(f => !f.isJedi);
  [jedi, ...squad].forEach((f, i) => Object.assign(f, { x: 400 + i * 120, y: LEVELS[0].solids[0].y - FIGHTER_HURTBOX.h / 2, onGround: true }));
  return { s, jediId: jedi.id, trooperId: squad[0].id, allyId: squad[1].id };
}
let { s, jediId, trooperId, allyId } = setup();
s = stepGame(s, { [trooperId]: input({ swap: true }), [jediId]: input({ swap: true }) }, DT);
assert.equal(s.fighters[trooperId].weaponId, 'blaster');assert.equal(s.fighters[jediId].weaponId, 'saber');
s.fighters[trooperId].blasterAmmo = 1;
s = stepGame(s, { [trooperId]: input({ shoot: true, aimY: -1 }) }, DT);
assert.equal(s.fighters[trooperId].blasterAmmo, 0);assert.equal(s.fighters[trooperId].weaponId, 'blaster');
s = stepGame(s, {}, DT);assert.equal(s.fighters[trooperId].reloadFrames, 90);
for (let i = 0; i < 89; i++) s = stepGame(s, {}, DT);
assert.equal(s.fighters[trooperId].blasterAmmo, 0);
s = stepGame(s, {}, DT);assert.equal(s.fighters[trooperId].blasterAmmo, 12);
s.fighters[trooperId].blasterAmmo = 4;
s = stepGame(s, { [trooperId]: input({ force: true, shoot: true }) }, DT);
assert.equal(s.fighters[trooperId].reloadFrames, 90);assert.equal(s.fighters[trooperId].blasterAmmo, 4, 'manual reload prevents shooting');
const predicted = structuredClone(s.fighters[trooperId]);
for (let i = 0; i < 95; i++) {
  predictFighterStep(predicted, EMPTY_INPUT, s.levelIndex, s.modeId, structuredClone(s.arena));s = stepGame(s, {}, DT);
  assert.equal(predicted.blasterAmmo, s.fighters[trooperId].blasterAmmo);assert.equal(predicted.reloadFrames, s.fighters[trooperId].reloadFrames);
}

({ s, jediId, trooperId, allyId } = setup());
const ally = s.fighters[allyId];
s.projectiles.push({ id: 99, ownerId: trooperId, weaponId: 'blaster', x: ally.x - 5, y: ally.y, vx: 12, vy: 0, life: 100 });
s = stepGame(s, {}, DT);assert.equal(s.fighters[allyId].hp, 100);assert.equal(s.projectiles.length, 1, 'bolts pass through allies');
// Fallen squad members still receive team points when the Jedi is defeated.
s.fighters[allyId].alive = false;s.fighters[jediId].alive = false;
s = stepGame(s, {}, DT);assert.equal(s.phase, 'roundEnd');assert.equal(s.roundWinnerTeam, 'light');
assert.equal(s.fighters[trooperId].roundWins, 1);assert.equal(s.fighters[allyId].roundWins, 1);
({ s, jediId, trooperId, allyId } = setup());
s.fighters[trooperId].alive = false;s.fighters[allyId].alive = false;
s = stepGame(s, {}, DT);assert.equal(s.roundWinnerTeam, 'dark');assert.equal(s.fighters[jediId].roundWins, 1);

const room = { broadcast(msg) { this.last = msg; }, sendTo() {} };
const game = new GameServer(room, [{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'juggernaut');
game.broadcastSnapshot();assert.equal(room.last.fighters.filter(f => f.isJedi).length, 1);
game.removePlayer(room.last.fighters.find(f => f.isJedi).id);game.state.phase = 'playing';game.tick();
assert.equal(game.state.roundWinnerTeam, 'light', 'Jedi disconnect forfeits round');
console.log('Jedi Juggernaut: 2–8 roles, fair rotation, scaled health, fixed weapons, reloads, allies, team scoring, prediction, snapshots and disconnects passed.');
