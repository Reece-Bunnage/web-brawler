import assert from 'node:assert/strict';
import { createInitialState, stepGame, predictFighterStep, EMPTY_INPUT } from '../shared/simulation.js';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import { DT, FIGHTER_HURTBOX, PARRY_WINDOW, BLOCK_MAX_FRAMES } from '../shared/constants.js';
import { LEVELS } from '../shared/levels.js';
import { GameServer } from '../server/gameServer.js';

const input = p => ({ ...EMPTY_INPUT, ...p });
const step = (s, a = {}, b = {}) => stepGame(s, { a: input(a), b: input(b) }, DT);
const run = (s, n, a = {}, b = {}) => { for (let i = 0; i < n; i++) s = step(s, a, b);return s; };
function duel() {
  const s = createInitialState([{ id: 'a' }, { id: 'b' }], 7, 0, 'blaster');s.phase = 'playing';
  for (const [id, x] of [['a', 400], ['b', 700]]) Object.assign(s.fighters[id], {
    x, y: LEVELS[0].solids[0].y - FIGHTER_HURTBOX.h / 2, onGround: true, weaponId: 'saber', hasSaber: true });
  return s;
}
function bolt(s, x = s.fighters.b.x - 25, vx = 12) {
  s.projectiles.push({ id: s.nextEntityId++, weaponId: 'blaster', ownerId: 'a', x,
    y: s.fighters.b.y - 12, vx, vy: 0, life: 110 });
}
let s = createInitialState([{ id: 'a' }, { id: 'b' }], 8, null, 'blaster', { teams: 'always' });
assert.equal(s.teamRound, false);assert.equal(LEVELS[s.levelIndex].tag, 'saber');
assert.equal(s.fighters.a.weaponId, 'blaster');assert.equal(s.fighters.a.blasterAmmo, 12);assert.equal(s.fighters.a.hasSaber, false);
s.phase='playing';s = step(s, { swap: true });assert.equal(s.fighters.a.weaponId, 'blaster', 'no saber before pickup');
s.drops.push({id:998,weaponId:'saber',x:s.fighters.a.x,y:s.fighters.a.y,landed:true});
s=step(s);assert.equal(s.fighters.a.hasSaber,true);assert.equal(s.fighters.a.weaponId,'blaster','pickup keeps rifle equipped');
s=step(s,{swap:true});assert.equal(s.fighters.a.weaponId,'saber','pickup unlocks swapping');
s = duel();s.fighters.a.hasSaber=false;s.nextSpawnTimer = 1;s = step(s);
assert.equal(s.drops[0].weaponId, 'saber');assert.ok(s.drops[0].y < 0, 'sabers enter from sky');
s = run(s, 220);assert.ok(s.drops[0].landed, 'sabers land on surfaces');
s.drops[0].x = s.fighters.a.x;s.drops[0].y = s.fighters.a.y;
s = step(s);assert.equal(s.fighters.a.hasSaber, true);assert.equal(s.fighters.a.weaponId, 'saber');
s = step(s, { swap: true });assert.equal(s.fighters.a.weaponId, 'blaster');
s = run(s, 15, { swap: true });assert.equal(s.fighters.a.weaponId, 'blaster', 'held Tab does not repeat');
s = step(s, { shoot: true, aimX: -1 });assert.equal(s.fighters.a.blasterAmmo, 11);
s.drops.push({ id: 999, weaponId: 'saber', x: s.fighters.a.x, y: s.fighters.a.y, landed: true });
s = step(s);assert.equal(s.fighters.a.blasterAmmo, 11, 'duplicate saber does not refill rifle');assert.ok(s.drops.some(d=>d.id===999));
s.fighters.a.blasterAmmo = 1;s.fighters.a.fireCooldown = 0;
s = step(s, { shoot: true, aimX: -1 });assert.equal(s.fighters.a.blasterAmmo, 0);
assert.equal(s.fighters.a.weaponId, 'blaster', 'empty rifle stays equipped to reload');
s = step(s);assert.equal(s.fighters.a.reloadFrames,90);
s=run(s,90);assert.equal(s.fighters.a.blasterAmmo,12);
s = step(s, { swap: true });assert.equal(s.fighters.a.weaponId, 'saber');

