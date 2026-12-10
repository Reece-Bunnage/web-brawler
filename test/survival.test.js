import assert from 'node:assert/strict';
import { createInitialState, stepGame, EMPTY_INPUT } from '../shared/simulation.js';
import { SURVIVAL, DT, FIGHTER_HURTBOX, COUNTDOWN_FRAMES, STEEL_PARRY_STAGGER_FRAMES } from '../shared/constants.js';
import { ENEMIES } from '../shared/survival.js';
import { standingsForMode } from '../shared/modes.js';
import { GameServer } from '../server/gameServer.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const input = (fields = {}) => ({ ...EMPTY_INPUT, ...fields });
const configs = (count) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const run = (state, count, inputs = () => ({})) => {
  for (let i = 0; i < count; i++) state = stepGame(state, inputs(i, state), DT);
  return state;
};
const npcs = (s) => Object.values(s.fighters).filter((f) => f.isNpc);
function fresh(count = 1) {
  const s = createInitialState(configs(count), 17, null, 'survival');
  s.phase = 'playing';s.countdownTimer = 0;
  return s;
}
function encounter(type = 'swordsman', count = 1) {
  let s = run(fresh(count), 1);
  const enemy = npcs(s)[0];
  Object.assign(enemy, { npcType: type, name: ENEMIES[type].name, hp: ENEMIES[type].hp,
    maxHp: ENEMIES[type].hp, moveSpeed: ENEMIES[type].speed, spawnFrames: 0, invulnFrames: 0,
    x: 500, y: 569, onGround: true, vx: 0, vy: 0 });
  Object.assign(s.fighters.p0, { x: 550, y: 569, vx: 0, vy: 0, onGround: true });
  s.survival.spawnTimer = 100000;
  s.tick = 80; // unguarded part of the armored enemy's defensive cycle
  return s;
}

test('one through eight humans share a team, swords and a fixed dojo', () => {
  for (const count of [1, 2, 8]) {
    const s = createInitialState(configs(count), 1, null, 'survival');
    assert.equal(s.phase, 'countdown');
    assert.equal(s.survival.wave, 1);
    assert.equal(Object.keys(s.fighters).length, count);
    for (const f of Object.values(s.fighters)) {
      assert.equal(f.team, 'players');assert.equal(f.weaponId, 'katana');
      assert.equal(f.hp, 150);assert.equal(f.isNpc, false);
    }
    assert.ok(run(s, COUNTDOWN_FRAMES).survival.pending.length > 0);
  }
});

test('human and NPC allies cannot hurt or clash with their own team', () => {
  let s = encounter('guard', 2);
  Object.assign(s.fighters.p1, { x: 600, y: 569, onGround: true });
  npcs(s)[0].x = 100;
  s = run(s, 1, () => ({ p0: input({ shoot: true, aimX: 1 }), p1: input({ shoot: true, aimX: -1 }) }));
  assert.equal(s.fighters.p0.hp, 150);assert.equal(s.fighters.p1.hp, 150);
  assert.ok(!s.events.some((ev) => ev.type === 'saberClash'));
  s = encounter();
  const attacker = npcs(s)[0], ally = structuredClone(attacker);
  ally.id = 'npc99';ally.x = attacker.x + 45;s.fighters[ally.id] = ally;
  s.fighters.p0.x = 1200;
  Object.assign(attacker, { attackWindup: 1, attackAim: 1 });
  s = run(s, 1);
  assert.equal(s.fighters[ally.id].hp, ally.hp, 'NPCs cannot slash allied NPCs');
});

test('basic enemies fall in one slash while armored guards take two', () => {
  for (const type of ['swordsman', 'guard']) {
    let s = encounter(type);
    s = run(s, 1, () => ({ p0: input({ shoot: true, aimX: -1 }) }));
    const id = npcs(s)[0].id;
    assert.equal(s.fighters[id].alive, type === 'guard');
    if (type === 'guard') {
      s = run(s, 25);
      s.fighters.p0.x = s.fighters[id].x + 50;s.fighters.p0.y = s.fighters[id].y;
      s = run(s, 1, () => ({ p0: input({ shoot: true, aimX: -1 }) }));
      assert.equal(s.fighters[id].alive, false);
    }
    assert.equal(s.fighters.p0.kills, 1);
    assert.ok(!standingsForMode(s.fighters, 'survival', null).some((f) => f.id === id));
  }
});

