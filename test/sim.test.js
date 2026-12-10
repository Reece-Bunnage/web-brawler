// Unit-drives the shared Stick Fight sim (no framework — plain node:assert).
// Run with: npm test
import assert from 'node:assert/strict';
import { createInitialState, stepGame, predictFighterStep, EMPTY_INPUT } from '../shared/simulation.js';
import { WEAPONS, WEAPON_IDS } from '../shared/weapons.js';
import {
  DT, MAX_HP, MOVE_SPEED, AIR_JUMPS, GRAVITY, FIGHTER_HURTBOX, EMOTE_FRAMES,
  COUNTDOWN_FRAMES, ROUND_END_LINGER, ROUND_WINS_TARGET,
  WEAPON_SPAWN_INTERVAL, PUNCH_DAMAGE,
  DASH_FRAMES, DASH_COOLDOWN, AIR_DASHES, WALL_SLIDE_SPEED,
  SAW_DAMAGE, HAZARD_HIT_COOLDOWN, BOUNCE_POWER, JUMP_VELOCITY,
  THROW_DAMAGE, GUN_MOUNT_Y, STAGE,
  RESPAWN_DELAY_FRAMES, MAX_PLAYERS, FIGHTER_COLORS, FINAL_KILL_SLOWMO_FRAMES,
  BLOCK_MAX_FRAMES, BLOCK_BREAK_COOLDOWN, SABER_THROW_MAX_FRAMES,
} from '../shared/constants.js';
import { LEVELS } from '../shared/levels.js';
import { arenaLevel } from '../shared/arenas.js';
import { BRIDGE_LOAD_FRAMES, BRIDGE_REBUILD_FRAMES, ELEVATOR_PERIOD } from '../shared/constants.js';
import { ARENA_MOTION_PERIOD, LAVA_CYCLE, PAD_BOOST_FACTOR, CRYSTAL_REBUILD_FRAMES } from '../shared/constants.js';
import { GameServer, INPUT_STALE_MS } from '../server/gameServer.js';
import { MODES } from '../shared/modes.js';
import { roundHighlightsFor } from '../shared/feedback.js';

// Geometry-dependent tests run on the Classic layout (level 0).
const FLOOR = LEVELS[0].solids[0];
const PLATFORMS = LEVELS[0].platforms;

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function input(overrides = {}) {
  return { ...EMPTY_INPUT, ...overrides };
}

// Steps the state N frames; inputsFor(frame, state) returns {playerId: input}.
function run(state, frames, inputsFor = () => ({})) {
  for (let i = 0; i < frames; i++) {
    state = stepGame(state, inputsFor(i, state), DT);
  }
  return state;
}

function bottom(fighter) {
  return fighter.y + FIGHTER_HURTBOX.h / 2;
}

function skipCountdown(s) {
  s.phase = 'playing';
  s.countdownTimer = 0;
  return s;
}

function newState(seed = 1, levelIndex = 0) {
  return skipCountdown(createInitialState([
    { id: 'p1', name: 'P1' },
    { id: 'p2', name: 'P2' },
  ], seed, levelIndex));
}

// Two fighters settled on the floor, facing each other, no weapon drops yet.
function duelState() {
  let s = newState();
  s.nextSpawnTimer = 100000; // keep random guns out of targeted tests
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 600;
  return run(s, 10);
}

function arm(fighter, weaponId) {
  fighter.weaponId = weaponId;
  fighter.fireCooldown = 0;
}

// --- Movement & platforms ----------------------------------------------------

test('fighters settle on the floor with full HP', () => {
  const s = run(newState(), 30);
  for (const f of Object.values(s.fighters)) {
    assert.ok(Math.abs(bottom(f) - FLOOR.y) < 1, `bottom ${bottom(f)} != floor ${FLOOR.y}`);
    assert.equal(f.onGround, true);
    assert.equal(f.hp, MAX_HP);
    assert.equal(f.alive, true);
  }
});

test('holding right moves right, capped at MOVE_SPEED', () => {
  let s = run(newState(), 10);
  const x0 = s.fighters.p1.x;
  s = run(s, 30, () => ({ p1: input({ right: true }) }));
  assert.ok(s.fighters.p1.x > x0 + 50, `moved ${s.fighters.p1.x - x0}px`);
  assert.ok(Math.abs(s.fighters.p1.vx) <= MOVE_SPEED + 0.001);
});

test('jump is edge-triggered and air jumps are limited', () => {
  let s = run(newState(), 10);
  s = run(s, 120, () => ({ p1: input({ jump: true }) })); // held forever
  assert.equal(s.fighters.p1.onGround, true, 'not bouncing forever');

  s = run(s, 2); // release so the next press is a fresh edge
  s = run(s, 1, () => ({ p1: input({ jump: true }) }));
  assert.equal(s.fighters.p1.onGround, false);
  s = run(s, 1);
  assert.equal(s.fighters.p1.jumpsRemaining, AIR_JUMPS);
  s = run(s, 1, () => ({ p1: input({ jump: true }) }));
  assert.equal(s.fighters.p1.jumpsRemaining, AIR_JUMPS - 1);
});

test('lands on a platform and can drop through it', () => {
  const plat = PLATFORMS[0];
  let s = newState();
  s.fighters.p1.x = plat.x + plat.w / 2;
  s.fighters.p1.y = plat.y - FIGHTER_HURTBOX.h / 2 - 40;
  s = run(s, 30);
  assert.ok(Math.abs(bottom(s.fighters.p1) - plat.y) < 1, 'landed on platform');
  s = run(s, 3, () => ({ p1: input({ down: true }) }));
  assert.equal(s.fighters.p1.onGround, false, 'dropped through');
  s = run(s, 90);
  assert.ok(Math.abs(bottom(s.fighters.p1) - FLOOR.y) < 1, 'landed on floor below');
});

test('stepGame does not mutate its input state', () => {
  const s0 = run(newState(), 5);
  const snapshot = JSON.stringify(s0);
  stepGame(s0, { p1: input({ right: true, shoot: true, aimX: 1 }) }, DT);
  assert.equal(JSON.stringify(s0), snapshot);
});

test('same seed and inputs replay identically (deterministic RNG)', () => {
  const a = run(newState(7), 600, () => ({ p1: input({ right: true }) }));
  const b = run(newState(7), 600, () => ({ p1: input({ right: true }) }));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

// --- Punch ---------------------------------------------------------------------

test('punch damages an adjacent enemy and knocks them back', () => {
  let s = duelState();
  s.fighters.p2.x = s.fighters.p1.x + 40; // in punch range
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.hp, MAX_HP - PUNCH_DAMAGE);
  assert.ok(s.fighters.p2.vx > 0, 'knocked away');
});

test('point-blank punch connects (overlapping opponents)', () => {
  let s = duelState();
  s.fighters.p2.x = s.fighters.p1.x + 3; // practically on top of each other
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.hp, MAX_HP - PUNCH_DAMAGE);
});

test('punch does not auto-repeat while shoot is held', () => {
  let s = duelState();
  s.fighters.p2.x = s.fighters.p1.x + 40;
  s = run(s, 60, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.hp, MAX_HP - PUNCH_DAMAGE, 'only one punch landed');
});

// --- Guns & projectiles -----------------------------------------------------------

test('pistol shot spawns one projectile and hits a distant target', () => {
  let s = duelState();
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.projectiles.length, 1);
  s = run(s, 20);
  assert.equal(s.fighters.p2.hp, MAX_HP - WEAPONS.pistol.damage);
  assert.equal(s.projectiles.length, 0, 'bullet consumed on hit');
});

test('semi-auto: holding shoot fires only once per press', () => {
  let s = duelState();
  s.fighters.p2.x = 1100; // out of the line of fire? no — same height; move p2 up instead
  s.fighters.p2.y -= 200;
  arm(s.fighters.p1, 'pistol');
  let totalShots = 0;
  s = run(s, 60, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  // Count via events is per-tick; instead: no target, so count projectiles ever
  // spawned — with 60 held frames a semi-auto must have produced exactly 1.
  totalShots = s.projectiles.length; // bullets still in flight (life 90) or gone off world
  assert.ok(totalShots <= 1, `fired ${totalShots} bullets while held`);
});

test('uzi auto-fires while held', () => {
  let s = duelState();
  s.fighters.p2.y -= 300; // out of the way
  arm(s.fighters.p1, 'uzi');
  let shots = 0;
  s = run(s, 30, (i, st) => {
    shots += st.events.filter((e) => e.type === 'shot').length;
    return { p1: input({ shoot: true, aimX: 1 }) };
  });
  shots += s.events.filter((e) => e.type === 'shot').length;
  assert.ok(shots >= 4, `uzi fired ${shots} times over 30 frames`);
});

test('shotgun fires five pellets with recoil', () => {
  let s = duelState();
  s.fighters.p2.y -= 300;
  arm(s.fighters.p1, 'shotgun');
  const vx0 = s.fighters.p1.vx;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.projectiles.length, WEAPONS.shotgun.projectileCount);
  assert.ok(s.fighters.p1.vx < vx0 - 2, 'recoil pushed shooter backward');
});

test('bazooka rocket explodes and deals area damage', () => {
  let s = duelState();
  arm(s.fighters.p1, 'bazooka');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.projectiles.length, 1);
  let exploded = false;
  for (let i = 0; i < 60 && !exploded; i++) {
    s = stepGame(s, {}, DT);
    exploded = s.events.some((e) => e.type === 'explosion');
  }
  assert.ok(exploded, 'rocket exploded');
  assert.ok(s.fighters.p2.hp < MAX_HP - 20, `p2 took heavy damage (hp ${s.fighters.p2.hp})`);
});

test('bazooka explosion can hurt the shooter at point blank', () => {
  let s = duelState();
  s.fighters.p2.x = s.fighters.p1.x + 45; // rocket detonates immediately next to p1
  arm(s.fighters.p1, 'bazooka');
  s = run(s, 8, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.ok(s.fighters.p1.hp < MAX_HP, `self-damage applied (hp ${s.fighters.p1.hp})`);
});

test('bullets stop at the stage (platforms give cover)', () => {
  let s = duelState();
  // Shooter below the platform aiming up through it.
  const plat = PLATFORMS[0];
  s.fighters.p1.x = plat.x + plat.w / 2;
  s.fighters.p2.x = plat.x + plat.w / 2;
  s.fighters.p2.y = plat.y - FIGHTER_HURTBOX.h / 2 - 100; // above the platform
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 0, aimY: -1 }) }));
  s = run(s, 30);
  assert.equal(s.fighters.p2.hp, MAX_HP, 'platform blocked the shot');
});

// --- Weapon drops -----------------------------------------------------------------