s = duel();s.fighters.a.weaponId = 'blaster';s.fighters.a.blasterAmmo = 12;
s = step(s, { shoot: true, aimX: 1 });s = run(s, 30);
assert.equal(s.fighters.b.hp, 66, 'one bolt deals 34');
for (let i = 0; i < 2; i++) { s = step(s, { shoot: true, aimX: 1 });s = run(s, 30); }
assert.equal(s.fighters.b.alive, false, 'three bolts eliminate');

s = duel();s.fighters.a.hp = 34;bolt(s);
s = step(s, {}, { block: true, aimX: -1 });
assert.ok(s.events.some(e => e.type === 'saberBlock' && e.parry));
assert.equal(s.projectiles[0].ownerId, 'b');assert.equal(s.projectiles[0].vx, -12);
assert.equal(s.fighters.b.hp, 100);
let returned = false;
for (let i = 0; i < 35; i++) { s = step(s);returned ||= s.events.some(e => e.type === 'returnToSender'); }
assert.equal(s.fighters.a.alive, false);assert.equal(s.fighters.b.kills, 1);
assert.equal(s.killFeed.at(-1).cause, 'blasterReflect');assert.ok(returned);

s = duel();s = run(s, PARRY_WINDOW + 1, {}, { block: true, aimX: -1 });
bolt(s);s = step(s, {}, { block: true, aimX: -1 });
assert.equal(s.projectiles.length, 0, 'late block absorbs');assert.equal(s.fighters.b.hp, 100);
assert.ok(s.fighters.b.blockFrames > PARRY_WINDOW + 10, 'absorption drains guard');
s.fighters.b.blockFrames = BLOCK_MAX_FRAMES - 1;bolt(s);s = step(s, {}, { block: true, aimX: -1 });
s = step(s, {}, { block: true });assert.ok(s.events.some(e => e.type === 'guardBreak'));

s = duel();bolt(s, s.fighters.b.x + 20, -12);s = step(s, {}, { block: true, aimX: -1 });
assert.equal(s.fighters.b.hp, 66, 'back shots bypass guard even when shooter is in front');
s = duel();s.fighters.b.weaponId = 'blaster';s.fighters.b.blasterAmmo = 12;bolt(s);
s = step(s, {}, { block: true, aimX: -1 });assert.equal(s.fighters.b.hp, 66, 'rifle cannot guard');
s = duel();bolt(s);s = step(s, {}, { block: true, aimX: -1, aimY: -1 });
assert.ok(s.projectiles[0].vy < -8, 'parry redirects toward aim');

s = duel();s.fighters.a.blasterAmmo = 12;const predicted = structuredClone(s.fighters.a);
for (const controls of [{ swap: true }, {}, ...Array.from({ length: 20 }, () => ({ shoot: true, aimX: -1 })), { swap: true }, {}]) {
  predictFighterStep(predicted, input(controls), s.levelIndex, s.modeId, structuredClone(s.arena));s = step(s, controls);
  for (const key of ['weaponId', 'blasterAmmo', 'fireCooldown', 'x', 'y']) assert.equal(predicted[key], s.fighters.a[key], 'prediction ' + key);
}
s.phase = 'roundEnd';s.roundEndTimer = 1;s = step(s);
assert.equal(s.fighters.a.blasterAmmo, 12);assert.equal(s.fighters.a.weaponId, 'blaster');assert.equal(s.fighters.a.hasSaber,false);
assert.ok(!WEAPON_IDS.includes('blaster'), 'classic drop pool is unchanged');

const room = { broadcast(msg) { this.last = msg; }, sendTo() {} };
const game = new GameServer(room, [{ id: 'a' }, { id: 'b' }], 'blaster');
game.state = duel();game.state.fighters.a.blasterAmmo = 12;
game.receiveInput('a', 1, { swap: true });game.tick();game.broadcastSnapshot();
assert.equal(game.state.fighters.a.weaponId, 'blaster', 'online accepts swap input');
assert.equal(room.last.fighters.find(f => f.id === 'a').blasterAmmo, 12);
assert.equal(room.last.fighters.find(f => f.id === 'a').weaponId, 'blaster');
assert.equal(room.last.fighters.find(f => f.id === 'a').hasSaber,true);
console.log('Blaster Mayem: drops, ammo, swap, three-hit damage, aimed parries, guard pressure, return kills, prediction and online snapshots passed.');
