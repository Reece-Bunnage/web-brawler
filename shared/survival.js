// Deterministic co-op wave director and input-driven NPCs. Runs on the same
// authoritative simulator as human movement; clients never drive enemy AI.
import { SURVIVAL, FIGHTER_HURTBOX, COUNTDOWN_FRAMES, ENDED_LINGER_FRAMES } from './constants.js';
import { arenaLevel } from './arenas.js';

export const ENEMIES = {
  swordsman: { name: 'Swordsman', hp: 40, speed: 3.1, damage: 25, windup: 36, recovery: 40, color: '#df8868' },
  flanker: { name: 'Flanker', hp: 40, speed: 4.8, damage: 25, windup: 27, recovery: 32, color: '#bd9aff' },
  guard: { name: 'Armored Guard', hp: 120, speed: 2.4, damage: 35, windup: 48, recovery: 48, color: '#b9c9d4' },
  elite: { name: 'Elite Captain', hp: 240, speed: 3, damage: 40, windup: 42, recovery: 42, color: '#ffca63' },
};

export function humanFighters(state) {
  return Object.values(state.fighters).filter((f) => !f.isNpc);
}

export function initializeSurvival(state) {
  state.survival = { wave: 1, cleared: 0, pending: [], spawnTimer: 0, breakTimer: 0, nextNpc: 1, victory: false };
  for (const f of humanFighters(state)) { f.team = 'players'; f.maxHp = SURVIVAL.playerHp; f.hp = f.maxHp; }
  placeHumans(state);
  prepareWave(state);
}

function placeHumans(state) {
  const humans = humanFighters(state), points = arenaLevel(state).spawnPoints;
  const center = (points[0].x + points.at(-1).x) / 2;
  const spacing = points.length > 1 ? (points.at(-1).x - points[0].x) / (points.length - 1) : 0;
  humans.forEach((f, i) => {
    f.x = center + (i - (humans.length - 1) / 2) * spacing;
    f.y = points[0].y - FIGHTER_HURTBOX.h / 2;
  });
}

function prepareWave(state) {
  const run = state.survival;
  const count = SURVIVAL.baseEnemies + run.wave * SURVIVAL.perWave
    + (humanFighters(state).length - 1) * SURVIVAL.perExtraPlayer;
  run.pending = Array.from({ length: count }, (_, i) =>
    run.wave >= 3 && i % 3 === 2 ? 'guard' : run.wave >= 2 && i % 3 === 1 ? 'flanker' : 'swordsman');
  if (run.wave === SURVIVAL.waves) run.pending[run.pending.length - 1] = 'elite';
  run.spawnTimer = 0;
}

export function stepSurvivalSpawns(state, createFighter, resetFighter) {
  const run = state.survival;
  for (const f of Object.values(state.fighters)) {
    if (f.isNpc && !f.alive && --f.corpseTimer <= 0) delete state.fighters[f.id];
  }
  if (run.spawnTimer > 0) run.spawnTimer--;
  const active = Object.values(state.fighters).filter((f) => f.isNpc && f.alive).length;
  const cap = Math.min(SURVIVAL.maxActive, 3 + humanFighters(state).length);
  if (!run.pending.length || active >= cap || run.spawnTimer > 0) return;
  const type = run.pending.shift(), stats = ENEMIES[type], ordinal = run.nextNpc++;
  const id = `npc${ordinal}`;
  const f = createFighter({ id, name: stats.name }, 0);
  resetFighter(f);
  const spawns = arenaLevel(state).enemySpawns;
  const spawn = spawns[(ordinal - 1) % spawns.length];
  Object.assign(f, { isNpc: true, npcType: type, team: 'enemies', color: stats.color,
    maxHp: stats.hp, hp: stats.hp, moveSpeed: stats.speed, weaponId: 'katana',
    x: spawn.x, y: spawn.y - FIGHTER_HURTBOX.h / 2,
    invulnFrames: SURVIVAL.spawnWarning, spawnFrames: SURVIVAL.spawnWarning,
    attackWindup: 0, attackRecovery: 0, attackAim: 1, targetId: null, targetTimer: 0,
    corpseTimer: SURVIVAL.corpseLife });
  state.fighters[id] = f;
  run.spawnTimer = SURVIVAL.spawnInterval;
  state.events.push({ type: 'enemySpawn', id, x: f.x, y: f.y });
}