test('guns spawn from the sky, land, and can be picked up', () => {
  let s = newState(42);
  s = run(s, WEAPON_SPAWN_INTERVAL, () => ({}));
  assert.ok(s.drops.length >= 1, 'a gun dropped');
  s = run(s, 400);
  const drop = s.drops[0];
  assert.ok(drop.landed, 'drop landed on a surface');
  // Stand p1 on the drop's surface (drop.y sits 8px above it), feet planted.
  s.fighters.p1.x = drop.x;
  s.fighters.p1.y = drop.y + 8 - FIGHTER_HURTBOX.h / 2;
  s = run(s, 2);
  assert.equal(s.fighters.p1.weaponId, drop.weaponId, 'picked up on touch');
  assert.ok(!s.drops.some((d) => d.id === drop.id), 'drop removed from map');
});

test('touching a new gun swaps the held one', () => {
  let s = duelState();
  arm(s.fighters.p1, 'pistol');
  s.drops.push({ id: 999, weaponId: 'shotgun', x: s.fighters.p1.x, y: s.fighters.p1.y, landed: true });
  s = run(s, 2);
  assert.equal(s.fighters.p1.weaponId, 'shotgun');
});

// --- Rounds & match ------------------------------------------------------------------

test('countdown runs, ignores inputs, then plays', () => {
  let s = createInitialState([{ id: 'p1' }, { id: 'p2' }]);
  assert.equal(s.phase, 'countdown');
  const x0 = s.fighters.p1.x;
  s = run(s, 30, () => ({ p1: input({ right: true }) }));
  assert.equal(s.fighters.p1.x, x0, 'frozen during countdown');
  s = run(s, COUNTDOWN_FRAMES);
  assert.equal(s.phase, 'playing');
});

test('a kill ends the round and scores it; next round resets everyone', () => {
  let s = duelState();
  s.fighters.p2.hp = 5;
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  s = run(s, 20);
  assert.equal(s.fighters.p2.alive, false);
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundWinnerId, 'p1');
  assert.equal(s.fighters.p1.roundWins, 1);

  s = run(s, ROUND_END_LINGER + 2);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.roundNumber, 2);
  assert.equal(s.fighters.p2.alive, true);
  assert.equal(s.fighters.p2.hp, MAX_HP);
  assert.equal(s.fighters.p1.weaponId, null, 'weapons cleared between rounds');
  assert.equal(s.projectiles.length, 0);
});

test('falling past the blast zone is a round loss', () => {
  let s = duelState();
  s.fighters.p2.x = 2000; // past BLAST.right
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p2.alive, false);
  assert.equal(s.roundWinnerId, 'p1');
});

test('simultaneous deaths draw the round: nobody scores', () => {
  let s = duelState();
  s.fighters.p1.x = 2000;
  s.fighters.p2.x = -2000;
  s = stepGame(s, {}, DT);
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundWinnerId, null);
  assert.equal(s.fighters.p1.roundWins, 0);
  assert.equal(s.fighters.p2.roundWins, 0);
});

test('reaching the round-win target ends the match', () => {
  let s = duelState();
  s.fighters.p1.roundWins = ROUND_WINS_TARGET - 1;
  s.fighters.p2.x = 2000; // p1 wins this round
  s = stepGame(s, {}, DT);
  assert.equal(s.phase, 'roundEnd');
  s = run(s, ROUND_END_LINGER + 2);
  assert.equal(s.phase, 'ended');
  assert.equal(s.winnerId, 'p1');
});

// --- Levels ---------------------------------------------------------------------

test('every level: fighters spawn standing on ground and settle safely', () => {
  LEVELS.forEach((level, k) => {
    let s = newState(1, k);
    s = run(s, 90);
    for (const f of Object.values(s.fighters)) {
      assert.equal(f.alive, true, `${level.id}: fighter fell to death from spawn`);
      assert.equal(f.onGround, true, `${level.id}: fighter not standing after settle`);
    }
  });
});

test('every level: sky drops land on a surface', () => {
  LEVELS.forEach((level, k) => {
    let s = newState(3, k);
    let landed = false;
    for (let i = 0; i < 2500 && !landed; i++) {
      s = stepGame(s, {}, DT);
      landed = s.drops.some((d) => d.landed);
    }
    assert.ok(landed, `${level.id}: no drop ever landed`);
    const drop = s.drops.find((d) => d.landed);
    const surfaces = [...level.solids, ...level.platforms];
    assert.ok(surfaces.some((r) => drop.x > r.x && drop.x < r.x + r.w && Math.abs(drop.y - (r.y - 8)) < 1),
      `${level.id}: landed drop not resting on a surface`);
  });
});

test('the map rotates to a different level each round', () => {
  let s = newState(9, 0);
  const first = s.levelIndex;
  s.fighters.p2.x = 9999; // p1 wins the round via blast zone
  s = stepGame(s, {}, DT);
  assert.equal(s.phase, 'roundEnd');
  s = run(s, ROUND_END_LINGER + 2);
  assert.equal(s.phase, 'countdown');
  assert.notEqual(s.levelIndex, first, 'level changed between rounds');
  assert.ok(s.levelIndex >= 0 && s.levelIndex < LEVELS.length, 'valid level index');
  // Fighters must be standing on the new level's spawn points.
  s = run(s, COUNTDOWN_FRAMES + 30);
  for (const f of Object.values(s.fighters)) {
    assert.equal(f.alive, true);
    assert.equal(f.onGround, true);
  }
});

test('level choice and rotation are deterministic per seed', () => {
  const play = () => {
    let s = createInitialState([{ id: 'p1' }, { id: 'p2' }], 1234);
    skipCountdown(s);
    const sequence = [s.levelIndex];
    for (let round = 0; round < 3; round++) {
      s.fighters.p2.x = 9999;
      s.fighters.p2.hp = MAX_HP;
      s = stepGame(s, {}, DT);
      s = run(s, ROUND_END_LINGER + 2);
      skipCountdown(s);
      sequence.push(s.levelIndex);
    }
    return sequence.join(',');
  };
  assert.equal(play(), play());
});

// --- Dash & wall moves --------------------------------------------------------

test('dash bursts past MOVE_SPEED and respects its cooldown', () => {
  let s = run(newState(), 10);
  s = run(s, 1, () => ({ p1: input({ right: true, dash: true }) }));
  assert.ok(Math.abs(s.fighters.p1.vx) > MOVE_SPEED, `dash vx ${s.fighters.p1.vx}`);
  assert.ok(s.fighters.p1.dashFrames > 0, 'dash state active');

  s = run(s, DASH_FRAMES + 1); // dash plays out (release = fresh edge next press)
  s = run(s, 1, () => ({ p1: input({ dash: true }) }));
  assert.equal(s.fighters.p1.dashFrames, 0, 'second dash blocked by cooldown');

  s = run(s, DASH_COOLDOWN); // wait out the cooldown
  s = run(s, 1, () => ({ p1: input({ dash: true }) }));
  assert.ok(s.fighters.p1.dashFrames > 0, 'dash available again after cooldown');
});

test('air dash suspends gravity and is refreshed on landing', () => {
  let s = run(newState(), 10);
  s = run(s, 1, () => ({ p1: input({ jump: true }) }));
  s = run(s, 3);
  s = run(s, 1, () => ({ p1: input({ right: true, dash: true }) }));
  const f = s.fighters.p1;
  assert.ok(f.dashFrames > 0, 'air dash triggered');
  assert.equal(f.vy, 0, 'gravity suspended mid-dash');
  assert.equal(f.airDashesRemaining, 0, 'air dash spent');
  s = run(s, 120); // fall back down and land
  assert.equal(s.fighters.p1.onGround, true);
  assert.equal(s.fighters.p1.airDashesRemaining, AIR_DASHES, 'refreshed on landing');
});

test('holding into a wall slides slowly and wall jump kicks away', () => {
  let s = newState(1, 1); // Twin Towers: left tower spans x=160.., y=700..1080
  s.nextSpawnTimer = 100000;
  s.fighters.p1.x = 130;
  s.fighters.p1.y = 760;
  s.fighters.p1.vy = 0;
  s.fighters.p1.onGround = false;
  s = run(s, 20, () => ({ p1: input({ right: true }) }));
  assert.equal(s.fighters.p1.wallDir, 1, 'pressing into the wall on the right');
  assert.ok(s.fighters.p1.vy <= WALL_SLIDE_SPEED + 0.001, `sliding vy ${s.fighters.p1.vy}`);

  s = run(s, 1, () => ({ p1: input({ right: true, jump: true }) }));
  assert.ok(s.fighters.p1.vx < 0, 'kicked away from the wall');
  assert.ok(s.fighters.p1.vy < 0, 'jumped upward');
});

// --- Throwables --------------------------------------------------------------

test('throwing the held gun launches it and empties the hands', () => {
  let s = duelState();
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: -1 }) })); // away from p2
  assert.equal(s.fighters.p1.weaponId, null, 'hands emptied to fists');
  const thrown = s.projectiles.find((p) => p.kind === 'thrown');
  assert.ok(thrown, 'a thrown-gun projectile spawned');
  assert.ok(thrown.vx < 0, 'thrown in the aim direction');
  assert.equal(thrown.weaponId, 'pistol', 'keeps its weapon identity');
});

test('a thrown gun damages and knocks back an enemy, then is consumed', () => {
  let s = duelState();
  arm(s.fighters.p1, 'pistol');
  s.fighters.p2.x = s.fighters.p1.x + 60; // in the throw path
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  s = run(s, 8); // gun travels into p2
  assert.ok(s.fighters.p2.hp <= MAX_HP - THROW_DAMAGE, `p2 took throw damage (hp ${s.fighters.p2.hp})`);
  assert.ok(s.fighters.p2.vx > 0, 'knocked along the throw direction');
  assert.ok(!s.projectiles.some((p) => p.kind === 'thrown'), 'gun consumed on the hit');
});

test('a thrown gun that misses lands as a recoverable drop', () => {
  let s = duelState();
  s.nextSpawnTimer = 100000;
  arm(s.fighters.p1, 'shotgun');
  s.fighters.p2.x = 200; // out of the rightward throw path
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  s = run(s, 120); // fly, arc down, hit the floor
  assert.ok(!s.projectiles.some((p) => p.kind === 'thrown'), 'no longer in flight');
  assert.ok(s.drops.some((d) => d.weaponId === 'shotgun'), 'became a shotgun drop');
});

test('grenade is a pickup weapon that detonates on impact', () => {
  assert.ok(WEAPON_IDS.includes('grenade'), 'grenade is in the spawn pool');
  let s = duelState();
  s.nextSpawnTimer = 100000;
  arm(s.fighters.p1, 'grenade');
  s.fighters.p2.x = s.fighters.p1.x + 70;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.ok(s.projectiles.some((p) => p.weaponId === 'grenade'), 'a grenade is airborne');
  s = run(s, 30); // arc into p2 and explode
  assert.ok(s.fighters.p2.hp < MAX_HP, 'grenade explosion damaged p2');
  assert.ok(!s.projectiles.some((p) => p.weaponId === 'grenade'), 'grenade consumed on detonation');
});