test('NPC attacks have a visible wind-up and deal finite player damage', () => {
  let s = encounter();
  s = run(s, 1);
  assert.equal(npcs(s)[0].attackWindup, ENEMIES.swordsman.windup);
  s = run(s, ENEMIES.swordsman.windup - 1);
  assert.equal(s.fighters.p0.hp, 150);
  s = run(s, 1);
  assert.equal(s.fighters.p0.hp, 125);
  assert.equal(s.fighters.p0.invulnFrames, SURVIVAL.hitInvuln);
  assert.ok(s.events.some((ev) => ev.type === 'saberSwing' && ev.weaponId === 'katana'));
});

test('armored guards defend frontal attacks during their guard window', () => {
  let s = encounter('guard');s.tick = 1;
  s = run(s, 1, () => ({ p0: input({ shoot: true, aimX: -1 }) }));
  assert.equal(npcs(s)[0].hp, 120);
  assert.ok(s.events.some((ev) => ev.type === 'saberBlock' && ev.id === npcs(s)[0].id));
});

test('perfect blocks stagger NPCs and cancel their attack pressure', () => {
  let s = encounter();
  const id = npcs(s)[0].id;
  Object.assign(s.fighters[id], { attackWindup: 1, attackAim: 1 });
  s = run(s, 1, () => ({ p0: input({ block: true, aimX: -1 }) }));
  assert.equal(s.fighters.p0.hp, 150);
  assert.equal(s.fighters[id].staggerFrames, STEEL_PARRY_STAGGER_FRAMES);
  assert.ok(s.events.some((ev) => ev.type === 'saberBlock' && ev.parry));
});

test('overlapping NPC swings cannot strip player health in one tick', () => {
  let s = encounter();
  const attacker = npcs(s)[0], other = structuredClone(attacker);
  other.id = 'npc99';s.fighters[other.id] = other;
  for (const f of npcs(s)) Object.assign(f, { attackWindup: 1, attackAim: 1 });
  s = run(s, 1);
  assert.equal(s.fighters.p0.hp, 125, 'only the first swing damages during hit protection');
});

test('spawns are warned and enemy counts stay capped even with eight humans', () => {
  for (const count of [1, 8]) {
    let s = fresh(count);
    const expected = s.survival.pending.length;
    for (const f of Object.values(s.fighters)) f.invulnFrames = 100000;
    s = run(s, 1);
    assert.ok(npcs(s)[0].spawnFrames > 0 && npcs(s)[0].invulnFrames > 0);
    let maximum = 0;
    s = run(s, 1000, (_, state) => {
      maximum = Math.max(maximum, npcs(state).filter((f) => f.alive).length);
      return {};
    });
    assert.equal(maximum, Math.min(SURVIVAL.maxActive, 3 + count));
    assert.equal(s.survival.pending.length + npcs(s).length, expected);
    assert.equal(s.drops.length, 0);
    if (count === 8) assert.ok(new Set(npcs(s).map((f) => f.targetId)).size > 2,
      'enemies spread pressure across the team');
  }
});

test('NPCs pursue a player onto the high platform and drop back down', () => {
  let s = encounter();
  const id = npcs(s)[0].id;
  Object.assign(s.fighters[id], { x: 620, y: 569 });
  Object.assign(s.fighters.p0, { x: 768, y: 359, onGround: true, invulnFrames: 100000 });
  let reached = false;
  s = run(s, 360, (_, state) => {
    const f = state.fighters[id];
    if (f.y + FIGHTER_HURTBOX.h / 2 <= 391) reached = true;
    return {};
  });
  assert.ok(reached, 'double-jump pursuit reaches the upper platform');
  Object.assign(s.fighters.p0, { x: 1150, y: 569, onGround: true });
  s = run(s, 360);
  assert.ok(Math.abs(s.fighters[id].x - 1150) < 100, 'enemy follows back down to the floor');
});

test('clearing a wave restores living and fallen allies without losing match kills', () => {
  let s = encounter('swordsman', 2);
  s.fighters.p1.alive = false;s.fighters.p1.hp = 0;
  s.fighters.p0.hp = 35;s.fighters.p0.kills = 4;
  s.survival.pending = [];npcs(s)[0].alive = false;
  s = run(s, 1);
  assert.equal(s.phase, 'intermission');
  assert.equal(s.survival.cleared, 1);
  for (const f of Object.values(s.fighters)) assert.ok(f.alive && f.hp === 150 && !f.isNpc);
  assert.equal(s.fighters.p0.kills, 4);
  s = run(s, SURVIVAL.intermission);
  assert.equal(s.phase, 'countdown');assert.equal(s.survival.wave, 2);
  assert.ok(s.survival.pending.includes('flanker'));
});