export function enemyInputs(state, f) {
  const input = { left: false, right: false, jump: false, down: false, shoot: false, block: false,
    dash: false, throw: false, aimX: f.facing, aimY: 0 };
  if (!f.alive) return input;
  if (f.spawnFrames > 0) { f.spawnFrames--; return input; }
  const targets = humanFighters(state).filter((p) => p.alive);
  if (f.targetTimer > 0) f.targetTimer--;
  let target = f.targetTimer > 0 ? targets.find((p) => p.id === f.targetId) : null;
  if (!target) {
    // Spread pressure across the team instead of piling every entrance enemy
    // onto the closest ally. A short commitment prevents target oscillation.
    const score = (p) => Math.hypot(p.x - f.x, p.y - f.y)
      + Object.values(state.fighters).filter((n) => n.isNpc && n.alive && n.id !== f.id
        && n.targetId === p.id).length * SURVIVAL.targetCrowdPenalty;
    targets.sort((a, b) => score(a) - score(b));
    target = targets[0];
    f.targetId = target?.id ?? null;f.targetTimer = SURVIVAL.targetHold;
  }
  if (!target) return input;
  const type = ENEMIES[f.npcType];
  if (f.staggerFrames > 0 || f.flinchFrames > 0) { f.attackWindup = 0; return input; }
  if (f.attackWindup > 0) {
    input.aimX = f.attackAim;
    if (--f.attackWindup === 0) { input.shoot = true; f.attackRecovery = type.recovery; }
    return input;
  }
  if (f.attackRecovery > 0) { f.attackRecovery--; return input; }
  const dx = target.x - f.x, dy = target.y - f.y;
  input.aimX = Math.sign(dx) || f.facing;
  const guard = f.npcType === 'guard' || f.npcType === 'elite';
  if (guard && Math.abs(dx) < 180 && Math.abs(dy) < 70 && (state.tick + Number(f.id.slice(3)) * 23) % 180 < 45) {
    input.block = true;
    return input;
  }
  const attackers = Object.values(state.fighters).filter((p) => p.isNpc && p.alive
    && p.attackWindup > 0 && p.targetId === target.id).length;
  if (Math.abs(dx) < SURVIVAL.attackRange && Math.abs(dy) < SURVIVAL.attackHeight && !f.fireCooldown) {
    if (attackers < SURVIVAL.maxAttackers) {
      f.attackWindup = type.windup; f.attackAim = input.aimX; f.targetId = target.id;
    }
    return input;
  }
  input.left = dx < -40; input.right = dx > 40;
  // This prototype's low platforms need only direct jumps and a timed air
  // jump. Downward pursuit drops through rather than camping on a platform.
  input.down = f.onGround && dy > SURVIVAL.jumpHeight;
  input.jump = dy < -SURVIVAL.jumpHeight && Math.abs(dx) < SURVIVAL.jumpApproach
    && (f.onGround || (f.vy >= -1 && f.jumpsRemaining > 0));
  return input;
}

export function finishSurvivalStep(state, resetFighter) {
  const humans = humanFighters(state), run = state.survival;
  if (!humans.some((f) => f.alive)) { endRun(state, false); return; }
  if (run.pending.length || Object.values(state.fighters).some((f) => f.isNpc && f.alive)) return;
  run.cleared = run.wave;
  if (run.wave === SURVIVAL.waves) { endRun(state, true); return; }
  state.phase = 'intermission';run.breakTimer = SURVIVAL.intermission;
  state.projectiles = [];
  for (const f of humans) {
    resetFighter(f); f.team = 'players'; f.weaponId = 'katana';
  }
  placeHumans(state);
  for (const f of Object.values(state.fighters)) if (f.isNpc) delete state.fighters[f.id];
  state.events.push({ type: 'waveClear', wave: run.wave });
}

export function stepIntermission(state) {
  if (--state.survival.breakTimer > 0) return;
  state.survival.wave++;
  state.phase = 'countdown';state.countdownTimer = COUNTDOWN_FRAMES;
  prepareWave(state);
  state.events.push({ type: 'waveReady', wave: state.survival.wave });
}

function endRun(state, victory) {
  state.survival.victory = victory;
  state.phase = 'ended';state.endTimer = ENDED_LINGER_FRAMES;
  state.winnerId = victory ? 'players' : null;
  state.events.push({ type: 'matchEnd', winnerId: state.winnerId, victory });
}