test('bullets leave from the gun (shoulder height), not the body center', () => {
  let s = duelState();
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  const bullet = s.projectiles[0];
  assert.ok(bullet, 'a bullet spawned');
  assert.ok(bullet.y < s.fighters.p1.y, 'bullet originates above the fighter center');
  assert.ok(Math.abs(bullet.y - (s.fighters.p1.y + GUN_MOUNT_Y)) < 1.5, 'at the gun-mount height');
});

test('some levels are taller than the view for vertical play', () => {
  const tall = LEVELS.filter((l) => (l.height ?? STAGE.height) > STAGE.height);
  assert.ok(tall.length >= 2, `at least two levels extend beyond one screen (got ${tall.length})`);
  for (const l of tall) {
    assert.ok(l.spawnPoints.every((sp) => sp.y <= l.height), `${l.id} spawns within the taller world`);
  }
});

// --- Sniper (charge weapon) --------------------------------------------------

test('sniper charges while shoot is held and fires on release', () => {
  assert.ok(WEAPON_IDS.includes('sniper'), 'sniper is in the spawn pool');
  let s = duelState();
  arm(s.fighters.p1, 'sniper');
  s = run(s, 20, () => ({ p1: input({ shoot: true, aimX: -1 }) })); // hold, aim away from p2
  assert.ok(s.fighters.p1.chargeFrames > 0, 'charge accumulates while held');
  assert.equal(s.projectiles.length, 0, 'no shot fired while charging');

  s = run(s, 1, () => ({ p1: input({ shoot: false, aimX: -1 }) })); // release
  assert.equal(s.projectiles.length, 1, 'fires on release');
  assert.equal(s.fighters.p1.chargeFrames, 0, 'charge resets after firing');
});

test('a full sniper charge hits far harder than a quick release', () => {
  const damageAfterHolding = (holdFrames) => {
    let s = duelState();
    s.nextSpawnTimer = 100000;
    arm(s.fighters.p1, 'sniper');
    s.fighters.p2.x = s.fighters.p1.x + 120;
    s = run(s, holdFrames, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
    s = run(s, 1, () => ({ p1: input({ shoot: false, aimX: 1 }) }));
    s = run(s, 12); // bullet travels into p2
    return MAX_HP - s.fighters.p2.hp;
  };
  const tap = damageAfterHolding(2);
  const full = damageAfterHolding(60); // past chargeFrames → full charge
  assert.ok(full > tap, `full charge (${full}) beats a tap (${tap})`);
  assert.ok(full >= 80, `full charge is near one-shot (${full})`);
});

test('taking a hit interrupts a sniper charge without firing', () => {
  let s = duelState();
  arm(s.fighters.p1, 'sniper');
  s.fighters.p1.chargeFrames = 30;           // mid-charge
  s.fighters.p2.x = s.fighters.p1.x + 30;    // within punch range
  // p1 keeps holding (still charging) while p2 punches it the same frame.
  s = run(s, 1, () => ({
    p1: input({ shoot: true, aimX: -1 }),
    p2: input({ shoot: true, aimX: -1 }),
  }));
  assert.ok(s.fighters.p1.hp < MAX_HP, 'p1 got punched');
  assert.equal(s.fighters.p1.chargeFrames, 0, 'charge was interrupted');
  assert.equal(s.projectiles.length, 0, 'the interrupted charge did not fire');
});

// --- Hazards -----------------------------------------------------------------

test('saw blade deals damage + knockback, then respects its cooldown', () => {
  const idx = LEVELS.findIndex((l) => l.id === 'sawmill');
  let s = newState(1, idx);
  s.nextSpawnTimer = 100000;
  const saw = LEVELS[idx].hazards.find((h) => h.type === 'saw');
  const pin = () => {
    const f = s.fighters.p1;
    f.x = saw.x; f.y = saw.y - 11; f.vx = 0; f.vy = 0; // feet resting on the floor, over the saw
  };

  pin();
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.hp, MAX_HP - SAW_DAMAGE, 'one saw hit lands');
  assert.ok(s.fighters.p1.vy < 0, 'knocked up off the saw');
  assert.ok(s.fighters.p1.hazardCooldown > 0, 'immunity window opened');

  pin();
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.hp, MAX_HP - SAW_DAMAGE, 'no re-hit during the cooldown');

  for (let i = 0; i < HAZARD_HIT_COOLDOWN + 3; i++) { pin(); s = stepGame(s, {}, DT); }
  assert.ok(s.fighters.p1.hp <= MAX_HP - 2 * SAW_DAMAGE, 'saw hits again once the cooldown elapses');
});

test('bounce pad launches upward, harder than a jump', () => {
  const idx = LEVELS.findIndex((l) => l.id === 'sawmill');
  let s = newState(1, idx);
  s.nextSpawnTimer = 100000;
  const pad = LEVELS[idx].hazards.find((h) => h.type === 'bounce');
  s.fighters.p1.x = pad.x + pad.w / 2;
  s.fighters.p1.y = pad.y - FIGHTER_HURTBOX.h / 2; // feet on the pad top

  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.vy, -BOUNCE_POWER, 'launched at bounce power');
  assert.ok(s.events.some((e) => e.type === 'bounce' && e.id === 'p1'), 'bounce event emitted');
  assert.ok(BOUNCE_POWER > Math.abs(JUMP_VELOCITY), 'bounce out-launches a normal jump');
});

test('new hazard levels are well-formed and in rotation', () => {
  for (const id of ['sawmill', 'foundry', 'gauntlet']) {
    const level = LEVELS.find((l) => l.id === id);
    assert.ok(level, `${id} exists`);
    assert.ok(Array.isArray(level.hazards) && level.hazards.length > 0, `${id} has hazards`);
    assert.ok(level.spawnPoints.length >= MAX_PLAYERS, `${id} seats ${MAX_PLAYERS} players`);
    for (const h of level.hazards) {
      if (h.type === 'saw') assert.ok(h.r > 0, `${id} saw has a radius`);
      else if (h.type === 'bounce') assert.ok(h.w > 0, `${id} pad has a width`);
      else assert.fail(`${id} has unknown hazard type ${h.type}`);
    }
  }
});

test('wider levels extend the blast zones', () => {
  const canyonIndex = LEVELS.findIndex((l) => l.id === 'canyon');
  assert.ok(canyonIndex >= 0, 'canyon level exists');
  let s = newState(1, canyonIndex);
  s.nextSpawnTimer = 100000;
  s.fighters.p1.x = 2200; // dead past the old 1580 bound, fine on a 2560 level
  s.fighters.p1.y = 500;
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.alive, true, 'in bounds on a wide level');

  s.fighters.p1.x = 2900; // past canyon's blast right (2560 + 300)
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.alive, false, 'out of the wide level bounds');
});

// --- Game modes ----------------------------------------------------------------

function modeState(modeId, ids = ['p1', 'p2'], seed = 1, levelIndex = 0) {
  return createInitialState(ids.map((id) => ({ id })), seed, levelIndex, modeId);
}

test('classic is the default mode and plays identically to explicit classic', () => {
  const cfgs = [{ id: 'p1' }, { id: 'p2' }];
  const script = (i) => ({ p1: input({ right: i % 40 < 20, shoot: true, aimX: 1 }) });
  const a = run(createInitialState(cfgs, 11), 400, script);
  const b = run(createInitialState(cfgs, 11, null, 'classic'), 400, script);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('melee mode: no guns ever drop and planted drops cannot be picked up', () => {
  let s = skipCountdown(modeState('melee'));
  s = run(s, 2000);
  assert.equal(s.drops.length, 0, 'no sky drops in melee');
  s.drops.push({ id: 1, weaponId: 'pistol', x: s.fighters.p1.x, y: s.fighters.p1.y, landed: true });
  s = run(s, 3);
  assert.equal(s.fighters.p1.weaponId, null, 'pickups disabled');
});

test('deathmatch: a kill is tracked, no round end, and the victim respawns protected', () => {
  let s = skipCountdown(modeState('deathmatch'));
  s.nextSpawnTimer = 100000;
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 600;
  s = run(s, 10);
  s.fighters.p2.hp = 5;
  arm(s.fighters.p1, 'pistol');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  s = run(s, 20);
  assert.equal(s.fighters.p2.alive, false);
  assert.equal(s.phase, 'playing', 'deathmatch never enters roundEnd');
  assert.equal(s.fighters.p1.kills, 1);
  assert.equal(s.fighters.p2.deaths, 1);

  s = run(s, RESPAWN_DELAY_FRAMES + 2);
  assert.equal(s.fighters.p2.alive, true, 'respawned');
  assert.equal(s.fighters.p2.hp, MAX_HP);
  assert.ok(s.fighters.p2.invulnFrames > 0, 'spawn protection active');
});

test('spawn protection blocks damage entirely', () => {
  let s = skipCountdown(modeState('deathmatch'));
  s.nextSpawnTimer = 100000;
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 540; // punch range
  s = run(s, 10);
  s.fighters.p2.invulnFrames = 30;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.hp, MAX_HP, 'invulnerable victim took no damage');
});

test('deathmatch: the clock ends the match and most kills wins', () => {
  let s = skipCountdown(modeState('deathmatch'));
  assert.equal(s.matchTimer, MODES.deathmatch.matchTimeFrames);
  s = run(s, 5);
  s.fighters.p1.kills = 3;
  s.fighters.p2.kills = 1;
  s.matchTimer = 2;
  s = run(s, 2);
  assert.equal(s.phase, 'ended');
  assert.equal(s.winnerId, 'p1');
});

test('deathmatch: fewer deaths breaks a kill tie; a dead heat is a draw', () => {
  let s = skipCountdown(modeState('deathmatch'));
  s = run(s, 5);
  s.fighters.p1.kills = 2; s.fighters.p1.deaths = 1;
  s.fighters.p2.kills = 2; s.fighters.p2.deaths = 3;
  s.matchTimer = 1;
  s = stepGame(s, {}, DT);
  assert.equal(s.winnerId, 'p1', 'fewest deaths wins the tiebreak');

  let d = skipCountdown(modeState('deathmatch'));
  d = run(d, 5);
  d.fighters.p1.kills = 2;
  d.fighters.p2.kills = 2;
  d.matchTimer = 1;
  d = stepGame(d, {}, DT);
  assert.equal(d.phase, 'ended');
  assert.equal(d.winnerId, null, 'exact tie is a draw');
});

test('gun game: starts on the first rung, no drops, throw disabled', () => {
  let s = skipCountdown(modeState('gungame'));
  assert.equal(s.fighters.p1.weaponId, MODES.gungame.ladder[0]);
  s = run(s, 1500);
  assert.equal(s.drops.length, 0, 'no sky drops in gun game');
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  assert.equal(s.fighters.p1.weaponId, MODES.gungame.ladder[0], 'throw is disabled');
});

test('gun game: a kill advances the ladder; the victim respawns on their own rung', () => {
  let s = skipCountdown(modeState('gungame'));
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 600;
  s = run(s, 10);
  s.fighters.p2.hp = 5;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  s = run(s, 20);
  assert.equal(s.fighters.p1.kills, 1);
  assert.equal(s.fighters.p1.ladderLevel, 1);
  assert.equal(s.fighters.p1.weaponId, MODES.gungame.ladder[1], 're-armed with the next rung');
  assert.equal(s.phase, 'playing', 'match continues');

  s = run(s, RESPAWN_DELAY_FRAMES + 5);
  assert.equal(s.fighters.p2.alive, true);
  assert.equal(s.fighters.p2.weaponId, MODES.gungame.ladder[0], 'victim keeps their own rung');
});

test('gun game: a final-rung (fists) kill wins the match', () => {
  let s = skipCountdown(modeState('gungame'));
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 540; // punch range
  s = run(s, 10);
  s.fighters.p1.ladderLevel = MODES.gungame.ladder.length - 1;
  s.fighters.p1.weaponId = null; // final rung = fists
  s.fighters.p2.hp = 5;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.phase, 'ended');
  assert.equal(s.winnerId, 'p1');
});