test('five cleared waves win together, with guards and a final elite in the roster', () => {
  let s = fresh(2);
  for (let wave = 1; wave <= SURVIVAL.waves; wave++) {
    assert.equal(s.survival.wave, wave);
    if (wave >= 3) assert.ok(s.survival.pending.includes('guard'));
    if (wave === 5) assert.equal(s.survival.pending.at(-1), 'elite');
    s.survival.pending = [];
    for (const f of npcs(s)) f.alive = false;
    s = run(s, 1);
    if (wave < 5) s = run(s, SURVIVAL.intermission + COUNTDOWN_FRAMES);
  }
  assert.equal(s.phase, 'ended');assert.equal(s.survival.victory, true);
  assert.equal(s.survival.cleared, 5);assert.equal(s.winnerId, 'players');
  assert.ok(standingsForMode(s.fighters, 'survival', s.winnerId).every((f) => f.winner));
});

test('a team wipe loses even if the final enemy also falls that tick', () => {
  let s = encounter();s.survival.pending = [];
  for (const f of Object.values(s.fighters)) { f.alive = false;f.hp = 0; }
  s = run(s, 1);
  assert.equal(s.phase, 'ended');assert.equal(s.survival.victory, false);
  assert.equal(s.survival.cleared, 0);
});

test('NPC corpses expire and deterministic simulations leave input states untouched', () => {
  let s = encounter();const id = npcs(s)[0].id;
  s.fighters[id].alive = false;
  const untouched = structuredClone(s);
  const a = run(s, SURVIVAL.corpseLife), b = run(s, SURVIVAL.corpseLife);
  assert.equal(a.fighters[id], undefined);assert.deepEqual(a, b);assert.deepEqual(s, untouched);
});

test('disconnecting to one human continues co-op; disconnecting everyone ends it', () => {
  const room = { sendTo() {}, broadcast(msg) { this.last = msg; }, onMatchOver() {} };
  const game = new GameServer(room, configs(2), 'survival');
  game.state = run(fresh(2), 1);game.timer = setInterval(() => {}, 100000);
  try {
    game.removePlayer('p1');assert.ok(game.timer);
    game.broadcastSnapshot();
    assert.equal(room.last.survival.wave, 1);
    assert.equal(room.last.fighters.filter((f) => !f.isNpc).length, 1);
    assert.ok(room.last.fighters.some((f) => f.isNpc && f.npcType && f.maxHp));
    game.removePlayer('p0');assert.equal(game.timer, null);
  } finally {game.stop();}
});

test('scripted solo and eight-player teams can complete all five waves using ordinary controls', () => {
  for (const count of [1, 8]) {
    let s = createInitialState(configs(count), 42, null, 'survival');
    for (let tick = 0; tick < 12000 && s.phase !== 'ended'; tick++) {
      const inputs = {};
      for (const f of Object.values(s.fighters).filter((p) => !p.isNpc && p.alive)) {
        const target = npcs(s).filter((n) => n.alive && n.spawnFrames === 0)
          .sort((a, b) => Math.abs(a.x - f.x) - Math.abs(b.x - f.x))[0];
        const next = input();
        if (target) {
          const dx = target.x - f.x;
          next.aimX = Math.sign(dx) || f.facing;
          next.left = dx < -65;next.right = dx > 65;
          next.block = target.attackWindup > 0 && target.attackWindup <= 10 && Math.abs(dx) < 100;
          next.shoot = !next.block && !target.blocking && Math.abs(dx) < 82
            && Math.abs(target.y - f.y) < 50 && !f.prevInput.shoot;
        }
        inputs[f.id] = next;
      }
      s = stepGame(s, inputs, DT);
    }
    assert.equal(s.survival.victory, true, `${count}-player control-driven run reaches victory`);
    assert.equal(s.survival.cleared, 5);
    assert.ok(Object.values(s.fighters).filter((f) => !f.isNpc).reduce((n, f) => n + f.kills, 0) >= 45);
  }
});

let failed = 0;
for (const { name, fn } of tests) {
  try { fn();console.log(`  ok    survival: ${name}`); }
  catch (error) { failed++;console.error(`  FAIL  survival: ${name}\n        ${error.stack}`); }
}
console.log(failed ? `${failed}/${tests.length} survival tests failed` : `all ${tests.length} survival tests passed`);
process.exitCode = failed ? 1 : 0;