test('hot potato: the bomb arms on round start; the fuse kills the carrier (2P: round over)', () => {
  let s = modeState('hotpotato');
  s = run(s, COUNTDOWN_FRAMES + 1);
  assert.equal(s.phase, 'playing');
  assert.ok(s.bomb, 'bomb armed at round start');
  const carrierId = s.bomb.carrierId;
  assert.ok(s.fighters[carrierId], 'carrier is a real fighter');

  s.bomb.fuse = 2;
  s = run(s, 3);
  assert.equal(s.fighters[carrierId].alive, false, 'fuse expiry killed the carrier');
  assert.equal(s.phase, 'roundEnd', 'one survivor: round over');
  assert.equal(s.bomb, null, 'no bomb ticking under the banner');
  assert.equal(s.roundWinnerId, carrierId === 'p1' ? 'p2' : 'p1');
});

test('hot potato: touching passes the bomb; pass-immunity stops an instant return', () => {
  let s = modeState('hotpotato');
  s = run(s, COUNTDOWN_FRAMES + 1);
  const carrier = s.bomb.carrierId;
  const other = carrier === 'p1' ? 'p2' : 'p1';
  s.fighters[other].x = s.fighters[carrier].x + 5;
  s.fighters[other].y = s.fighters[carrier].y;
  s = stepGame(s, {}, DT);
  assert.equal(s.bomb.carrierId, other, 'bomb passed on touch');
  assert.ok(s.fighters[carrier].bombImmunity > 0, 'old carrier is immune');
  s = stepGame(s, {}, DT); // still overlapping
  assert.equal(s.bomb.carrierId, other, 'immunity holds while overlapping');
});

test('hot potato: with 3 players the bomb re-arms on a survivor after exploding', () => {
  let s = modeState('hotpotato', ['p1', 'p2', 'p3']);
  s = run(s, COUNTDOWN_FRAMES + 1);
  const first = s.bomb.carrierId;
  s.bomb.fuse = 1;
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters[first].alive, false);
  assert.equal(s.phase, 'playing', 'round continues with two alive');
  assert.ok(s.bomb, 'bomb re-armed');
  assert.notEqual(s.bomb.carrierId, first);
  assert.equal(s.bomb.fuse, MODES.hotpotato.bomb.rearmFuse);
});

// --- Saber duel ----------------------------------------------------------------

// Two saber fighters settled on the floor within blade range of each other.
function saberDuel() {
  let s = skipCountdown(modeState('saber'));
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 550; // within saber range (58)
  s = run(s, 10);
  s.fighters.p1.x = 500;
  s.fighters.p2.x = 550;
  return s;
}

test('saber mode: everyone spawns with a saber and no guns ever drop', () => {
  let s = skipCountdown(modeState('saber'));
  assert.equal(s.fighters.p1.weaponId, 'saber');
  assert.equal(s.fighters.p2.weaponId, 'saber');
  assert.ok(!WEAPON_IDS.includes('saber'), 'saber is not in the sky-drop pool');
  s = run(s, 2000);
  assert.equal(s.drops.length, 0);
});

test('saber mode: a swing insta-kills a non-swinging victim', () => {
  let s = saberDuel();
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.alive, false, 'one hit kills');
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundWinnerId, 'p1');
  assert.equal(s.fighters.p1.roundWins, 1);
});

test('saber mode: simultaneous swings clash — no damage, both shoved apart', () => {
  let s = saberDuel();
  s = run(s, 1, () => ({
    p1: input({ shoot: true, aimX: 1 }),
    p2: input({ shoot: true, aimX: -1 }),
  }));
  assert.equal(s.fighters.p1.alive, true, 'p1 survived the clash');
  assert.equal(s.fighters.p2.alive, true, 'p2 survived the clash');
  assert.equal(s.fighters.p1.hp, MAX_HP, 'no chip damage');
  assert.equal(s.fighters.p2.hp, MAX_HP);
  assert.ok(s.fighters.p1.vx < 0 && s.fighters.p2.vx > 0, 'shoved apart');
  assert.ok(s.events.some((e) => e.type === 'saberClash'), 'clash event emitted');
  assert.equal(s.fighters.p1.swingFrames, 0, 'both swings consumed');
  assert.equal(s.fighters.p2.swingFrames, 0);
});

test('saber mode: a recent swing still parries (the active window deflects)', () => {
  let s = saberDuel();
  // p2 swings first while p1 is out of reach — a whiff.
  s.fighters.p1.x = 300;
  s = run(s, 1, () => ({ p2: input({ shoot: true, aimX: -1 }) }));
  assert.equal(s.fighters.p1.alive, true, 'whiffed swing hit nobody');
  assert.ok(s.fighters.p2.swingFrames > 0, 'p2 blade still active');
  // Two frames later p1 closes in and swings — p2's active blade deflects it.
  s.fighters.p1.x = 500;
  s.fighters.p1.vx = 0;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p2.alive, true, 'parried by the active window');
  assert.ok(s.events.some((e) => e.type === 'saberClash'));
});

test('saber mode: swings respect the cooldown and do not auto-repeat', () => {
  let s = saberDuel();
  s.fighters.p2.x = 900; // out of range: count swings via events
  let swings = 0;
  s = run(s, WEAPONS.saber.fireCooldown + 2, (i, st) => {
    swings += st.events.filter((e) => e.type === 'saberSwing').length;
    return { p1: input({ shoot: true, aimX: 1 }) };
  });
  swings += s.events.filter((e) => e.type === 'saberSwing').length;
  assert.equal(swings, 1, 'held attack swings exactly once (no auto-repeat)');
});

// --- Client-side prediction --------------------------------------------------

test('predictFighterStep matches stepGame exactly for a lone fighter', () => {
  // One fighter: checkRoundEnd never fires (<2 fighters); spawns suppressed.
  let s = skipCountdown(createInitialState([{ id: 'p1' }], 5, 0));
  s.nextSpawnTimer = 100000;
  s = run(s, 30); // settle on the floor

  let ghost = structuredClone(s.fighters.p1);
  const script = (i) => {
    if (i === 30 || i === 40) return input({ jump: true });      // jump, then air jump
    if (i < 45) return input({ right: true });
    if (i === 50) return input({ left: true, dash: true });
    if (i < 90) return input({ left: true });
    return input({});
  };
  for (let i = 0; i < 150; i++) {
    const inp = script(i);
    s = stepGame(s, { p1: inp }, DT);
    ghost = predictFighterStep(ghost, inp, s.levelIndex, s.modeId);
    for (const k of ['x', 'y', 'vx', 'vy', 'onGround', 'facing', 'jumpsRemaining',
      'airDashesRemaining', 'dashFrames', 'dashCooldown', 'wallDir', 'fireCooldown']) {
      assert.deepEqual(ghost[k], s.fighters.p1[k], `tick ${i}: ${k} diverged`);
    }
  }
});

test('predictFighterStep contains combat side effects', () => {
  let s = skipCountdown(createInitialState([{ id: 'p1' }], 1, 0));
  s.nextSpawnTimer = 100000;
  s = run(s, 30);
  const ghost = structuredClone(s.fighters.p1);
  ghost.weaponId = 'pistol';
  ghost.fireCooldown = 0;
  const vx0 = ghost.vx;
  const out = predictFighterStep(ghost, input({ shoot: true, aimX: 1 }), 0, 'classic');
  assert.equal(out, ghost, 'mutates and returns the same fighter');
  assert.equal(ghost.fireCooldown, WEAPONS.pistol.fireCooldown, 'shot fired (cooldown set)');
  assert.ok(ghost.vx < vx0, 'recoil applied for real');
});

test('predictFighterStep edge-detects a held jump across replayed ticks', () => {
  let s = skipCountdown(createInitialState([{ id: 'p1' }], 1, 0));
  s.nextSpawnTimer = 100000;
  s = run(s, 30);
  const ghost = structuredClone(s.fighters.p1);
  ghost.prevInput = { ...EMPTY_INPUT }; // snapshot-shaped fighter, seeded prevInput
  predictFighterStep(ghost, input({ jump: true }), 0, 'classic');
  assert.ok(ghost.vy < 0, 'first held tick jumps');
  const jumps = ghost.jumpsRemaining;
  for (let i = 0; i < 10; i++) predictFighterStep(ghost, input({ jump: true }), 0, 'classic');
  assert.equal(ghost.jumpsRemaining, jumps, 'held jump never re-triggers an air jump');
});

test('every level seats a full room of 8 at distinct spawn points, each in its own color', () => {
  assert.ok(FIGHTER_COLORS.length >= MAX_PLAYERS, 'a color per player');
  assert.equal(new Set(FIGHTER_COLORS).size, FIGHTER_COLORS.length, 'colors are distinct');
  const players = Array.from({ length: MAX_PLAYERS }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` }));
  LEVELS.forEach((level, levelIndex) => {
    assert.ok(level.spawnPoints.length >= MAX_PLAYERS, `${level.id} has ${MAX_PLAYERS} spawn points`);
    const state = createInitialState(players, 1, levelIndex);
    const spots = new Set(Object.values(state.fighters).map((f) => `${f.x},${f.y}`));
    assert.equal(spots.size, MAX_PLAYERS, `${level.id}: no two fighters share a spawn`);
  });
});

test('saber duel plays only the saber arenas, round after round; other modes never do', () => {
  const saberIds = new Set(LEVELS.filter((l) => l.tag === 'saber').map((l) => l.id));
  assert.ok(saberIds.size >= 4, 'at least four saber arenas');
  const seen = (modeId) => {
    const ids = new Set()
    for (let seed = 1; seed <= 40; seed++) {
      let s = modeState(modeId, ['p1', 'p2'], seed, null);
      ids.add(LEVELS[s.levelIndex].id);
      for (let round = 0; round < 3; round++) {
        skipCountdown(s);
        s.fighters.p2.hp = 0; s.fighters.p2.alive = false; // p2 drops: round over
        s = run(s, ROUND_END_LINGER + FINAL_KILL_SLOWMO_FRAMES + 4);
        ids.add(LEVELS[s.levelIndex].id);
      }
    }
    return ids;
  };
  const saber = seen('saber');
  assert.ok([...saber].every((id) => saberIds.has(id)), `saber stayed on saber arenas: ${[...saber]}`);
  assert.equal(saber.size, saberIds.size, 'saber rotates through every arena');
  for (const modeId of ['classic', 'melee', 'hotpotato']) {
    assert.ok([...seen(modeId)].every((id) => !saberIds.has(id)), `${modeId} never lands on a saber arena`);
  }
});

test('lava is instantly fatal, cooldown or not', () => {
  const idx = LEVELS.findIndex((l) => l.id === 'refinery');
  let s = modeState('saber', ['p1', 'p2', 'p3'], 1, idx);
  skipCountdown(s);
  const lava = arenaLevel(s).hazards.find((h) => h.type === 'lava');
  const f = s.fighters.p1;
  f.x = lava.x + lava.w / 2; f.y = lava.y + 10; f.vx = 0; f.vy = 0;
  f.hazardCooldown = 50;
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.alive, false, 'p1 burned up');
  assert.equal(s.fighters.p2.alive, true, 'nobody else was touched');
});

// --- Saber Duel: Team Duel rounds + final-kill slow motion --------------------

const FOUR = ['p1', 'p2', 'p3', 'p4'];
// First seed whose opening saber round is (or isn't) a team round.
function saberRound(ids, wantTeams, levelIndex = null) {
  for (let seed = 1; seed < 500; seed++) {
    const s = modeState('saber', ids, seed, levelIndex);
    if (s.teamRound === wantTeams) return skipCountdown(s);
  }
  throw new Error('no seed gave the wanted round type');
}

test('team duels: only in saber, with 3+ players, and only sometimes', () => {
  const rate = (modeId, ids) => {
    let teams = 0;
    for (let seed = 1; seed <= 300; seed++) if (modeState(modeId, ids, seed).teamRound) teams += 1;
    return teams / 300;
  };
  const four = rate('saber', FOUR);
  assert.ok(four > 0.2 && four < 0.5, `about a third of 4-player saber rounds are team duels (got ${four})`);
  assert.ok(rate('saber', [...FOUR, 'p5', 'p6', 'p7', 'p8']) > 0.2, '8 players get team duels too');
  assert.equal(rate('saber', ['p1', 'p2']), 0, 'never 1v1');
  assert.ok(rate('saber', ['p1', 'p2', 'p3']) > 0.2);
  assert.ok(rate('saber', [...FOUR, 'p5']) > 0.2);
  assert.equal(rate('classic', FOUR), 0, 'never outside saber');
});

test('Master survives one strike, hits behind, refills eight and resets in solo rounds', () => {
  const configs = ['blue', 'red', 'green'].map(colorId => ({ id: colorId, colorId }));
  let s = skipCountdown(createInitialState(configs, 7, 0, 'saber', { teams: 'always' }));
  const place = () => {
    for (const [id, x] of [['blue', 450], ['red', 500], ['green', 850]]) {
      Object.assign(s.fighters[id], { x, y: 350, vx: 0, vy: 0, invulnFrames: 0 });
    }
  };
  place();
  s = run(s, 1, () => ({ blue: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.red.hp, 100);
  assert.equal(s.fighters.red.alive, true);
  s = run(s, 15);
  place();
  s.fighters.red.throwsLeft = 0;
  s = run(s, 1, () => ({ red: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.blue.alive, false);
  assert.equal(s.fighters.red.throwsLeft, 8);
  s.settings.teams = 'off';
  s.phase = 'roundEnd';
  s.roundEndTimer = 1;
  s = run(s, 1);
  assert.equal(s.fighters.red.isMaster, false);
  assert.equal(s.fighters.red.hp, 100);
  assert.equal(s.fighters.red.throwsLeft, 5);
});

test('saber FFA: random safe, separated spawns each round with deterministic replay', () => {
  for (const level of LEVELS.filter(l => l.tag === 'saber')) {
    const assignments = new Set();
    for (let count = 2; count <= 8; count++) {
      const configs = Array.from({ length: count }, (_, i) => ({ id: 'p' + i }));
      for (let seed = 1; seed <= 12; seed++) {
        let s = createInitialState(configs, seed, null, 'saber', { teams: 'off', map: level.id });
        assert.deepEqual(s, createInitialState(configs, seed, null, 'saber', { teams: 'off', map: level.id }));
        const points = arenaLevel(s).spawnPoints;
        const poses = () => Object.values(s.fighters).map(f => `${f.x},${f.y}`);
        assert.equal(new Set(poses()).size, count, 'no shared spawns');
        for (const f of Object.values(s.fighters)) {
          assert.ok(points.some(p => p.x === f.x && p.y === bottom(f)), `${level.id}: authored safe spawn`);
        }
        if (count === 2) {
          const [a, b] = Object.values(s.fighters);
          const distance = (p, q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
          const farthestFrom = f => Math.max(...points.map(p => distance({ x: f.x, y: bottom(f) }, p)));
          assert.ok(distance(a, b) === farthestFrom(a) || distance(a, b) === farthestFrom(b), 'two players start far apart');
        }
        if (count === 8) {
          assignments.add(poses().join('|'));
          for (let round = 0; round < 3; round++) {
            s.phase = 'roundEnd';s.roundEndTimer = 1;
            s = stepGame(s, {}, DT);
            assert.equal(s.phase, 'countdown');
            assert.equal(s.teamRound, false);
            assignments.add(poses().join('|'));
          }
        }
      }
    }
    assert.ok(assignments.size > 12, `${level.id}: spawn assignments change across rounds`);
  }
});

test('landing feedback: one impact on touchdown, scaled by speed, no countdown or standing spam', () => {
  const landFrom = (height, phase = 'playing') => {
    let s = newState();s.phase = phase;s.countdownTimer = 1000;
    Object.assign(s.fighters.p1, { x: 180, y: FLOOR.y - FIGHTER_HURTBOX.h / 2 - height, vy: 0, onGround: false });
    const impacts = [];
    for (let i = 0; i < 100; i++) { s = stepGame(s, {}, DT);impacts.push(...s.events.filter(e => e.type === 'land' && e.id === 'p1')); }
    return impacts;
  };
  const low = landFrom(20), high = landFrom(200);
  assert.equal(low.length, 1);assert.equal(high.length, 1);
  assert.ok(high[0].impact > low[0].impact);assert.ok(high[0].impact <= 1);
  assert.equal(landFrom(0).length, 0);assert.equal(landFrom(20, 'countdown').length, 0);
});

test('team duels: even sides, Light spawns left of Dark', () => {
  const ids = [...FOUR, 'p5', 'p6', 'p7', 'p8'];
  const s = saberRound(ids, true);
  const all = Object.values(s.fighters);
  const light = all.filter((f) => f.team === 'light');
  const dark = all.filter((f) => f.team === 'dark');
  assert.equal(light.length, 4);
  assert.equal(dark.length, 4);
  const rightmostLight = Math.max(...light.map((f) => f.x));
  const leftmostDark = Math.min(...dark.map((f) => f.x));
  // Shared center columns (floor + gantry) can put one of each side at the same x.
  assert.ok(rightmostLight <= leftmostDark, 'no Light fighter starts right of a Dark one');
  const avg = (list) => list.reduce((t, f) => t + f.x, 0) / list.length;
  assert.ok(avg(light) < avg(dark), 'Light holds the left side');
});

test('team duels: blades pass through allies but still kill enemies', () => {
  let s = saberRound(FOUR, true, LEVELS.findIndex((l) => l.id === 'icebase'));
  const all = Object.values(s.fighters);
  const attacker = all.find((f) => f.team === 'light');
  const ally = all.find((f) => f.team === 'light' && f.id !== attacker.id);
  const enemy = all.find((f) => f.team === 'dark');
  // Ally right next to the attacker; the enemy far away for now.
  const place = () => {
    attacker.x = 200; ally.x = 245; ally.y = attacker.y;
    for (const f of all) { f.vx = 0; f.invulnFrames = 0; }
  };
  for (const f of all) if (f !== attacker && f !== ally) f.x = 1100;
  place();
  s = run(s, 1, () => ({ [attacker.id]: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters[ally.id].alive, true, 'teammate unharmed');
  assert.equal(s.fighters[ally.id].hp, MAX_HP);

  s = run(s, 40); // let the swing cool down
  const a = s.fighters[attacker.id];
  const e = s.fighters[enemy.id];
  a.throwsLeft = 0;
  e.x = a.x + 45; e.y = a.y; e.vx = 0; e.invulnFrames = 0;
  s = run(s, 1, () => ({ [attacker.id]: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters[enemy.id].alive, false, 'enemy cut down');
  assert.equal(s.fighters[attacker.id].throwsLeft, 5, 'team kill credit refills meter');
});

test('team duels: the last side standing scores for every member, fallen allies too', () => {
  let s = saberRound(FOUR, true);
  const all = Object.values(s.fighters);
  const light = all.filter((f) => f.team === 'light');
  const dark = all.filter((f) => f.team === 'dark');
  light[1].hp = 0; light[1].alive = false; // one Light member already down
  for (const f of dark) { f.hp = 0; f.alive = false; }
  s = run(s, 1);
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundWinnerTeam, 'light');
  for (const f of light) assert.equal(s.fighters[f.id].roundWins, 1, `${f.id} (light) scores`);
  for (const f of dark) assert.equal(s.fighters[f.id].roundWins, 0, `${f.id} (dark) doesn't`);
});

test('team duels: a round does not end while both sides still stand', () => {
  let s = saberRound(FOUR, true);
  const all = Object.values(s.fighters);
  const light = all.filter((f) => f.team === 'light');
  const dark = all.filter((f) => f.team === 'dark');
  light[0].hp = 0; light[0].alive = false;
  dark[0].hp = 0; dark[0].alive = false;
  s = run(s, 1);
  assert.equal(s.phase, 'playing', 'one of each side still up: keep fighting');
});

test('saber rounds linger longer after the final kill, for the slow-motion replay', () => {
  let s = saberDuel();
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.phase, 'roundEnd');
  assert.ok(s.roundEndTimer >= ROUND_END_LINGER + FINAL_KILL_SLOWMO_FRAMES - 1, 'saber linger includes the replay');
  let c = duelState();
  c.fighters.p2.hp = 0; c.fighters.p2.alive = false;
  c = run(c, 1);
  assert.ok(c.roundEndTimer <= ROUND_END_LINGER, 'classic linger unchanged');
});

// --- Saber Duel: block + throw -------------------------------------------------

const guardLeft = () => input({ block: true, aimX: -1 });  // p2 facing p1
const guardRight = () => input({ block: true, aimX: 1 });  // p2 turned away

test('Saber Duel air jump flips once at the launch point without changing jump speed', () => {
  let s = saberDuel();
  const jump = () => ({ p1: input({ jump: true, left: true }) });
  s = run(s, 1, jump);
  assert.equal(s.fighters.p1.flip, null);
  s = run(s, 2);
  const before = s.fighters.p1;
  s = run(s, 1, jump);
  const f = s.fighters.p1;
  assert.deepEqual(f.flip, { age: 0, dir: -1, x: before.x, y: before.y + FIGHTER_HURTBOX.h / 2 });
  assert.equal(f.vy, JUMP_VELOCITY + GRAVITY);
  s = run(s, 12, () => ({ p1: input({ right: true, jump: true }) }));
  assert.equal(s.fighters.p1.flip.dir, -1);
  assert.equal(s.fighters.p1.flip.age, 12);
  assert.equal(f.flip.age, 0);
  assert.equal(run(s, 12).fighters.p1.flip, null);
});

test('saber block: a guard facing the attacker stops the swing and staggers them', () => {
  let s = saberDuel();
  s = run(s, 11, () => ({ p2: guardLeft() }));
  assert.equal(s.fighters.p2.blocking, true, 'guard is up');
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }), p2: guardLeft() }));
  assert.equal(s.fighters.p2.alive, true, 'blocked: still alive');
  assert.ok(s.fighters.p1.flinchFrames > 0, 'attacker staggered');
  assert.equal(s.fighters.p1.vx, 0);
  assert.equal(s.fighters.p1.staggerFrames, 33);
  assert.ok(s.events.some((e) => e.type === 'saberBlock'), 'block event for sparks + sound');
});

test('saber block: no protection from behind', () => {
  let s = saberDuel();
  s = run(s, 3, () => ({ p2: guardRight() }));
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }), p2: guardRight() }));
  assert.equal(s.fighters.p2.alive, false, 'a swing in the back still kills');
});

test('saber block: holds at most BLOCK_MAX_FRAMES, then needs a release and a recharge', () => {
  let s = saberDuel();
  s = run(s, BLOCK_MAX_FRAMES + 3, () => ({ p2: guardLeft() }));
  assert.equal(s.fighters.p2.blocking, false, 'guard broke');
  s = run(s, BLOCK_BREAK_COOLDOWN + 10, () => ({ p2: guardLeft() }));
  assert.equal(s.fighters.p2.blocking, false, 'still down while held: must release');
  s = run(s, 1, () => ({ p2: input({ aimX: -1 }) }));
  s = run(s, 2, () => ({ p2: guardLeft() }));
  assert.equal(s.fighters.p2.blocking, true, 'released, recharged: guard back up');
});

test('saber block: slower walking and no swinging behind a guard', () => {
  const walk = (block) => {
    let s = saberDuel();
    s.fighters.p2.x = 1000;
    s = run(s, 30, () => ({ p1: input({ right: true, block, aimX: 1 }) }));
    return Math.abs(s.fighters.p1.vx);
  };
  assert.ok(walk(true) < walk(false) * 0.6, 'blocking slows you down');

  let s = saberDuel();
  s = run(s, 3, () => ({ p1: input({ block: true, aimX: 1 }) }));
  s = run(s, 1, () => ({ p1: input({ block: true, shoot: true, aimX: 1 }) }));
  assert.equal(s.fighters.p1.swingFrames, 0, 'no swing while blocking');
  assert.equal(s.fighters.p2.alive, true);
});

test('Master Duel always equips two opposing Masters, including after round reset', () => {
  assert.throws(() => modeState('master', FOUR), /exactly two/);
  let s = createInitialState([{id:'a', colorId:'blue'}, {id:'b', colorId:'green'}],
    1, null, 'master', { teams:'always', roundWins:10 });
  for (let i = 0; i < 3; i++) {
    assert.equal(s.teamRound, false);
    assert.equal(LEVELS[s.levelIndex].tag, 'saber');
    assert.ok(s.arena);
    for (const f of Object.values(s.fighters)) {
      assert.ok(f.isMaster);
      assert.equal(f.hp, 200);
      assert.equal(f.weaponId, 'saber');
      assert.equal(f.throwsLeft, 8);
      f.throwsLeft = 0;
      f.hp = 1;
    }
    s.phase = 'roundEnd';
    s.roundEndTimer = 1;
    s = run(s, 1);
  }
});

for (const mode of ['saber', 'master']) {
  test(mode + ': opposing throws clash once and return without damage or refunds', () => {
    let s = run(skipCountdown(modeState(mode)), 10);
    s.fighters.p1.x = 500;
    s.fighters.p2.x = 700;
    s = run(s, 1, () => ({p1: input({throw:true, aimX:1}), p2:input({throw:true, aimX:-1})}));
    let clashes = 0;
    for (let i = 0; i < 28; i++) {
      s = run(s, 1);
      for (const e of s.events.filter(e => e.type === 'saberClash')) {
        clashes++;
        assert.ok(Math.abs(e.x - 600) < 0.01);
        assert.equal(s.projectiles.length, 2);
        assert.ok(s.projectiles.every(p => p.returning));
      }
    }
    assert.equal(clashes, 1);
    assert.equal(s.projectiles.length, 0);
    for (const f of Object.values(s.fighters)) {
      assert.equal(f.weaponId, 'saber');
      assert.equal(f.saberOut, false);
      assert.equal(f.hp, f.maxHp);
      assert.equal(f.throwsLeft, mode === 'master' ? 7 : 4);
      assert.equal(f.roundStats.clashes, 1);
    }
  });
}

function throwDuel() {
  let s = saberDuel();
  s.fighters.p2.x = 640; // out of swing range, in the throw's path
  s.fighters.p2.vx = 0;
  return s;
}

test('held guard stops swings without bounce or stagger after the twelfth frame', () => {
  let s = run(saberDuel(), 12, () => ({ p2: guardLeft() }));
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }), p2: guardLeft() }));
  assert.equal(s.fighters.p2.hp, MAX_HP);
  assert.equal(s.fighters.p1.staggerFrames, 0);
  assert.equal(s.fighters.p1.flinchFrames, 0);
  assert.equal(s.fighters.p1.vx, 0);
  assert.equal(s.fighters.p2.vx, 0);
  assert.ok(s.events.some(e => e.type === 'saberBlock' && !e.parry));
});

test('five throws per fighter, two-thirds reach, restored on next round', () => {
  let s = throwDuel();
  s.fighters.p2.x = 800;
  const toss = () => ({ p1: input({ throw: true, aimX: 1 }) });
  for (let i = 0; i < 5; i++) {
    s = run(s, 1, toss);
    s = run(s, 13);
    assert.ok(Math.abs(s.projectiles[0].x - 754) < 0.001);
    s = run(s, 15);
    assert.equal(s.fighters.p1.throwsLeft, 4 - i);
  }
  s = run(s, 1, toss);
  assert.equal(s.projectiles.length, 0);
  assert.equal(s.fighters.p1.weaponId, 'saber');
  assert.equal(s.fighters.p2.throwsLeft, 5);
  s.fighters.p2.x = 550;
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.phase, 'roundEnd');
  s = run(s, s.roundEndTimer + 1);
  assert.equal(s.fighters.p1.throwsLeft, 5);
});

test('3-player saber kill refills only the thrower, even on their last throw', () => {
  let s = skipCountdown(modeState('saber', ['p1', 'p2', 'p3']));
  s = run(s, 10);
  const { p1, p2, p3 } = s.fighters;
  p1.x = 500;
  p1.throwsLeft = 1;
  p2.x = 640;
  p2.y = p1.y;
  p2.hp = 50;
  p3.x = 950;
  p3.throwsLeft = 2;
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  assert.equal(s.fighters.p1.throwsLeft, 0);
  s = run(s, 30);
  assert.equal(s.fighters.p1.kills, 1);
  assert.equal(s.fighters.p1.throwsLeft, 5);
  assert.equal(s.fighters.p3.throwsLeft, 2);
  assert.equal(s.phase, 'playing');
});

test('saber throw: a round trip damages once', () => {
  let s = throwDuel();
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  assert.equal(s.fighters.p1.weaponId, null, 'hands empty while it flies');
  assert.equal(s.projectiles.filter((p) => p.kind === 'saber').length, 1);
  s = run(s, 30);
  assert.equal(s.fighters.p2.hp, 50);
  assert.equal(s.fighters.p1.weaponId, 'saber');
  s.fighters.p2.x = 640;
  s.fighters.p2.vx = 0;
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  s = run(s, 15);
  assert.equal(s.fighters.p2.alive, false, 'second throw finishes the duel');
  assert.equal(s.fighters.p1.throwsLeft, 3, 'no refill in 1v1');
});

test("saber throw: it returns to its owner's hand after a miss", () => {
  let s = throwDuel();
  s.fighters.p2.x = 1100; // well clear
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 0, aimY: -1 }) })); // straight up
  let caught = false;
  for (let i = 0; i < SABER_THROW_MAX_FRAMES + 5 && !caught; i++) {
    s = run(s, 1);
    caught = s.fighters.p1.weaponId === 'saber';
  }
  assert.ok(caught, 'saber back in hand');
  assert.equal(s.projectiles.length, 0);
  assert.equal(s.fighters.p2.alive, true);
});

test('saber throw: a guard facing it knocks it back', () => {
  let s = throwDuel();
  s = run(s, 3, () => ({ p2: guardLeft() }));
  s = run(s, 1, () => ({ p1: input({ throw: true, aimX: 1 }), p2: guardLeft() }));
  let blocked = false;
  for (let i = 0; i < 30; i++) {
    s = run(s, 1, () => ({ p2: guardLeft() }));
    blocked ||= s.events.some((e) => e.type === 'saberBlock');
  }
  assert.ok(blocked, 'the guard stopped it');
  assert.equal(s.fighters.p2.alive, true, 'blocker unharmed');
  for (let i = 0; i < SABER_THROW_MAX_FRAMES && s.fighters.p1.weaponId !== 'saber'; i++) s = run(s, 1);
  assert.equal(s.fighters.p1.weaponId, 'saber', 'knocked back home to the thrower');
});

test('saber throw: other modes still throw guns', () => {
  let c = duelState();
  arm(c.fighters.p1, 'pistol');
  c = run(c, 1, () => ({ p1: input({ throw: true, aimX: 1 }) }));
  assert.ok(!c.projectiles.some((p) => p.kind === 'saber'), 'classic throws guns, not sabers');
});

// --- Server: stalled clients ----------------------------------------------------

test('server: a player whose inputs stop arriving lets go of everything but aim', () => {
  const room = { sendTo() {}, broadcast() {} };
  const game = new GameServer(room, [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }], 'classic');
  game.receiveInput('p1', 0, { ...EMPTY_INPUT, right: true, shoot: true, block: true, aimX: 0.6, aimY: -0.8 });
  const sentAt = game.lastInputAt.p1;

  game.expireStaleInputs(sentAt + INPUT_STALE_MS - 1);
  assert.equal(game.inputs.p1.right, true, 'a short gap keeps the held input');

  game.expireStaleInputs(sentAt + INPUT_STALE_MS + 1);
  assert.equal(game.inputs.p1.right, false, 'stalled: stops walking');
  assert.equal(game.inputs.p1.shoot, false);
  assert.equal(game.inputs.p1.block, false);
  assert.equal(game.inputs.p1.aimX, 0.6, 'aim kept');

  game.receiveInput('p1', 1, { ...EMPTY_INPUT, left: true });
  assert.equal(game.inputs.p1.left, true, 'the next input restores control');

  // And the sim really stands a stalled fighter still.
  game.state.phase = 'playing'; game.state.countdownTimer = 0;
  game.receiveInput('p2', 0, { ...EMPTY_INPUT, right: true });
  game.expireStaleInputs(game.lastInputAt.p2 + INPUT_STALE_MS + 1);
  for (let i = 0; i < 30; i++) game.tick();
  const x = game.state.fighters.p2.x;
  for (let i = 0; i < 30; i++) game.tick();
  assert.equal(game.state.fighters.p2.x, x, 'no more walking once the input expired');
});

// --- Dynamic saber arenas ---------------------------------------------------

test('saber arenas: every map safely seats 2 through 8 on its selected layout', () => {
  for (let count = 2; count <= 8; count++) {
    const ids = Array.from({ length: count }, (_, i) => `p${i}`);
    for (const [index, base] of LEVELS.entries()) {
      if (base.tag !== 'saber') continue;
      let s = modeState('saber', ids, 1, index);
      const level = arenaLevel(s);
      assert.equal(s.arena.size, count <= 3 ? 'compact' : count <= 5 ? 'standard' : 'expanded');
      assert.equal(new Set(Object.values(s.fighters).map((f) => `${f.x},${f.y}`)).size, count);
      s = run(skipCountdown(s), 15);
      for (const f of Object.values(s.fighters)) {
        assert.ok(f.alive && f.onGround, `${base.id}, ${count} players: ${f.id} settles safely`);
        assert.ok(f.x > 0 && f.x < level.width);
      }
      if (s.teamRound) {
        const light = Object.values(s.fighters).filter((f) => f.team === 'light');
        const dark = Object.values(s.fighters).filter((f) => f.team === 'dark');
        assert.ok(Math.max(...light.map((f) => f.x)) < Math.min(...dark.map((f) => f.x)));
      }
    }
  }
});

test('reactor lifts: carry riders both ways and prediction matches authoritative movement', () => {
  const index = LEVELS.findIndex((l) => l.id === 'reactor');
  for (const frame of [20, ELEVATOR_PERIOD / 2 + 20]) {
    let s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, index));
    s.arena.frame = frame;
    const lift = arenaLevel(s).arenaPlatforms[0];
    Object.assign(s.fighters.p1, { x: lift.x + lift.w / 2,
      y: lift.y - FIGHTER_HURTBOX.h / 2, onGround: true, vy: 0 });
    const previous = structuredClone(s);
    const predicted = structuredClone(s.fighters.p1);
    predictFighterStep(predicted, EMPTY_INPUT, index, 'saber', structuredClone(s.arena));
    s = stepGame(s, {}, DT);
    assert.deepEqual(previous.arena.frame, frame, 'input arena is not mutated');
    assert.equal(predicted.y, s.fighters.p1.y);
    assert.equal(predicted.onGround, true);
    assert.notEqual(s.fighters.p1.y, previous.fighters.p1.y, 'rider travels with lift');
    assert.ok(Math.abs(bottom(s.fighters.p1) - arenaLevel(s).arenaPlatforms[0].y) < 0.001);
  }
});

test('reactor lifts: jump and down release the rider', () => {
  const index = LEVELS.findIndex((l) => l.id === 'reactor');
  for (const action of [{ jump: true }, { down: true }]) {
    let s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, index));
    const lift = arenaLevel(s).arenaPlatforms[0];
    Object.assign(s.fighters.p1, { x: lift.x + lift.w / 2,
      y: lift.y - FIGHTER_HURTBOX.h / 2, onGround: true, vy: 0 });
    s = run(s, 3, () => ({ p1: input(action) }));
    assert.equal(s.fighters.p1.onGround, false);
    assert.ok(action.jump ? s.fighters.p1.vy < 0 : s.fighters.p1.vy > 0);
  }
});

test('treetop bridges: warn, collapse, remove support and rebuild after the cooldown', () => {
  const index = LEVELS.findIndex((l) => l.id === 'treetops');
  let s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, index));
  const bridge = arenaLevel(s).arenaPlatforms[0];
  Object.assign(s.fighters.p1, { x: bridge.x + bridge.w / 2,
    y: bridge.y - FIGHTER_HURTBOX.h / 2, onGround: true, vy: 0 });
  s = run(s, BRIDGE_LOAD_FRAMES - 1);
  assert.equal(s.arena.bridges[bridge.id].load, BRIDGE_LOAD_FRAMES - 1);
  assert.ok(arenaLevel(s).platforms.some((p) => p.id === bridge.id));
  s = run(s, 1);
  assert.equal(s.arena.bridges[bridge.id].remaining, BRIDGE_REBUILD_FRAMES);
  assert.ok(!arenaLevel(s).platforms.some((p) => p.id === bridge.id));
  assert.equal(s.fighters.p1.onGround, false, 'collapse removes support');
  // Return to a safe deck so this remains a playing round during rebuilding.
  const spawn = arenaLevel(s).spawnPoints[0];
  Object.assign(s.fighters.p1, { x: spawn.x, y: spawn.y - FIGHTER_HURTBOX.h / 2, vy: 0 });
  s = run(s, BRIDGE_REBUILD_FRAMES);
  assert.ok(arenaLevel(s).platforms.some((p) => p.id === bridge.id));
  assert.equal(s.arena.bridges[bridge.id].load, 0);
});

test('arena state: countdown freezes mechanics, snapshots include them and new rounds reset them', () => {
  const room = { sendTo() {}, broadcast(msg) { this.last = msg; } };
  const game = new GameServer(room, [{ id: 'p1' }, { id: 'p2' }], 'saber');
  game.state.arena.frame = 22;
  game.state.arena.bridges['bridge-0'] = { load: 40, remaining: 0 };
  game.state.arena.crystals['crystal-left'] = 180;
  game.state = run(game.state, 10);
  assert.equal(game.state.arena.frame, 22);
  game.broadcastSnapshot();
  assert.deepEqual(room.last.arena, game.state.arena);
  game.state.phase = 'roundEnd';
  game.state.roundEndTimer = 1;
  const next = stepGame(game.state, {}, DT);
  assert.equal(next.arena.frame, 0);
  assert.deepEqual(next.arena.bridges, {});
  assert.deepEqual(next.arena.crystals, {});
  assert.equal(next.phase, 'countdown');
});

test('new moving terrain carries riders both ways at every size and prediction agrees', () => {
  for (const id of ['outpost', 'clouds', 'hangar']) for (const count of [2, 4, 8]) {
    const index = LEVELS.findIndex((l) => l.id === id);
    for (const frame of [40, ARENA_MOTION_PERIOD / 2 + 40]) {
      let s = skipCountdown(modeState('saber', Array.from({ length: count }, (_, i) => `p${i}`), 1, index));
      s.arena.frame = frame;
      const level = arenaLevel(s);
      const p = id === 'outpost' ? level.arenaPlatforms[0] : level.solids.find((p) => p.motion);
      Object.assign(s.fighters.p0, { x: p.x + p.w / 8, y: p.y - FIGHTER_HURTBOX.h / 2,
        vy: 0, vx: 0, onGround: true });
      const oldX = s.fighters.p0.x, oldY = s.fighters.p0.y;
      for (let tick = 0; tick < 20; tick++) {
        const f = structuredClone(s.fighters.p0);
        predictFighterStep(f, EMPTY_INPUT, index, 'saber', structuredClone(s.arena));
        s = stepGame(s, {}, DT);
        assert.equal(f.x, s.fighters.p0.x, `${id} predicted x`);
        assert.equal(f.y, s.fighters.p0.y, `${id} predicted y`);
        assert.equal(f.onGround, true, `${id} rider stays supported`);
      }
      assert.ok(s.fighters.p0.x !== oldX || s.fighters.p0.y !== oldY, `${id} rider moves`);
    }
  }
});

test('shuttle leaves enough headroom underneath throughout its cycle at all sizes', () => {
  const index = LEVELS.findIndex((l) => l.id === 'hangar');
  for (const count of [2, 4, 8]) {
    const s = modeState('saber', Array.from({ length: count }, (_, i) => `p${i}`), 1, index);
    for (let frame = 0; frame <= ARENA_MOTION_PERIOD; frame += 30) {
      s.arena.frame = frame;
      const level = arenaLevel(s), hull = level.solids.find((p) => p.id === 'shuttle-hull');
      const floor = level.solids[0];
      assert.ok(floor.y - hull.y - hull.h > FIGHTER_HURTBOX.h, 'a fighter fits below the shuttle');
    }
  }
});

test('lava warns before rising, kills on contact at peak, and leaves upper routes safe', () => {
  const index = LEVELS.findIndex((l) => l.id === 'refinery');
  let s = skipCountdown(modeState('saber', ['p1', 'p2', 'p3'], 1, index));
  s.arena.frame = LAVA_CYCLE.rest;
  const warned = arenaLevel(s);
  assert.ok(warned.arenaNotice.includes('2'));
  assert.equal(warned.hazards[0].y, LEVELS[index].hazards[0].y * 0.85);
  assert.equal(warned.hazards[0].warning, LAVA_CYCLE.warning);
  s.arena.frame = LAVA_CYCLE.rest + LAVA_CYCLE.warning + LAVA_CYCLE.rise - 1;
  const level = arenaLevel(s);
  Object.assign(s.fighters.p1, { x: level.spawnPoints[4].x,
    y: level.spawnPoints[4].y - FIGHTER_HURTBOX.h / 2, onGround: true });
  Object.assign(s.fighters.p3, { x: level.spawnPoints[7].x,
    y: level.spawnPoints[7].y - FIGHTER_HURTBOX.h / 2, onGround: true });
  s = stepGame(s, {}, DT);
  assert.equal(s.fighters.p1.alive, false, 'low pillar is submerged');
  assert.equal(s.fighters.p2.alive, true, 'side landing pad stays safe');
  assert.equal(s.fighters.p3.alive, true, 'upper gantry stays safe');
  s.arena.frame = Object.values(LAVA_CYCLE).reduce((a, b) => a + b, 0);
  assert.equal(arenaLevel(s).hazards[0].y, warned.hazards[0].y, 'lava returns to rest');
});

test('ice preserves released momentum and its alternating launch boost matches prediction', () => {
  const index = LEVELS.findIndex((l) => l.id === 'icebase');
  let ice = skipCountdown(modeState('saber', ['p1', 'p2', 'p3', 'p4'], 1, index));
  let plain = newState();
  for (const s of [ice, plain]) Object.assign(s.fighters.p1,
    { x: 150, y: 600 - FIGHTER_HURTBOX.h / 2, vx: 5, vy: 0, onGround: true });
  ice = run(ice, 10); plain = run(plain, 10);
  assert.ok(ice.fighters.p1.vx > plain.fighters.p1.vx * 3, 'ice keeps momentum after release');
  for (const [frame, boosted] of [[0, true], [180, false]]) {
    let s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, index));
    s.arena.frame = frame;
    const pad = arenaLevel(s).hazards[0];
    Object.assign(s.fighters.p1, { x: pad.x + pad.w / 2, y: pad.y - FIGHTER_HURTBOX.h / 2,
      onGround: true, vx: 0, vy: 0 });
    const f = structuredClone(s.fighters.p1);
    predictFighterStep(f, EMPTY_INPUT, index, 'saber', structuredClone(s.arena));
    s = stepGame(s, {}, DT);
    assert.equal(s.fighters.p1.vy, -BOUNCE_POWER * (boosted ? PAD_BOOST_FACTOR : 1));
    assert.equal(f.vy, s.fighters.p1.vy);
    const pads = arenaLevel(s).hazards;
    assert.notEqual(pads[0].boosted, pads[1].boosted, 'one boosted pad at a time');
  }
});

test('crystal barriers require a nearby aimed swing and cannot regrow inside a fighter', () => {
  const index = LEVELS.findIndex((l) => l.id === 'crystals');
  let s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, index));
  const p = arenaLevel(s).arenaCrystals[0];
  Object.assign(s.fighters.p1, { x: p.x - 30, y: p.y + p.h - FIGHTER_HURTBOX.h / 2,
    onGround: true, vx: 0, vy: 0 });
  s = stepGame(s, { p1: input({ shoot: true, aimX: -1 }) }, DT);
  assert.ok(arenaLevel(s).solids.some((r) => r.id === p.id), 'a swing away leaves the barrier');
  s = run(s, WEAPONS.saber.fireCooldown + 1);
  s = stepGame(s, { p1: input({ shoot: true, aimX: 1 }) }, DT);
  assert.equal(s.arena.crystals[p.id], CRYSTAL_REBUILD_FRAMES);
  assert.ok(s.events.some((ev) => ev.type === 'crystalBreak'));
  assert.ok(!arenaLevel(s).solids.some((r) => r.id === p.id), 'broken barrier no longer collides');
  assert.ok(arenaLevel(s).solids.some((r) => r.id === 'crystal-right'), 'other barrier stays intact');
  Object.assign(s.fighters.p1, { x: p.x + p.w / 2, vy: 0 });
  s.arena.crystals[p.id] = 1;
  s = run(s, 2);
  assert.equal(s.arena.crystals[p.id], 1, 'regrowth waits until the fighter leaves');
  s.fighters.p1.x = p.x - 60;
  s = run(s, 1);
  assert.equal(s.arena.crystals[p.id], 0);
  assert.ok(arenaLevel(s).solids.some((r) => r.id === p.id), 'barrier regrows when clear');
});

test('all dynamic saber maps replay deterministically without mutating input state', () => {
  for (const [index, level] of LEVELS.entries()) {
    if (level.tag !== 'saber') continue;
    const start = skipCountdown(modeState('saber', ['p1', 'p2', 'p3', 'p4'], 9, index));
    const untouched = structuredClone(start);
    const a = run(start, 150), b = run(start, 150);
    assert.deepEqual(a, b, level.id);
    assert.deepEqual(start, untouched, `${level.id} input stays immutable`);
  }
});

test('saber feedback: slash attribution, highlights and round resets are authoritative', () => {
  let s = saberDuel();
  s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  assert.equal(s.killFeed.length, 1);
  assert.equal(s.killFeed[0].killerId, 'p1');
  assert.equal(s.killFeed[0].victimId, 'p2');
  assert.equal(s.killFeed[0].cause, 'saber');
  assert.equal(s.fighters.p1.roundStats.kills, 1);
  assert.equal(s.roundHighlights[0].label, 'Most eliminations');
  assert.deepEqual(s.roundHighlights[0].playerIds, ['p1']);
  assert.ok(s.events.some((ev) => ev.type === 'hit' && ev.cause === 'saber'));
  const kills = s.fighters.p1.kills;
  s = run(s, s.roundEndTimer);
  assert.equal(s.phase, 'countdown');
  assert.deepEqual(s.killFeed, []);
  assert.deepEqual(s.roundHighlights, []);
  assert.equal(s.fighters.p1.roundStats.kills, 0);
  assert.equal(s.fighters.p1.kills, kills, 'match totals survive round resets');
});

test('saber feedback: normal blocks and perfect parries are counted separately', () => {
  for (const [frames, parry] of [[1, true], [13, false]]) {
    let s = run(saberDuel(), frames, () => ({ p2: guardLeft() }));
    s = run(s, 1, () => ({ p1: input({ shoot: true, aimX: 1 }), p2: guardLeft() }));
    const ev = s.events.find((e) => e.type === 'saberBlock');
    assert.equal(ev.parry, parry);
    assert.equal(s.fighters.p2.roundStats.blocks, 1);
    assert.equal(s.fighters.p2.roundStats.parries, parry ? 1 : 0);
    assert.deepEqual(s.killFeed, []);
  }
});

test('saber feedback: a clash credits both fighters and guard exhaustion emits once', () => {
  let s = run(saberDuel(), 1, () => ({
    p1: input({ shoot: true, aimX: 1 }), p2: input({ shoot: true, aimX: -1 }),
  }));
  assert.equal(s.fighters.p1.roundStats.clashes, 1);
  assert.equal(s.fighters.p2.roundStats.clashes, 1);
  assert.deepEqual(s.events.find((e) => e.type === 'saberClash').fighterIds, ['p1', 'p2']);
  s = saberDuel();
  let breaks = 0;
  s = run(s, BLOCK_MAX_FRAMES + BLOCK_BREAK_COOLDOWN + 10, (_, state) => {
    breaks += state.events.filter((ev) => ev.type === 'guardBreak').length;
    return { p2: guardLeft() };
  });
  assert.equal(breaks, 1);
  assert.equal(s.fighters.p2.alive, true, 'feedback does not change guard rules');
});

test('saber feedback: environmental deaths do not award kills and feed stays bounded', () => {
  let s = skipCountdown(modeState('saber', Array.from({ length: 8 }, (_, i) => `p${i}`)));
  s.teamRound = false;
  for (let i = 0; i < 6; i++) s.fighters[`p${i}`].y = 5000;
  s = run(s, 1);
  assert.equal(s.killFeed.length, 4);
  assert.ok(s.killFeed.every((ev) => ev.killerId === null && ev.cause === 'fall'));
  assert.ok(Object.values(s.fighters).every((f) => f.roundStats.kills === 0));
  const lavaIndex = LEVELS.findIndex((l) => l.id === 'refinery');
  s = skipCountdown(modeState('saber', ['p1', 'p2'], 1, lavaIndex));
  const lava = arenaLevel(s).hazards[0];
  Object.assign(s.fighters.p1, { x: lava.x + 50, y: lava.y + 20 });
  s = run(s, 1);
  assert.equal(s.killFeed[0].cause, 'lava');
});

test('saber feedback: tied highlights include everyone and empty awards are omitted', () => {
  const s = saberDuel();
  assert.deepEqual(roundHighlightsFor(s.fighters), []);
  for (const f of Object.values(s.fighters)) f.roundStats.parries = 2;
  const awards = roundHighlightsFor(s.fighters);
  assert.equal(awards.length, 1);
  assert.deepEqual(awards[0].playerIds, ['p1', 'p2']);
  assert.equal(awards[0].value, 2);
});

test('saber feedback: snapshots retain the feed and awards after events are drained', () => {
  const room = { sendTo() {}, broadcast(msg) { this.last = msg; } };
  const game = new GameServer(room, [{ id: 'p1' }, { id: 'p2' }], 'saber');
  game.state = run(saberDuel(), 1, () => ({ p1: input({ shoot: true, aimX: 1 }) }));
  game.broadcastSnapshot();
  const first = structuredClone(room.last);
  game.broadcastSnapshot();
  assert.deepEqual(room.last.killFeed, first.killFeed);
  assert.deepEqual(room.last.roundHighlights, first.roundHighlights);
  assert.ok(room.last.roundHighlights.length > 0);
  game.removePlayer('p2');
  assert.equal(game.state.killFeed.at(-1).cause, 'disconnect');
  assert.equal(game.state.fighters.p1.roundStats.kills, 1, 'disconnect adds no kill');
});

// --- Runner -----------------------------------------------------------------
test('emote: holding loops beyond one second and releasing stops immediately', () => {
  let s = run(newState(), 90);
  s = stepGame(s, { p1: input({ emote: true }) }, DT);
  assert.equal(s.fighters.p1.emoteFrames, EMOTE_FRAMES);
  for (let i = 0; i < EMOTE_FRAMES * 3 + 5; i++) {
    const predicted = structuredClone(s.fighters.p1);
    predictFighterStep(predicted, input({ emote: true }), s.levelIndex, s.modeId, s.arena);
    s = stepGame(s, { p1: input({ emote: true }) }, DT);
    assert.ok(s.fighters.p1.emoteFrames > 0, 'Emote stopped while held');
    assert.equal(predicted.emoteFrames, s.fighters.p1.emoteFrames, 'Loop boundary prediction');
  }
  s = stepGame(s, { p1: input() }, DT);
  assert.equal(s.fighters.p1.emoteFrames, 0);
  s = stepGame(s, { p1: input({ emote: true }) }, DT);
  assert.equal(s.fighters.p1.emoteFrames, EMOTE_FRAMES);
});

test('emote: controls cancel immediately and prediction matches the server', () => {
  for (const action of ['left', 'right', 'jump', 'shoot', 'dash', 'throw', 'block']) {
    let s = run(newState(), 90);
    s = stepGame(s, { p1: input({ emote: true }) }, DT);
    const predicted = structuredClone(s.fighters.p1);
    const controls = input({ emote: true, [action]: true });
    predictFighterStep(predicted, controls, s.levelIndex, s.modeId, s.arena);
    s = stepGame(s, { p1: controls }, DT);
    assert.equal(s.fighters.p1.emoteFrames, 0, action);
    assert.equal(predicted.emoteFrames, 0, 'predicted ' + action);
  }
});

test('emote: online input is accepted and animation state is broadcast', () => {
  const room = { sendTo() {}, broadcast(msg) { this.last = msg; } };
  const game = new GameServer(room, [{ id: 'p1' }, { id: 'p2' }], 'classic');
  game.state = run(newState(), 90);
  game.receiveInput('p1', 0, { ...EMPTY_INPUT, emote: true });
  game.state = stepGame(game.state, game.inputs, DT);
  game.broadcastSnapshot();
  assert.equal(room.last.fighters.find(f => f.id === 'p1').emoteFrames, EMOTE_FRAMES);
});

let failed = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`  ok    ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}
console.log(failed ? `\n${failed}/${tests.length} tests failed` : `\nall ${tests.length} tests passed`);
process.exit(failed ? 1 : 0);
