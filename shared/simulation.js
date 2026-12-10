// Transport-agnostic simulation core.
// stepGame(state, inputs, dt) is pure: no environment imports, no module
// globals — everything the sim knows lives in the state object (including the
// RNG cursor for weapon drops), so the same code runs on the server (online)
// and in the browser (local), and tests are deterministic for a given seed.

import {
  GRAVITY, TERMINAL_VY, GROUND_ACCEL, GROUND_FRICTION, AIR_ACCEL, AIR_DRAG,
  ICE_FRICTION, ICE_ACCEL_FACTOR,
  MOVE_SPEED, JUMP_VELOCITY, AIR_JUMPS, FLIP_FRAMES,
  DASH_SPEED, DASH_FRAMES, DASH_COOLDOWN, AIR_DASHES,
  WALL_SLIDE_SPEED, WALL_JUMP_VY, WALL_JUMP_KICK,
  FIGHTER_HURTBOX, GUN_MOUNT_Y, MAX_HP, FIGHTER_COLORS, HIT_FLINCH_FRAMES,
  PUNCH_DAMAGE, PUNCH_RANGE, PUNCH_RADIUS, PUNCH_KNOCKBACK, PUNCH_COOLDOWN,
  SAW_DAMAGE, SAW_KNOCKBACK, HAZARD_HIT_COOLDOWN, BOUNCE_POWER,
  THROW_SPEED, THROW_DAMAGE, THROW_KNOCKBACK, THROW_LIFE,
  WEAPON_SPAWN_INTERVAL, WEAPON_SPAWN_MAX, WEAPON_DROP_FALL_SPEED, PICKUP_RADIUS,
  ROUND_WINS_TARGET, COUNTDOWN_FRAMES, ROUND_END_LINGER, ENDED_LINGER_FRAMES,
  SABER_ROUND_END_LINGER,
  RESPAWN_DELAY_FRAMES, SPAWN_INVULN_FRAMES, FINAL_KILL_SLOWMO_FRAMES,
  BLOCK_MAX_FRAMES, BLOCK_BREAK_COOLDOWN, BLOCK_RELEASE_COOLDOWN, BLOCK_MOVE_FACTOR,
  BLOCK_STAGGER_FRAMES, PARRY_WINDOW, SABER_THROW_LIMIT, saberCapacity,
  STEEL_PARRY_STAGGER_FRAMES,
  SABER_THROW_OFFSET, SABER_THROW_SPEED, SABER_RETURN_SPEED, SABER_THROW_OUT_FRAMES, SABER_THROW_MAX_FRAMES,
  SABER_THROW_RADIUS, SABER_CATCH_RADIUS,
  SURVIVAL, EMOTE_FRAMES,
} from './constants.js';
import { WEAPONS, WEAPON_IDS } from './weapons.js';
import { blastBounds, levelPool, LEVELS } from './levels.js';
import { canFormTeams, colorFor, normalizeSettings } from './lobby.js';
import { masterClass, hasStaff, RIPOSTE_READY_FRAMES, DUELIST_PARRY_WINDOW,
  FORCE_CONE_DOT, FORCE_GUARD_FACTOR, FORCE_LIFT } from './masterClasses.js';
import { getMode } from './modes.js';
import { QUICKDRAW } from './quickdraw.js';
import { JUGGERNAUT } from './juggernaut.js';
import { arenaLevel, createArena, stepArena, breakArenaCrystals, isOnIce } from './arenas.js';
import { emptyRoundStats, recordSaberFeedback, roundHighlightsFor } from './feedback.js';
import { initializeSurvival, stepSurvivalSpawns, enemyInputs, finishSurvivalStep,
  stepIntermission, ENEMIES, chipBossGuard, advanceBossPhase } from './survival.js';

export const EMPTY_INPUT = Object.freeze({
  left: false, right: false, down: false, jump: false, shoot: false, dash: false, throw: false,
  block: false, emote: false, force: false, swap: false, crouch: false,
  aimX: 0, aimY: 0,
});

// Frames of ignoring pass-through platforms after pressing down on one.
const DROP_THROUGH_FRAMES = 10;

// --- State construction ---------------------------------------------------

// levelIndex: pass an index to pin the map (tests); null picks one by seed.
export function createInitialState(fighterConfigs, seed = 1, levelIndex = null, modeId = 'classic', settings = {}) {
  const fighters = {};
  fighterConfigs.forEach((cfg, i) => {
    fighters[cfg.id] = createFighter(cfg, i);
  });
  const mode = getMode(modeId);
  if (mode.allMasters && fighterConfigs.length !== 2) throw new RangeError('Master Duel requires exactly two players');
  const state = {
    tick: 0,
    phase: 'countdown',
    modeId: mode.id,
    settings: normalizeSettings(settings),
    startingPlayers: fighterConfigs.length,
    countdownTimer: COUNTDOWN_FRAMES,
    roundEndTimer: 0,
    endTimer: 0,
    roundNumber: 1,
    roundWinnerId: null,
    roundWinnerTeam: null, // team rounds: 'light' | 'dark' | null
    teamRound: false,      // this round is a Light vs Dark team duel
    winnerId: null,
    matchTimer: mode.matchTimeFrames ?? null, // frames left in a timed mode
    bomb: null,       // hot potato: {carrierId, fuse}
    rng: seed >>> 0,
    levelIndex: 0, // set for real just below (needs the rng cursor in place)
    nextSpawnTimer: Math.floor(WEAPON_SPAWN_INTERVAL / 2), // first gun comes early
    nextEntityId: 1,
    fighters,
    drops: [],        // guns on/over the map: {id, weaponId, x, y, landed}
    projectiles: [],  // {id, ownerId, weaponId, x, y, vx, vy, life}
    events: [],
    killFeed: [],
    roundHighlights: [],
  };
  const pool = levelPool(mode.levelTag);
  state.levelIndex = levelIndex ?? pool[Math.floor(nextRandom(state) * pool.length)];
  if (mode.saberThrow && state.settings.map !== 'random') state.levelIndex = LEVELS.findIndex(l => l.id === state.settings.map);
  resetFightersForRound(state);
  if (mode.survival) initializeSurvival(state);
  return state;
}

function getLevel(state) {
  return arenaLevel(state);
}

function createFighter(cfg, index) {
  return {
    id: cfg.id,
    name: cfg.name || cfg.id,
    colorIndex: index % FIGHTER_COLORS.length,
    color: colorFor(cfg.colorId)?.color ?? FIGHTER_COLORS[index % FIGHTER_COLORS.length],
    colorId: colorFor(cfg.colorId)?.id ?? null,
    preferredSide: colorFor(cfg.colorId)?.side ?? null,
    classId: masterClass(cfg.classId).id,
    masterClassId: null,
    x: 0, y: 0, vx: 0, vy: 0,
    facing: index % 2 === 0 ? 1 : -1,
    aimX: index % 2 === 0 ? 1 : -1,
    aimY: 0,
    hp: MAX_HP,
    maxHp: MAX_HP,
    isNpc: false,
    alive: true,
    roundWins: 0,
    kills: 0,
    deaths: 0,
    ladderLevel: 0,          // gun game: rung index into mode.ladder
    team: null,              // team rounds: 'light' | 'dark'
    respawnTimer: 0,         // respawn modes: frames until a dead fighter returns
    invulnFrames: 0,         // spawn protection countdown
    bombImmunity: 0,         // hot potato: frames this fighter can't receive the bomb
    onGround: false,
    jumpsRemaining: AIR_JUMPS,
    flip: null,
    weaponId: null,          // null = fists
    fireCooldown: 0,
    chargeFrames: 0,         // > 0 while charging a charge-weapon (sniper)
    swingFrames: 0,          // > 0 while a melee swing is active (clash-parries)
    emoteFrames: 0,
    blocking: false,         // saber block held up this tick
    blockFrames: 0,          // how long the current block has been held
    blockCooldown: 0,        // frames until blocking is allowed again
    blockNeedsRelease: false,// a broken block won't restart until released
    throwsLeft: SABER_THROW_LIMIT,
    staggerFrames: 0,
    saberOut: false,         // saber is mid-throw (hands empty until caught)
    flinchFrames: 0,
    dropThroughTimer: 0,
    dashFrames: 0,           // > 0 while mid-dash
    dashDir: 1,
    dashCooldown: 0,
    airDashesRemaining: AIR_DASHES,
    wallDir: 0,              // -1/1 = pressing into a wall on that side (this frame)
    hazardCooldown: 0,       // brief hazard immunity after a saw hit
    bounced: false,          // set by a bounce pad this frame; consumed for the event
    prevInput: { ...EMPTY_INPUT }, // sim-side edge detection
  };
}

function resetFightersForRound(state) {
  state.killFeed = [];
  state.roundHighlights = [];
  const mode = getMode(state.modeId);
  state.arena = mode.saberThrow ? createArena(state) : null;
  let spawnPoints = getLevel(state).spawnPoints;
  let list = Object.values(state.fighters);
  assignTeams(state, mode, list);
  if ((mode.id === 'saber' || mode.blaster || mode.saberDeathmatch) && !state.teamRound) {
    // Choose from authored safe points, starting randomly and spreading the
    // remaining players away from their nearest opponent (especially in 2–4P).
    const candidates = [...spawnPoints];
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(state) * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const selected = [candidates.pop()];
    while (selected.length < list.length && candidates.length) {
      let best = 0, bestDistance = -1;
      candidates.forEach((point, i) => {
        const distance = Math.min(...selected.map(other =>
          (point.x - other.x) ** 2 + (point.y - other.y) ** 2));
        if (distance > bestDistance) { best = i;bestDistance = distance; }
      });
      selected.push(candidates.splice(best, 1)[0]);
    }
    // Randomize who receives each selected position, too.
    for (let i = selected.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(state) * (i + 1));
      [selected[i], selected[j]] = [selected[j], selected[i]];
    }
    spawnPoints = selected;
  }
  if (mode.quickdraw) {
    spawnPoints = [...spawnPoints];
    for (let i = spawnPoints.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(state) * (i + 1));
      [spawnPoints[i], spawnPoints[j]] = [spawnPoints[j], spawnPoints[i]];
    }
    const wait = QUICKDRAW.waitMin + Math.floor(nextRandom(state) * (QUICKDRAW.waitMax - QUICKDRAW.waitMin + 1));
    state.countdownTimer = QUICKDRAW.blindFrames + QUICKDRAW.revealFrames + wait;
    state.quickdraw = { total: state.countdownTimer, revealAt: state.countdownTimer - QUICKDRAW.blindFrames };
  }
  if (state.teamRound) {
    // Light side spawns on the left, Dark on the right.
    const byX = [...spawnPoints].sort((a, b) => a.x - b.x);
    const light = list.filter((f) => f.team === 'light');
    const dark = list.filter((f) => f.team === 'dark');
    if (!mode.juggernaut && list.length % 2 === 1) {
      const smaller = light.length < dark.length ? light : dark;
      const master = smaller[Math.floor(nextRandom(state) * smaller.length)];
      master.isMaster = true;
      master.maxHp = MAX_HP * 2;
    }
    list = [...light, ...dark];
    spawnPoints = [...byX.slice(0, light.length), ...byX.slice(byX.length - dark.length)];
  }
  list.forEach((f, i) => {
    const spawn = spawnPoints[i % spawnPoints.length];
    f.x = spawn.x;
    f.y = spawn.y - FIGHTER_HURTBOX.h / 2; // spawn.y is a feet position
    f.facing = mode.juggernaut ? (f.isJedi ? -1 : 1) : i % 2 === 0 ? 1 : -1;
    f.aimX = f.facing;
    f.aimY = 0;
    f.bombImmunity = 0;
    resetFighterCombatState(f);
    // Gun game hands you your ladder rung, saber duel its saber; else fists.
    f.weaponId = mode.ladder ? mode.ladder[f.ladderLevel] : (mode.equip ?? null);
    if (mode.blaster && !mode.juggernaut) f.blasterAmmo = WEAPONS.blaster.magazine;
    if (mode.juggernaut && !f.isJedi) { f.weaponId = 'blaster';f.blasterAmmo = WEAPONS.blaster.magazine; }
    f.hasSaber = f.weaponId === 'saber';
  });
}

// Resolve lobby colors anew each team round. Keep both sides playable.
function assignTeams(state, mode, list) {
  state.teamRound = false;
  for (const f of list) {
    f.team = null;
    f.isJedi = false;
    f.isMaster = Boolean(mode.allMasters);
    f.masterClassId = mode.allMasters ? masterClass(f.classId).id : null;
    if (mode.saberThrow) f.maxHp = f.isMaster ? MAX_HP * 2 : MAX_HP;
  }
  const ev = mode.teamEvent;
  if (mode.juggernaut && list.length >= 2) {
    const fewestTurns = Math.min(...list.map(f => f.jediTurns ?? 0));
    const eligible = list.filter(f => (f.jediTurns ?? 0) === fewestTurns);
    const jedi = eligible[Math.floor(nextRandom(state) * eligible.length)];
    jedi.isJedi = true;jedi.jediTurns = (jedi.jediTurns ?? 0) + 1;
    jedi.isMaster = true;
    jedi.masterClassId = JUGGERNAUT.classes[(state.roundNumber - 1) % JUGGERNAUT.classes.length];
    jedi.maxHp = JUGGERNAUT.baseHp + JUGGERNAUT.hpPerExtraOpponent * (list.length - 2);
    for (const f of list) f.team = f.isJedi ? 'dark' : 'light';
    state.teamRound = true;
    return;
  }
  const policy = state.settings.teams;
  if (!ev || policy === 'off' || list.length < 2) return;
  const chosen = list.every(f => f.preferredSide);
  if (chosen && !canFormTeams(list)) return;
  if (policy === 'mixed' && (list.length < ev.minPlayers || nextRandom(state) >= ev.chance)) return;
  if (chosen) {
    const flexible = list.filter(f => f.preferredSide === 'random');
    for (const f of list) {
      f.team = f.preferredSide === 'random' ? (nextRandom(state) < 0.5 ? 'light' : 'dark') : f.preferredSide;
    }
    if (list.every(f => f.team === list[0].team)) {
      const other = list[0].team === 'light' ? 'dark' : 'light';
      flexible[Math.floor(nextRandom(state) * flexible.length)].team = other;
    }
    state.teamRound = true;
    return;
  }
  const order = [...list];
  for (let i = order.length - 1; i > 0; i--) { // Fisher-Yates on the sim rng
    const j = Math.floor(nextRandom(state) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  order.forEach((f, i) => { f.team = i < order.length / 2 ? 'light' : 'dark'; });
  state.teamRound = true;
}

function sameTeam(state, a, b) {
  return (state.teamRound || getMode(state.modeId).survival) && a && b && a.id !== b.id && a.team != null && a.team === b.team;
}

// Shared between round resets and mid-round respawns so the two can't drift.
// Does NOT touch position, facing, or match-long stats (roundWins, kills…).
function resetFighterCombatState(f) {
  f.roundStats = emptyRoundStats();
  f.vx = 0;
  f.vy = 0;
  f.hp = f.maxHp ?? MAX_HP;
  f.alive = true;
  f.onGround = false;
  f.jumpsRemaining = AIR_JUMPS;
  f.flip = null;
  f.weaponId = null;
  f.fireCooldown = 0;
  f.chargeFrames = 0;
  f.swingFrames = 0;
  f.emoteFrames = 0;
  f.riposteFrames = 0;
  f.forceCooldown = 0;
  f.forceFrames = 0;
  f.forceRelease = false;
  f.forceAimX = f.facing;
  f.forceAimY = 0;
  f.splitSaberOut = false;
  f.ammo = QUICKDRAW.ammo;
  f.reloadFrames = 0;
  f.hatFrames = 0;
  f.hatCooldown = 0;
  f.hatOff = false;
  f.blasterAmmo = 0;
  f.crouching = false;
  f.rollFrames = 0;
  f.rollCooldown = 0;
  f.blocking = false;
  f.blockFrames = 0;
  f.blockCooldown = 0;
  f.blockNeedsRelease = false;
  f.throwsLeft = saberCapacity(f);
  f.staggerFrames = 0;
  f.saberOut = false;
  f.flinchFrames = 0;
  f.dropThroughTimer = 0;
  f.dashFrames = 0;
  f.dashCooldown = 0;
  f.airDashesRemaining = AIR_DASHES;
  f.wallDir = 0;
  f.hazardCooldown = 0;
  f.bounced = false;
  f.respawnTimer = 0;
  f.invulnFrames = 0;
}

// Deterministic RNG (mulberry32): the cursor lives in state so replaying the
// same inputs from the same seed reproduces every weapon drop.
function nextRandom(state) {
  state.rng = (state.rng + 0x6D2B79F5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// --- Main step --------------------------------------------------------------

export function stepGame(state, inputs, dt) {
  // Purity via clone-then-mutate: callers never see their input state change.
  const next = structuredClone(state);
  next.tick += 1;
  next.events = [];
  const mode = getMode(next.modeId);

  switch (next.phase) {
    case 'intermission': {
      stepIntermission(next);
      return next;
    }
    case 'countdown': {
      next.countdownTimer -= 1;
      // Inputs tracked but ignored, so held buttons don't edge-trigger at start.
      for (const f of Object.values(next.fighters)) {
        f.prevInput = { ...(inputs[f.id] || EMPTY_INPUT) };
      }
      if (next.countdownTimer <= 0) {
        next.phase = 'playing';
        if (mode.quickdraw) next.quickdraw.drawTick = next.tick;
        next.events.push({ type: 'roundStart', round: next.roundNumber, quickdraw: Boolean(mode.quickdraw) });
        if (mode.bomb) armBomb(next, mode);
      }
      return next;
    }

    case 'roundEnd': {
      next.roundEndTimer -= 1;
      // Physics keeps running so the last kill plays out under the banner.
      for (const f of Object.values(next.fighters)) {
        if (f.alive) stepFighterPhysics(next, f, EMPTY_INPUT);
      }
      if (next.roundEndTimer <= 0) beginNextRoundOrEnd(next);
      return next;
    }

    case 'ended': {
      if (next.endTimer > 0) {
        next.endTimer -= 1;
        for (const f of Object.values(next.fighters)) {
          if (f.alive) stepFighterPhysics(next, f, EMPTY_INPUT);
        }
      }
      return next;
    }
  }

  // --- playing ---
  if (mode.survival) stepSurvivalSpawns(next, createFighter, resetFighterCombatState);
  stepArena(next);
  if (mode.weaponSpawns) stepWeaponSpawns(next);
  stepDrops(next);
  if (mode.respawn) stepRespawns(next, mode);

  for (const fighter of Object.values(next.fighters)) {
    const input = fighter.isNpc ? enemyInputs(next, fighter) : inputs[fighter.id] || EMPTY_INPUT;
    if (fighter.alive) {
      if (mode.saberThrow || mode.survival) fighter.roundStats.survivalFrames++;
      stepFighter(next, fighter, input, mode);
    }
    fighter.prevInput = { ...input };
  }

  stepForcePowers(next);
  breakArenaCrystals(next);
  if (mode.equip) stepSaberHits(next); // melee swings resolve after everyone stepped
  stepProjectiles(next);
  if (mode.pickups) checkPickups(next);
  stepHazards(next);
  checkBlastZones(next);
  recordSaberFeedback(next);
  if (mode.bomb) stepBomb(next, mode);
  if (mode.rounds) checkRoundEnd(next);
  if (mode.survival) finishSurvivalStep(next, resetFighterCombatState);
  // A gun-game final kill can end the match mid-tick; don't tick the clock then.
  if (next.matchTimer != null && next.phase === 'playing') stepMatchTimer(next);

  return next;
}

// --- Client-side prediction -------------------------------------------------------

// Advance ONE fighter one tick on a throwaway state shim — used by the online
// client to predict its own fighter between authoritative snapshots. Combat
// side effects are contained: projectiles/events land in shim arrays that the
// caller discards, punches hit nobody (the shim holds only this fighter, and
// the punch loop skips self), and the shim rng only feeds shot spread — the
// server sim's RNG cursor is never touched. Movement, cooldowns, recoil, and
// stage physics (incl. bounce pads) all run for real, which is what
// prediction needs. Mutates fighter and the optional prediction-owned arena;
// callers pass clones of authoritative snapshot state.
export function predictFighterStep(fighter, input, levelIndex, modeId = 'classic', arena = null) {
  const shim = {
    levelIndex,
    modeId,
    arena,
    fighters: { [fighter.id]: fighter },
    projectiles: [],
    drops: [],
    events: [],
    bomb: null,
    nextEntityId: 1,
    rng: 0,
  };
  stepArena(shim);
  stepFighter(shim, fighter, input, getMode(modeId));
  stepForcePowers(shim);
  breakArenaCrystals(shim);
  fighter.prevInput = { ...input };
  return fighter;
}

// --- Fighter stepping -----------------------------------------------------------

function stepFighter(state, fighter, input, mode) {
  fighter.forceCooldown = Math.max(0, (fighter.forceCooldown ?? 0) - 1);
  fighter.forceRelease = false;
  if (fighter.forceFrames > 0) {
    if (fighter.flinchFrames > 0 || fighter.staggerFrames > 0) fighter.forceFrames = 0;
    else if (--fighter.forceFrames === 0) fighter.forceRelease = true;
  }
  fighter.riposteFrames = Math.max(0, (fighter.riposteFrames ?? 0) - 1);
  fighter.emoteFrames = Math.max(0, (fighter.emoteFrames ?? 0) - 1);
  if (fighter.fireCooldown > 0) fighter.fireCooldown -= 1;
  if (fighter.flinchFrames > 0) fighter.flinchFrames -= 1;
  if (fighter.dropThroughTimer > 0) fighter.dropThroughTimer -= 1;
  if (fighter.dashCooldown > 0) fighter.dashCooldown -= 1;
  if (fighter.invulnFrames > 0) fighter.invulnFrames -= 1;
  if (fighter.swingFrames > 0) fighter.swingFrames -= 1;

  if (fighter.flip && ++fighter.flip.age >= FLIP_FRAMES) fighter.flip = null;
  if (fighter.staggerFrames > 0) {
    fighter.emoteFrames = 0;
    fighter.staggerFrames--;
    stepFighterPhysics(state, fighter, EMPTY_INPUT);
    return;
  }
  updateAim(fighter, input);
  if (mode.blaster && fighter.weaponId === 'blaster') {
    if (fighter.reloadFrames > 0) {
      if (--fighter.reloadFrames === 0) {
        fighter.blasterAmmo = WEAPONS.blaster.magazine;
        state.events.push({ type: 'reloadDone', id: fighter.id });
      }
    } else if (fighter.blasterAmmo === 0 || (pressed(input, fighter.prevInput, 'force') && fighter.blasterAmmo < WEAPONS.blaster.magazine)) {
      fighter.reloadFrames = 90;
      state.events.push({ type: 'reload', id: fighter.id });
    }
  }
  if (mode.blaster && !mode.juggernaut && pressed(input, fighter.prevInput, 'swap')
    && fighter.hasSaber && !fighter.saberOut && !fighter.swingFrames && !fighter.flinchFrames) {
    fighter.weaponId = fighter.weaponId === 'blaster' ? 'saber' : 'blaster';
    fighter.blocking = false;fighter.blockFrames = 0;
    fighter.blockNeedsRelease = Boolean(input.block);
    fighter.fireCooldown = Math.max(fighter.fireCooldown, 12);
    state.events.push({ type: 'weaponSwap', id: fighter.id, weaponId: fighter.weaponId });
  }
  if ((mode.allMasters || (mode.juggernaut && fighter.isJedi)) && pressed(input, fighter.prevInput, 'force') && !fighter.forceCooldown
    && !fighter.flinchFrames && !fighter.swingFrames && !fighter.dashFrames && !input.block) {
    const power = masterClass(fighter.masterClassId).force;
    fighter.forceCooldown = power.cooldown;
    fighter.forceFrames = power.windup;
    fighter.forceAimX = fighter.aimX;
    fighter.forceAimY = fighter.aimY;
    state.events.push({ type: 'forceWindup', id: fighter.id, power: power.id, text: power.name, x: fighter.x, y: fighter.y });
  }
  const weapon = fighter.weaponId ? WEAPONS[fighter.weaponId] : null;
  updateBlock(state, fighter, input, weapon);
  if (mode.quickdraw) {
    if (fighter.rollCooldown > 0) fighter.rollCooldown--;
    if (fighter.rollFrames > 0) fighter.rollFrames--;
    const rollStart = pressed(input, fighter.prevInput, 'dash') && fighter.onGround
      && !fighter.rollFrames && !fighter.rollCooldown && !fighter.flinchFrames && !fighter.reloadFrames;
    if (rollStart) {
      fighter.rollFrames = QUICKDRAW.rollFrames;
      fighter.dashFrames = 0;
      fighter.rollCooldown = QUICKDRAW.rollCooldown;
      fighter.dashDir = (input.right ? 1 : input.left ? -1 : fighter.facing);
      fighter.hatFrames = 0;
      state.events.push({type:'combatRoll',id:fighter.id,x:fighter.x,y:fighter.y,dir:fighter.dashDir});
    }
    fighter.crouching = Boolean(input.crouch && fighter.onGround && !input.jump && !fighter.flinchFrames && !fighter.rollFrames);
    if (fighter.crouching) fighter.vx = clamp(fighter.vx, -QUICKDRAW.crouchSpeed, QUICKDRAW.crouchSpeed);
    if (!fighter.rollFrames) stepQuickdraw(state, fighter, input);
    applyMovementInput(state, fighter, input, getLevel(state));
    stepFighterPhysics(state, fighter, input);
    if (!fighter.onGround) fighter.crouching = false;
    if (fighter.wallDir) fighter.rollFrames = 0;
    return;
  }

  if (fighter.flinchFrames === 0) {
    applyMovementInput(state, fighter, input, getLevel(state));
    // Throw takes priority over firing: hurl the held gun on a fresh press.
    // (Gun game disables it — your ladder weapon is your identity.) A saber
    // in a saberThrow mode goes out as a boomerang instead.
    if (fighter.forceFrames > 0 || fighter.forceRelease) {
      // A visible commitment: attacks and guarding wait until the cast ends.
    } else if (weapon?.melee && mode.saberThrow && fighter.throwsLeft > 0 && !fighter.saberOut && !fighter.blocking && pressed(input, fighter.prevInput, 'throw')) {
      throwSaber(state, fighter);
    } else if (fighter.blocking) {
      // Guard up: no attacking while blocking.
    } else if (fighter.weaponId && mode.throwEnabled && pressed(input, fighter.prevInput, 'throw')) {
      throwWeapon(state, fighter);
    } else if (weapon && weapon.charge) {
      stepChargeWeapon(state, fighter, input, weapon); // hold to charge, release to fire
    } else if (input.shoot) {
      if (weapon?.melee) trySaberSwing(state, fighter, input, weapon);
      else if (fighter.weaponId) tryFire(state, fighter, input);
      else tryPunch(state, fighter, input);
    }
  }

  stepFighterPhysics(state, fighter, input);
  // Cosmetic pose only: all normal controls work and immediately cancel it.
  const canEmote = !fighter.isNpc && fighter.onGround && Math.abs(fighter.vx) < 0.5
    && !fighter.flinchFrames && !fighter.swingFrames && !fighter.dashFrames
    && !fighter.blocking && !fighter.saberOut && !fighter.chargeFrames
    && !fighter.forceFrames && !fighter.forceRelease
    && !['left', 'right', 'down', 'jump', 'shoot', 'dash', 'throw', 'block', 'force'].some(key => input[key]);
  if (!canEmote || !input.emote) fighter.emoteFrames = 0;
  else if (!fighter.emoteFrames) fighter.emoteFrames = EMOTE_FRAMES;
}

function stepQuickdraw(state, fighter, input) {
  if (fighter.hatCooldown > 0) fighter.hatCooldown--;
  if (fighter.hatFrames > 0) fighter.hatFrames--;
  if (fighter.reloadFrames > 0) {
    if (--fighter.reloadFrames === 0) {
      fighter.ammo = QUICKDRAW.ammo;
      state.events.push({type:'reloadDone',id:fighter.id,x:fighter.x,y:fighter.y});
    }
    return;
  }
  if (pressed(input, fighter.prevInput, 'force') && fighter.ammo < QUICKDRAW.ammo) {
    fighter.reloadFrames = QUICKDRAW.reloadFrames;
    fighter.hatFrames = 0;
    state.events.push({type:'reload',id:fighter.id,x:fighter.x,y:fighter.y});
    return;
  }
  if (pressed(input, fighter.prevInput, 'block') && !fighter.hatCooldown) {
    fighter.hatFrames = QUICKDRAW.hatFrames;
    fighter.hatOff = false; // A spare hat keeps the cosmetic near miss from disabling defense.
    fighter.hatCooldown = QUICKDRAW.hatCooldown;
    state.events.push({type:'hatFlick',id:fighter.id,x:fighter.x,y:fighter.y});
  }
  if (input.shoot && !fighter.hatFrames) {
    if (fighter.ammo > 0) tryFire(state, fighter, input);
    else if (pressed(input, fighter.prevInput, 'shoot')) state.events.push({type:'dryFire',id:fighter.id});
  }
}

function stepForcePowers(state) {
  // Resolve after every fighter steps, so targets have their current guard
  // state and impulses do not depend on the room's player iteration order.
  if (!getMode(state.modeId).allMasters && !getMode(state.modeId).juggernaut) return;
  const level = getLevel(state);
  for (const caster of Object.values(state.fighters)) {
    if (!caster.alive || !caster.forceRelease) continue;
    caster.forceRelease = false;
    const power = masterClass(caster.masterClassId).force;
    const ax = caster.forceAimX, ay = caster.forceAimY;
    state.events.push({ type: 'forceCast', id: caster.id, power: power.id, radius: power.range ?? 80, x: caster.x, y: caster.y, aimX: ax, aimY: ay });
    if (power.id === 'leap') {
      caster.vx = ax * power.horizontal;
      caster.vy = -power.vertical;
      caster.onGround = false;caster.dashFrames = 0;caster.flip = null;
      continue;
    }
    for (const target of Object.values(state.fighters)) {
      if (target.id === caster.id || !target.alive || sameTeam(state, caster, target)) continue;
      const dx = target.x - caster.x, dy = target.y - caster.y;
      const distance = Math.hypot(dx, dy);
      if (!distance || distance > power.range || (dx * ax + dy * ay) / distance < FORCE_CONE_DOT) continue;
      // Sample the center-to-center ray; pass-through platforms do not block.
      const samples = Math.ceil(distance / 8);
      let blocked = false;
      for (let i = 1; i < samples; i++) {
        const x = caster.x + dx * i / samples, y = caster.y + dy * i / samples;
        if (level.solids.some(s => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h)) { blocked = true;break; }
      }
      if (blocked) continue;
      const resisted = blocksFrom(target, caster.x);
      const factor = resisted ? FORCE_GUARD_FACTOR : 1;
      const direction = power.id === 'pull' ? -1 : 1;
      target.vx = dx / distance * power.power * direction * factor;
      target.vy = Math.min(-FORCE_LIFT, dy / distance * power.power * direction) * factor;
      target.onGround = false;target.dashFrames = 0;
      state.events.push({ type: 'forceImpact', id: target.id, text: resisted ? 'RESISTED' : power.id === 'pull' ? 'PULLED' : 'PUSHED', x: target.x, y: target.y });
    }
  }
}

// Saber block: held with a saber out, for at most BLOCK_MAX_FRAMES. A block
// that runs out "breaks": it recharges, and won't restart until the input is
// released. Letting go early costs a short gap, so taps can't chain forever.
function updateBlock(state, fighter, input, weapon) {
  if (fighter.blockCooldown > 0) fighter.blockCooldown -= 1;
  if (!input.block) fighter.blockNeedsRelease = false;
  const canBlock = Boolean(weapon?.melee) && fighter.flinchFrames === 0
    && !fighter.forceFrames && !fighter.forceRelease
    && fighter.swingFrames === 0 && fighter.blockCooldown === 0 && !fighter.blockNeedsRelease;
  if (input.block && canBlock) {
    fighter.blocking = true;
    fighter.blockFrames += 1;
    if (fighter.blockFrames > BLOCK_MAX_FRAMES) {
      fighter.blocking = false;
      fighter.blockFrames = 0;
      fighter.blockCooldown = BLOCK_BREAK_COOLDOWN;
      fighter.blockNeedsRelease = true;
      state.events.push({ type: 'guardBreak', id: fighter.id, x: fighter.x, y: fighter.y });
    }
    return;
  }
  if (fighter.blocking) fighter.blockCooldown = Math.max(fighter.blockCooldown, BLOCK_RELEASE_COOLDOWN);
  fighter.blocking = false;
  fighter.blockFrames = 0;
}

// True when a blocking fighter faces the point an attack comes from.
function blocksFrom(fighter, fromX) {
  if (!fighter.blocking) return false;
  const side = Math.sign(fromX - fighter.x) || fighter.facing;
  return side === fighter.facing;
}

function updateAim(fighter, input) {
  const len = Math.hypot(input.aimX, input.aimY);
  if (len > 0.01) {
    fighter.aimX = input.aimX / len;
    fighter.aimY = input.aimY / len;
    if (Math.abs(fighter.aimX) > 0.15) fighter.facing = Math.sign(fighter.aimX);
  } else {
    // No aim input → aim where you face.
    fighter.aimX = fighter.facing;
    fighter.aimY = 0;
  }
}

function applyMovementInput(state, fighter, input, level) {
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const moveSpeed = fighter.moveSpeed ?? MOVE_SPEED;
  if (fighter.rollFrames > 0) {
    fighter.vx = fighter.dashDir * QUICKDRAW.rollSpeed;
    return; // Rolling commits movement and keeps shooting/jumping unavailable.
  }

  // Dash: a committed burst in the held direction (or facing). One per
  // cooldown; airborne dashes are limited and refresh on landing.
  if (pressed(input, fighter.prevInput, 'dash') && !fighter.blocking
    && !(getMode(state.modeId).quickdraw && fighter.onGround)
    && fighter.dashCooldown === 0 && fighter.dashFrames === 0
    && (fighter.onGround || fighter.airDashesRemaining > 0)) {
    if (!fighter.onGround) fighter.airDashesRemaining -= 1;
    fighter.dashDir = dir || fighter.facing;
    fighter.dashFrames = DASH_FRAMES;
    fighter.dashCooldown = DASH_COOLDOWN;
    fighter.facing = fighter.dashDir;
    state.events.push({ type: 'dash', id: fighter.id, x: fighter.x, y: fighter.y, dir: fighter.dashDir });
  }

  if (fighter.dashFrames > 0) {
    fighter.vx = fighter.dashDir * DASH_SPEED; // steering is locked mid-dash
  } else if (fighter.onGround) {
    const icy = isOnIce(fighter, level);
    if (dir !== 0) {
      const top = fighter.crouching ? QUICKDRAW.crouchSpeed : fighter.blocking ? moveSpeed * BLOCK_MOVE_FACTOR : moveSpeed;
      fighter.vx += dir * GROUND_ACCEL * (icy ? ICE_ACCEL_FACTOR : 1);
      fighter.vx = clamp(fighter.vx, -top, top);
    } else {
      fighter.vx *= icy ? ICE_FRICTION : GROUND_FRICTION;
      if (Math.abs(fighter.vx) < 0.05) fighter.vx = 0;
    }
  } else if (dir !== 0) {
    fighter.vx += dir * AIR_ACCEL;
    fighter.vx = clamp(fighter.vx, -moveSpeed, moveSpeed);
  } else {
    fighter.vx *= AIR_DRAG;
  }

  if (pressed(input, fighter.prevInput, 'jump')) {
    if (fighter.onGround) {
      fighter.vy = JUMP_VELOCITY;
      fighter.onGround = false;
      fighter.dashFrames = 0; // jump cancels a dash
      state.events.push({ type: 'jump', id: fighter.id, x: fighter.x, y: fighter.y, air: false });
    } else if (fighter.wallDir !== 0) {
      // Wall jump: free (doesn't spend an air jump), kicks away from the wall.
      fighter.flip = null;
      fighter.vy = WALL_JUMP_VY;
      fighter.vx = -fighter.wallDir * WALL_JUMP_KICK;
      fighter.facing = -fighter.wallDir;
      fighter.dashFrames = 0;
      state.events.push({ type: 'wallJump', id: fighter.id, x: fighter.x, y: fighter.y, dir: -fighter.wallDir });
    } else if (fighter.jumpsRemaining > 0) {
      fighter.vy = JUMP_VELOCITY;
      fighter.jumpsRemaining -= 1;
      if (getMode(state.modeId).saberThrow) {
        // Anchor the burst at takeoff and lock spin direction even if aim changes.
        fighter.flip = { age: 0, dir: dir || Math.sign(fighter.vx) || fighter.facing,
          x: fighter.x, y: fighter.y + FIGHTER_HURTBOX.h / 2 };
      }
      fighter.dashFrames = 0;
      state.events.push({ type: 'jump', id: fighter.id, x: fighter.x, y: fighter.y, air: true });
    }
  }

  // Drop through pass-through platforms by pressing down while standing on one.
  if (fighter.onGround && input.down && isOnPassThroughPlatform(fighter, level)) {
    fighter.dropThroughTimer = DROP_THROUGH_FRAMES;
    fighter.onGround = false;
  }
}

function stepFighterPhysics(state, fighter, input) {
  const level = getLevel(state);
  const wasGrounded = fighter.onGround;
  if (fighter.dashFrames > 0) {
    // Dashing: gravity is suspended, the burst is purely horizontal.
    fighter.dashFrames -= 1;
    fighter.vy = 0;
  } else if (!fighter.onGround) {
    fighter.vy = Math.min(fighter.vy + GRAVITY, TERMINAL_VY);
    // Wall slide: holding into a wall brakes the fall.
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (fighter.wallDir !== 0 && dir === fighter.wallDir && fighter.vy > WALL_SLIDE_SPEED) {
      fighter.vy = WALL_SLIDE_SPEED;
    }
  }
  fighter.x += fighter.vx;
  fighter.y += fighter.vy;
  const landingSpeed = fighter.vy;
  resolveStageCollision(fighter, level);
  if (state.phase === 'playing' && !wasGrounded && fighter.onGround && landingSpeed > 2.5 && !fighter.bounced) {
    state.events.push({ type: 'land', id: fighter.id, x: fighter.x, y: fighter.y,
      impact: Math.min(1, landingSpeed / TERMINAL_VY) });
  }
  if (fighter.bounced) {
    fighter.bounced = false;
    state.events.push({ type: 'bounce', id: fighter.id, x: fighter.x, y: fighter.y });
  }
  if (fighter.onGround && !isSupported(fighter, level)) fighter.onGround = false;
}

// --- Punch & guns -----------------------------------------------------------------

function tryPunch(state, fighter, input) {
  if (fighter.fireCooldown > 0) return;
  if (!pressed(input, fighter.prevInput, 'shoot')) return; // punches don't auto-repeat
  fighter.fireCooldown = PUNCH_COOLDOWN;

  const fx = fighter.x + fighter.aimX * PUNCH_RANGE;
  const fy = fighter.y + fighter.aimY * PUNCH_RANGE;
  state.events.push({ type: 'punch', id: fighter.id, x: fx, y: fy });

  for (const victim of Object.values(state.fighters)) {
    if (victim.id === fighter.id || !victim.alive) continue;
    // Check along the whole arm (half reach and full reach), not just at the
    // fist — otherwise a point-blank punch whiffs past an overlapping target.
    const hit = [0.5, 1].some((reach) => circleOverlapsFighter(
      fighter.x + fighter.aimX * PUNCH_RANGE * reach,
      fighter.y + fighter.aimY * PUNCH_RANGE * reach,
      PUNCH_RADIUS, victim));
    if (!hit) continue;
    damageFighter(state, victim, PUNCH_DAMAGE, fighter.id, {
      vx: fighter.aimX * PUNCH_KNOCKBACK,
      vy: fighter.aimY * PUNCH_KNOCKBACK - 2, // slight pop-up so punches feel meaty
    });
  }
}

// Start a melee swing. Only the WIND-UP happens here — damage and clashes
// resolve in stepSaberHits AFTER every fighter has stepped, so two fighters
// swinging on the same tick parry each other symmetrically (no player-order
// bias). While swingFrames > 0 the blade is "hot": it clash-parries any
// incoming swing, so a whiffed swing still defends for a beat.
function trySaberSwing(state, fighter, input, weapon) {
  if (fighter.fireCooldown > 0) return;
  if (!pressed(input, fighter.prevInput, 'shoot')) return; // no auto-repeat
  fighter.fireCooldown = fighter.riposteFrames > 0 ? Math.ceil(weapon.fireCooldown / 2) : weapon.fireCooldown;
  fighter.riposteFrames = 0;
  fighter.swingFrames = weapon.swingFrames;
  state.events.push({
    type: 'saberSwing', id: fighter.id, weaponId: weapon.id, doubleBlade: hasStaff(fighter),
    x: fighter.x + fighter.aimX * weapon.range,
    y: fighter.y + fighter.aimY * weapon.range,
    aimX: fighter.aimX, aimY: fighter.aimY,
  });
}

// Resolve this tick's fresh swings (swingFrames still at its starting value).
// Victim mid-swing → CLASH: no damage, both blades consumed, both fighters
// shoved apart. Victim not swinging → the saber hit lands.
function stepSaberHits(state) {
  const fighters = Object.values(state.fighters);
  const swingers = fighters.filter((f) => {
    const w = f.weaponId ? WEAPONS[f.weaponId] : null;
    return f.alive && w?.melee && f.swingFrames === w.swingFrames;
  });
  for (const attacker of swingers) {
    if (!attacker.alive || attacker.swingFrames === 0) continue; // clashed/died already
    const weapon = WEAPONS[attacker.weaponId];
    for (const victim of fighters) {
      if (victim.id === attacker.id || !victim.alive) continue;
      if (sameTeam(state, attacker, victim)) continue; // blades pass through allies
      // Check along the whole blade, like the punch arc.
      const blade = (hasStaff(attacker) ? [1, -1] : [1]).find(sign => [0.5, 1].some(reach => circleOverlapsFighter(
        attacker.x + attacker.aimX * weapon.range * reach * sign,
        attacker.y + attacker.aimY * weapon.range * reach * sign,
        weapon.radius, victim)));
      if (!blade) continue;
      if (blocksFrom(victim, attacker.x)) {
        blockSwing(state, attacker, victim);
        break; // this swing is spent
      }
      if (victim.swingFrames > 0 && !ENEMIES[attacker.npcType]?.heavy && !ENEMIES[victim.npcType]?.heavy) {
        clashSabers(state, attacker, victim, weapon);
        break; // this swing is spent
      }
      const damage = attacker.isNpc ? ENEMIES[attacker.npcType].damage : weapon.damage;
      damageFighter(state, victim, damage, attacker.id, {
        vx: blade * attacker.aimX * weapon.knockback,
        vy: blade * attacker.aimY * weapon.knockback - 2,
      }, 'saber');
    }
  }
}

// All guards stop the attack. Only a freshly raised guard interrupts movement.
function blockSwing(state, attacker, blocker, x = (attacker.x + blocker.x) / 2, y = blocker.y + GUN_MOUNT_Y) {
  if (chipBossGuard(state,blocker,attacker.id)) { attacker.swingFrames=0;return; }
  const duelist = blocker.masterClassId === 'duelist';
  const parry = blocker.blockFrames <= (duelist ? DUELIST_PARRY_WINDOW : PARRY_WINDOW);
  const riposte = duelist && parry;
  if (riposte) {
    blocker.riposteFrames = RIPOSTE_READY_FRAMES;
    state.events.push({ type: 'classCue', id: blocker.id, text: 'RIPOSTE READY', x: blocker.x, y: blocker.y });
  }
  attacker.swingFrames = 0;
  if (parry) {
    chipBossGuard(state,attacker,blocker.id);
    const stun = blocker.weaponId === 'katana' ? STEEL_PARRY_STAGGER_FRAMES : BLOCK_STAGGER_FRAMES;
    attacker.staggerFrames = Math.max(attacker.staggerFrames,stun);
    attacker.flinchFrames = stun;
    attacker.dashFrames = 0;
    attacker.vx = 0;
  }
  state.events.push({ type: 'saberBlock', id: blocker.id, attackerId: attacker.id, x, y, parry, weaponId: blocker.weaponId });
}

function clashSabers(state, a, b, weapon) {
  const dir = Math.sign(b.x - a.x) || a.facing; // shove them apart
  a.vx = -dir * weapon.clashKnockback;
  b.vx = dir * weapon.clashKnockback;
  a.vy -= 4;
  b.vy -= 4;
  a.onGround = false;
  b.onGround = false;
  // Both swings are consumed; the shared cooldown resets the duel's tempo.
  a.swingFrames = 0;
  b.swingFrames = 0;
  a.fireCooldown = weapon.fireCooldown;
  b.fireCooldown = weapon.fireCooldown;
  state.events.push({
    type: 'saberClash',
    weaponId: weapon.id,
    fighterIds: [a.id, b.id],
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2 + GUN_MOUNT_Y,
  });
}

function tryFire(state, fighter, input) {
  const weapon = WEAPONS[fighter.weaponId];
  if (fighter.fireCooldown > 0) return;
  if (!weapon.auto && !pressed(input, fighter.prevInput, 'shoot')) return;
  if (weapon.id === 'revolver') {
    if (fighter.ammo <= 0 || fighter.reloadFrames) return;
    fighter.ammo--;
  }
  if (weapon.id === 'blaster') {
    if (fighter.blasterAmmo <= 0 || fighter.reloadFrames > 0) return;
    fighter.blasterAmmo--;
  }
  fighter.fireCooldown = weapon.fireCooldown;

  const baseAngle = Math.atan2(fighter.aimY, fighter.aimX);
  const muzzleX = fighter.x + fighter.aimX * weapon.barrel;
  const muzzleY = fighter.y + GUN_MOUNT_Y + (fighter.crouching ? 28 : 0) + fighter.aimY * weapon.barrel;

  for (let i = 0; i < weapon.projectileCount; i++) {
    const angle = baseAngle + (nextRandom(state) - 0.5) * 2 * weapon.spread;
    state.projectiles.push({
      id: state.nextEntityId++,
      ownerId: fighter.id,
      weaponId: weapon.id,
      x: muzzleX,
      y: muzzleY,
      vx: Math.cos(angle) * weapon.projectileSpeed,
      vy: Math.sin(angle) * weapon.projectileSpeed,
      life: weapon.projectileLife,
    });
  }

  // Recoil pushes the shooter opposite the aim.
  fighter.vx -= fighter.aimX * weapon.recoil;
  fighter.vy -= fighter.aimY * weapon.recoil;

  state.events.push({ type: 'shot', id: fighter.id, weaponId: weapon.id, x: muzzleX, y: muzzleY });
}

// Charge weapons (sniper): accumulate charge while shoot is held, fire on
// release. Damage, knockback and projectile speed scale with the charge held.
function stepChargeWeapon(state, fighter, input, weapon) {
  if (fighter.fireCooldown > 0) return; // still recovering from the last shot
  if (input.shoot) {
    fighter.chargeFrames = Math.min(fighter.chargeFrames + 1, weapon.chargeFrames);
  } else if (fighter.chargeFrames > 0) {
    fireChargedShot(state, fighter, weapon);
    fighter.chargeFrames = 0;
  }
}

function fireChargedShot(state, fighter, weapon) {
  const ratio = clamp(fighter.chargeFrames / weapon.chargeFrames, 0, 1);
  const power = 0.5 + 0.5 * ratio; // a tap still does half; full charge is lethal
  fighter.fireCooldown = weapon.fireCooldown;

  const angle = Math.atan2(fighter.aimY, fighter.aimX);
  const speed = weapon.projectileSpeed * (0.7 + 0.3 * ratio);
  const muzzleX = fighter.x + fighter.aimX * weapon.barrel;
  const muzzleY = fighter.y + GUN_MOUNT_Y + fighter.aimY * weapon.barrel;
  state.projectiles.push({
    id: state.nextEntityId++,
    ownerId: fighter.id,
    weaponId: weapon.id,
    x: muzzleX,
    y: muzzleY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    life: weapon.projectileLife,
    power, // scales damage + knockback on hit
  });

  fighter.vx -= fighter.aimX * weapon.recoil * power;
  fighter.vy -= fighter.aimY * weapon.recoil * power;
  state.events.push({
    type: 'shot', id: fighter.id, weaponId: weapon.id,
    x: muzzleX, y: muzzleY, charged: ratio >= 0.99,
  });
}

// Hurl the held gun as an arcing, spinning projectile. Empties the hands
// (back to fists) regardless of whether it connects.
function throwWeapon(state, fighter) {
  const weaponId = fighter.weaponId;
  fighter.weaponId = null;
  fighter.fireCooldown = 0;
  fighter.chargeFrames = 0;

  const spin = (fighter.aimX >= 0 ? 1 : -1) * 0.5;
  state.projectiles.push({
    id: state.nextEntityId++,
    ownerId: fighter.id,
    weaponId,
    kind: 'thrown',
    x: fighter.x + fighter.aimX * 22,
    y: fighter.y + GUN_MOUNT_Y + fighter.aimY * 22,
    vx: fighter.aimX * THROW_SPEED,
    vy: fighter.aimY * THROW_SPEED - 2, // slight loft
    life: THROW_LIFE,
    spin: 0,
    spinRate: spin,
  });
  state.events.push({ type: 'throw', id: fighter.id, weaponId, x: fighter.x, y: fighter.y + GUN_MOUNT_Y });
}

// Send the held saber out as a boomerang. Hands are empty until it comes back.
function throwSaber(state, fighter) {
  const split = fighter.masterClassId === 'twinblade';
  if (!split) fighter.weaponId = null;
  fighter.throwsLeft--;
  fighter.splitSaberOut = split;
  fighter.saberOut = true;
  fighter.fireCooldown = 0;
  fighter.swingFrames = 0;
  state.projectiles.push({
    id: state.nextEntityId++,
    ownerId: fighter.id,
    weaponId: 'saber',
    kind: 'saber', doubleBlade: hasStaff(fighter),
    x: fighter.x + fighter.aimX * SABER_THROW_OFFSET,
    y: fighter.y + GUN_MOUNT_Y + fighter.aimY * SABER_THROW_OFFSET,
    vx: fighter.aimX * SABER_THROW_SPEED,
    vy: fighter.aimY * SABER_THROW_SPEED,
    age: 0,
    returning: false,
    hitIds: [],
    spin: 0,
  });
  state.events.push({ type: 'saberThrow', id: fighter.id, x: fighter.x, y: fighter.y + GUN_MOUNT_Y });
}

// A thrown saber: flies straight out, turns around (early if it hits the
// stage), then homes back to its owner through walls. Damages enemies it touches
// once each; a blocking enemy facing it, or one mid-swing, knocks it back.
// Returns true to keep it flying.
function prepareThrownSaber(state, p) {
  const owner = state.fighters[p.ownerId];
  if (!owner || !owner.alive) return false; // the saber dies with its owner
  p.age += 1;
  p.spin += 0.55;

  if (!p.returning && p.age >= SABER_THROW_OUT_FRAMES) p.returning = true;
  if (p.returning) {
    const dx = owner.x - p.x;
    const dy = owner.y + GUN_MOUNT_Y - p.y;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < SABER_CATCH_RADIUS || p.age > SABER_THROW_MAX_FRAMES) {
      catchSaber(state, owner);
      return false;
    }
    p.vx = (dx / dist) * SABER_RETURN_SPEED;
    p.vy = (dy / dist) * SABER_RETURN_SPEED;
  }

  return true;
}

// Advance all throws together. Check contacts before fighter hits so array
// order cannot let one throw pass through the other in a head-on clash.
function stepThrownSabers(state, sabers) {
  const active = sabers.filter(p => prepareThrownSaber(state, p));
  if (!active.length) return active;
  const level = getLevel(state);
  const steps = Math.ceil(Math.max(SABER_THROW_SPEED, SABER_RETURN_SPEED) / 6);
  const stopped = new Set();
  for (let step = 0; step < steps; step++) {
    for (const p of active) {
      if (stopped.has(p)) continue;
      p.x += p.vx / steps;
      p.y += p.vy / steps;
      if (!p.returning && hitsStage(p, level)) {
        p.returning = true;
        stopped.add(p);
      }
    }
    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      for (let j = i + 1; j < active.length; j++) {
        const b = active[j];
        if (a.ownerId === b.ownerId || a.clashedWith?.includes(b.id)) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) > 2 * SABER_THROW_RADIUS) continue;
        // Remember this pair until caught, including when both were returning.
        (a.clashedWith ??= []).push(b.id);
        (b.clashedWith ??= []).push(a.id);
        for (const blade of [a, b]) {
          blade.returning = true;
          stopped.add(blade);
        }
        state.events.push({ type: 'saberClash', weaponId: 'saber',
          fighterIds: [a.ownerId, b.ownerId], x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    }
    for (const p of active) {
      if (stopped.has(p)) continue;
      const returning = p.returning;
      hitWithThrownSaber(state, p);
      if (!returning && p.returning) stopped.add(p);
    }
  }
  return active;
}

function hitWithThrownSaber(state, p) {
  const owner = state.fighters[p.ownerId];
  for (const victim of Object.values(state.fighters)) {
    if (!victim.alive || victim.id === p.ownerId || p.hitIds.includes(victim.id)) continue;
    if (sameTeam(state, owner, victim)) continue;
    if (!circleOverlapsFighter(p.x, p.y, SABER_THROW_RADIUS, victim)) continue;
    p.hitIds.push(victim.id);
    if (victim.masterClassId === 'sentinel' && victim.blocking) {
      p.returning = true;
      state.events.push({ type: 'saberBlock', id: victim.id, attackerId: p.ownerId, x: p.x, y: p.y });
      return;
    }
    if (blocksFrom(victim, p.x) || victim.swingFrames > 0) {
      // Knocked back: it heads home now.
      p.returning = true;
      if (victim.blocking) blockSwing(state, owner, victim, p.x, p.y);
      else state.events.push({ type: 'saberBlock', id: victim.id, attackerId: p.ownerId, x: p.x, y: p.y });
      return;
    }
    const norm = Math.hypot(p.vx, p.vy) || 1;
    damageFighter(state, victim, MAX_HP / 2, p.ownerId, {
      vx: (p.vx / norm) * WEAPONS.saber.knockback,
      vy: (p.vy / norm) * WEAPONS.saber.knockback - 2,
    }, 'saberThrow');
  }
}

function catchSaber(state, owner) {
  owner.saberOut = false;
  owner.splitSaberOut = false;
  if (!owner.alive) return;
  owner.weaponId = 'saber';
  owner.fireCooldown = 0;
  state.events.push({ type: 'saberCatch', id: owner.id, x: owner.x, y: owner.y + GUN_MOUNT_Y });
}

// --- Projectiles ---------------------------------------------------------------

function stepProjectiles(state) {
  const sabers = state.projectiles.filter(p => p.kind === 'saber');
  const survivors = sabers.length ? stepThrownSabers(state, sabers) : [];
  const blast = blastBounds(getLevel(state));
  for (const p of state.projectiles) {
    if (p.kind === 'thrown') {
      if (stepThrownWeapon(state, p, blast)) survivors.push(p);
      continue;
    }
    if (p.kind === 'saber') continue;
    const weapon = WEAPONS[p.weaponId];
    p.vy += GRAVITY * weapon.gravityFactor;
    p.life -= 1;

    // Sub-step the movement so fast bullets can't tunnel through thin
    // platforms (or fighters) between frames.
    const speed = Math.hypot(p.vx, p.vy);
    const substeps = Math.max(1, Math.ceil(speed / 6));
    let consumed = false;

    for (let i = 0; i < substeps && !consumed; i++) {
      p.x += p.vx / substeps;
      p.y += p.vy / substeps;
      const reactor=state.survival?.objective;
      if(reactor?.type==='reactor'&&state.fighters[p.ownerId]?.isNpc&&Math.abs(p.x-reactor.x)<30&&Math.abs(p.y-reactor.y)<30){
        reactor.hp=Math.max(0,reactor.hp-weapon.damage);consumed=true;break;
      }

      if (hitsStage(p, getLevel(state))) {
        if (weapon.explosive) explode(state, p, weapon);
        consumed = true;
        break;
      }

      for (const victim of Object.values(state.fighters)) {
        if (!victim.alive || victim.id === p.ownerId) continue;
        const poseOffset = victim.crouching ? 34 : victim.rollFrames > 0 ? 32 : 0;
        const blaster=p.weaponId==='blaster'||p.weaponId==='survivalBlaster';
        if (blaster && sameTeam(state, state.fighters[p.ownerId], victim)) continue;
        if (blaster && (getMode(state.modeId).blaster||getMode(state.modeId).survival)
          && (victim.weaponId === 'saber'||victim.weaponId==='katana') && (blocksFrom(victim, p.x) || (victim.masterClassId === 'sentinel' && victim.blocking))
          && Math.hypot(p.x - victim.x, p.y - victim.y - GUN_MOUNT_Y) < 38) {
          const duelist = victim.masterClassId === 'duelist';
          const parry = (victim.masterClassId === 'sentinel' || victim.blockFrames <= (duelist ? DUELIST_PARRY_WINDOW : PARRY_WINDOW)) && (p.deflections ?? 0) < 6;
          state.events.push({ type: 'saberBlock', id: victim.id, parry, x: p.x, y: p.y });
          if (parry) {
            if (duelist) {
              victim.riposteFrames = RIPOSTE_READY_FRAMES;
              state.events.push({ type: 'classCue', id: victim.id, text: 'RIPOSTE READY', x: victim.x, y: victim.y });
            }
            p.originalOwnerId ??= p.ownerId;
            p.ownerId = victim.id;p.deflections = (p.deflections ?? 0) + 1;
            p.vx = victim.aimX * weapon.projectileSpeed;p.vy = victim.aimY * weapon.projectileSpeed;
            p.x = victim.x + victim.aimX * 40;
            p.y = victim.y + GUN_MOUNT_Y + victim.aimY * 40;
          } else {
            victim.blockFrames += 15;
            consumed = true;
          }
          break;
        }
        if (p.weaponId === 'revolver' && victim.hatFrames > 0 && (p.deflections ?? 0) < QUICKDRAW.maxDeflections
          && Math.hypot(p.x - victim.x, p.y - victim.y - poseOffset - (victim.crouching ? GUN_MOUNT_Y : 0)) < QUICKDRAW.hatRadius
          && (Math.sign(p.x - victim.x) || victim.facing) === victim.facing) {
          victim.hatFrames = 0;
          p.ownerId = victim.id;p.deflections = (p.deflections ?? 0) + 1;
          p.vx = victim.aimX * weapon.projectileSpeed;p.vy = victim.aimY * weapon.projectileSpeed;
          p.x = victim.x + victim.aimX * QUICKDRAW.hatRadius;
          p.y = victim.y + poseOffset + (victim.crouching ? GUN_MOUNT_Y : 0) + victim.aimY * QUICKDRAW.hatRadius;
          state.events.push({type:'bulletDeflect',id:victim.id,x:p.x,y:p.y});
          break;
        }
        // The hat sits above the hurtbox: clipping its brim is cosmetic only.
        if (p.weaponId === 'revolver' && !victim.hatOff && !p.hatMisses?.includes(victim.id)
          && Math.abs(p.x - victim.x) < 20
          && p.y < victim.y + poseOffset - FIGHTER_HURTBOX.h / 2
          && p.y > victim.y + poseOffset - 49) {
          victim.hatOff = true;
          (p.hatMisses ??= []).push(victim.id);
          state.events.push({ type: 'hatNearMiss', id: victim.id, x: victim.x,
            y: victim.y + poseOffset - 35, dir: Math.sign(p.vx) || 1, color: victim.color });
        }
        if (!pointInFighter(p.x, p.y, victim)) continue;
        if (weapon.explosive) {
          explode(state, p, weapon);
        } else {
          const norm = speed || 1;
          const scale = p.power ?? 1; // charge weapons scale damage + knockback
          damageFighter(state, victim, Math.round(weapon.damage * scale), p.ownerId, {
            vx: (p.vx / norm) * weapon.knockback * scale,
            vy: (p.vy / norm) * weapon.knockback * scale,
          }, p.weaponId === 'revolver' ? (p.deflections ? 'ricochet' : 'revolver')
            : blaster ? (p.deflections ? 'blasterReflect' : 'blaster') : 'combat');
          if (p.weaponId === 'blaster' && !victim.alive && p.deflections && victim.id === p.originalOwnerId) {
            state.events.push({ type: 'returnToSender', id: p.ownerId, x: victim.x, y: victim.y });
          }
        }
        consumed = true;
        break;
      }
    }

    if (!consumed && p.life > 0 && !outOfWorld(p, blast)) survivors.push(p);
  }
  state.projectiles = survivors;
}

// Radial damage with linear falloff; hurts everyone in range, shooter included
// (bazooka self-damage is a core Stick Fight hazard).
function explode(state, p, weapon) {
  state.events.push({ type: 'explosion', x: p.x, y: p.y, radius: weapon.explosionRadius });
  for (const victim of Object.values(state.fighters)) {
    if (!victim.alive) continue;
    const dx = victim.x - p.x;
    const dy = victim.y - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist > weapon.explosionRadius) continue;
    const falloff = 1 - dist / weapon.explosionRadius;
    const kb = weapon.explosionKnockback * (0.4 + 0.6 * falloff);
    const nx = dist > 0.01 ? dx / dist : 0;
    const ny = dist > 0.01 ? dy / dist : -1;
    damageFighter(state, victim, Math.round(weapon.explosionDamage * falloff + 5), p.ownerId, {
      vx: nx * kb,
      vy: ny * kb - 3, // explosions loft you
    });
  }
}

// A thrown gun: full gravity arc + spin. A fighter hit deals damage + knockback
// and destroys the gun; hitting the stage or running out of flight time drops it
// back onto the map as a recoverable weapon. Returns true to keep it flying.
function stepThrownWeapon(state, p, blast) {
  p.vy = Math.min(p.vy + GRAVITY, TERMINAL_VY);
  p.spin += p.spinRate;
  p.life -= 1;

  const speed = Math.hypot(p.vx, p.vy);
  const substeps = Math.max(1, Math.ceil(speed / 6));
  const level = getLevel(state);

  for (let i = 0; i < substeps; i++) {
    p.x += p.vx / substeps;
    p.y += p.vy / substeps;

    for (const victim of Object.values(state.fighters)) {
      if (!victim.alive || victim.id === p.ownerId) continue;
      if (!pointInFighter(p.x, p.y, victim)) continue;
      const norm = speed || 1;
      damageFighter(state, victim, THROW_DAMAGE, p.ownerId, {
        vx: (p.vx / norm) * THROW_KNOCKBACK,
        vy: (p.vy / norm) * THROW_KNOCKBACK - 1,
      });
      return false; // gun consumed on a hit
    }

    if (hitsStage(p, level)) {
      dropThrownWeapon(state, p);
      return false;
    }
  }

  if (outOfWorld(p, blast)) return false;
  if (p.life <= 0) { dropThrownWeapon(state, p); return false; }
  return true;
}

// Return a thrown gun to the map as a drop; stepDrops settles it next tick.
function dropThrownWeapon(state, p) {
  state.drops.push({
    id: state.nextEntityId++,
    weaponId: p.weaponId,
    x: p.x,
    y: p.y,
    landed: false,
  });
  state.events.push({ type: 'weaponLand', weaponId: p.weaponId, x: p.x, y: p.y });
}

function damageFighter(state, victim, damage, attackerId, impulse, cause = 'combat') {
  if (victim.invulnFrames > 0) return; // spawn protection
  if (attackerId && sameTeam(state, state.fighters[attackerId], victim)) return; // no friendly fire
  if (chipBossGuard(state,victim,attackerId))return;
  const attacker = attackerId ? state.fighters[attackerId] : null;
  if (attacker && attacker.id !== victim.id && cause !== 'blaster' && cause !== 'blasterReflect' && blocksFrom(victim, attacker.x)) {
    blockSwing(state, attacker, victim, victim.x + victim.facing * 20);
    return;
  }
  victim.hp -= damage;
  if (getMode(state.modeId).survival) advanceBossPhase(state,victim);
  if (getMode(state.modeId).survival && !victim.isNpc) victim.invulnFrames = SURVIVAL.hitInvuln;
  victim.vx += impulse.vx;
  victim.vy += impulse.vy;
  victim.onGround = false;
  victim.flinchFrames = HIT_FLINCH_FRAMES;
  if(victim.isNpc&&ENEMIES[victim.npcType]?.heavy&&victim.attackWindup>0)victim.flinchFrames=0;
  if (getMode(state.modeId).juggernaut && victim.isJedi && (cause === 'blaster' || cause === 'blasterReflect')) {
    victim.invulnFrames = JUGGERNAUT.boltInvulnFrames;
    victim.flinchFrames = Math.min(victim.flinchFrames, 3);
  }
  victim.dashFrames = 0;   // getting hit interrupts a dash
  victim.chargeFrames = 0; // ...and interrupts a charging shot
  state.events.push({
    type: 'hit', victimId: victim.id, attackerId, damage, cause,
    x: victim.x, y: victim.y,
  });
  if (victim.hp <= 0) killFighter(state, victim, attackerId, cause);
  // Hot potato: landing a hit as the carrier hands the bomb over (punch pass).
  // After the kill check — a corpse can't take the bomb.
  if (state.bomb && state.bomb.carrierId === attackerId
    && victim.alive && victim.bombImmunity <= 0) {
    passBomb(state, getMode(state.modeId), state.fighters[attackerId], victim);
  }
}

function killFighter(state, victim, attackerId = null, cause = 'combat') {
  const mode = getMode(state.modeId);
  victim.hp = 0;
  victim.alive = false;
  victim.emoteFrames = 0;
  victim.weaponId = null;
  victim.chargeFrames = 0;
  victim.deaths += 1;
  if (mode.respawn) victim.respawnTimer = RESPAWN_DELAY_FRAMES;
  // Carry the death impulse + color on the event so the client can ragdoll the corpse.
  state.events.push({
    type: 'death', id: victim.id, attackerId, color: victim.color, cause,
    x: victim.x, y: victim.y, vx: victim.vx, vy: victim.vy,
  });

  // Credit the kill (self-kills — bazooka misfires, hazards — earn nothing).
  const attacker = attackerId && attackerId !== victim.id ? state.fighters[attackerId] : null;
  if (attacker) {
    attacker.kills += 1;
    // Eliminations and disconnects don't turn a multiplayer match into a duel.
    if (mode.saberThrow && state.startingPlayers >= 3) attacker.throwsLeft = saberCapacity(attacker);
    if (mode.ladder) advanceLadder(state, attacker, mode);
  }

  // Hot potato: the carrier dying (fuse, saw, or the void) re-arms the bomb.
  if (mode.bomb && state.bomb?.carrierId === victim.id) {
    rearmBomb(state, mode, victim.id);
  }
}

// --- Respawning (deathmatch, gun game) ---------------------------------------------

function stepRespawns(state, mode) {
  for (const f of Object.values(state.fighters)) {
    if (f.alive || f.respawnTimer <= 0) continue;
    f.respawnTimer -= 1;
    if (f.respawnTimer > 0) continue;
    const spawn = pickRespawnPoint(state, f);
    resetFighterCombatState(f);
    f.x = spawn.x;
    f.y = spawn.y - FIGHTER_HURTBOX.h / 2;
    // Respawns step before fighters; account for this tick's first decrement.
    f.invulnFrames = mode.respawnInvulnFrames != null ? mode.respawnInvulnFrames + 1 : SPAWN_INVULN_FRAMES;
    f.weaponId = mode.ladder ? mode.ladder[f.ladderLevel] : (mode.equip ?? null);
    state.events.push({ type: 'respawn', id: f.id, x: f.x, y: f.y });
  }
}

// Deterministic (no RNG — the cursor must stay in lockstep with classic):
// the spawn point farthest from the nearest living enemy, ties to lowest index.
function pickRespawnPoint(state, fighter) {
  let points = getLevel(state).spawnPoints;
  if (getMode(state.modeId).saberDeathmatch) {
    const safe = points.filter(p => !(getLevel(state).hazards ?? []).some(h => {
      const f = { x:p.x, y:p.y-FIGHTER_HURTBOX.h/2 };
      return h.type === 'lava' ? rectOverlapsFighter(h,f) : h.type === 'saw' && circleOverlapsFighter(h.x,h.y,h.r,f);
    }));
    points = [...(safe.length ? safe : points)];
    for (let i=points.length-1;i>0;i--) {
      const j=Math.floor(nextRandom(state)*(i+1));[points[i],points[j]]=[points[j],points[i]];
    }
  }
  const enemies = Object.values(state.fighters)
    .filter((f) => f.alive && f.id !== fighter.id);
  let best = points[0];
  let bestDist = -1;
  for (const p of points) {
    const d = enemies.length
      ? Math.min(...enemies.map((e) => Math.hypot(e.x - p.x, e.y + FIGHTER_HURTBOX.h/2 - p.y)))
      : Infinity;
    if (d > bestDist) { bestDist = d; best = p; }
  }
  return best;
}

// --- Deathmatch clock ---------------------------------------------------------------

function stepMatchTimer(state) {
  state.matchTimer -= 1;
  if (state.matchTimer > 0) return;
  state.phase = 'ended';
  state.endTimer = ENDED_LINGER_FRAMES;
  state.projectiles = [];
  const ranked = Object.values(state.fighters)
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const top = ranked[0];
  const tied = ranked[1] && ranked[1].kills === top.kills && ranked[1].deaths === top.deaths;
  state.winnerId = tied ? null : top.id; // dead heat on kills AND deaths = draw
  state.events.push({ type: 'matchEnd', winnerId: state.winnerId });
}

// --- Gun game ladder ---------------------------------------------------------------

function advanceLadder(state, attacker, mode) {
  if (attacker.ladderLevel >= mode.ladder.length - 1) {
    // A kill with the final rung (fists) takes the match — even posthumously.
    state.phase = 'ended';
    state.endTimer = ENDED_LINGER_FRAMES;
    state.winnerId = attacker.id;
    state.projectiles = [];
    state.events.push({ type: 'matchEnd', winnerId: attacker.id });
    return;
  }
  attacker.ladderLevel += 1;
  attacker.weaponId = mode.ladder[attacker.ladderLevel];
  attacker.fireCooldown = 0;
  attacker.chargeFrames = 0;
  state.events.push({
    type: 'ladderUp', id: attacker.id,
    level: attacker.ladderLevel, weaponId: attacker.weaponId,
  });
}

// --- Hot potato ---------------------------------------------------------------------

function armBomb(state, mode) {
  const alive = Object.values(state.fighters).filter((f) => f.alive);
  const carrier = alive[Math.floor(nextRandom(state) * alive.length)];
  state.bomb = { carrierId: carrier.id, fuse: mode.bomb.initialFuse };
  state.events.push({ type: 'bombArm', carrierId: carrier.id, fuse: state.bomb.fuse, x: carrier.x, y: carrier.y });
}

// After an explosion (or the carrier dying some other way) the bomb jumps to a
// survivor with a fresh, shorter fuse — unless only one is left (round over).
function rearmBomb(state, mode, excludeId = null) {
  const alive = Object.values(state.fighters)
    .filter((f) => f.alive && f.id !== excludeId);
  if (alive.length <= 1) {
    state.bomb = null; // checkRoundEnd awards the round right after
    return;
  }
  const carrier = alive[Math.floor(nextRandom(state) * alive.length)];
  state.bomb = { carrierId: carrier.id, fuse: mode.bomb.rearmFuse };
  state.events.push({ type: 'bombArm', carrierId: carrier.id, fuse: state.bomb.fuse, x: carrier.x, y: carrier.y });
}

function passBomb(state, mode, from, to) {
  state.bomb.carrierId = to.id;
  from.bombImmunity = mode.bomb.passImmunity; // can't be handed straight back
  state.events.push({ type: 'bombPass', fromId: from.id, toId: to.id, fuse: state.bomb.fuse, x: to.x, y: to.y });
}

function stepBomb(state, mode) {
  for (const f of Object.values(state.fighters)) {
    if (f.bombImmunity > 0) f.bombImmunity -= 1;
  }
  if (!state.bomb) return;

  const carrier = state.fighters[state.bomb.carrierId];
  if (!carrier || !carrier.alive) {
    // Carrier died this tick without killFighter re-arming (shouldn't happen,
    // but a dangling bomb would soft-lock the round).
    rearmBomb(state, mode, state.bomb.carrierId);
    return;
  }

  // Touch pass: brushing a non-immune fighter hands the bomb over.
  for (const other of Object.values(state.fighters)) {
    if (other.id === carrier.id || !other.alive || other.bombImmunity > 0) continue;
    if (Math.abs(other.x - carrier.x) < FIGHTER_HURTBOX.w
      && Math.abs(other.y - carrier.y) < FIGHTER_HURTBOX.h) {
      passBomb(state, mode, carrier, other);
      break;
    }
  }

  state.bomb.fuse -= 1;
  if (state.bomb.fuse <= 0) {
    const holder = state.fighters[state.bomb.carrierId];
    state.events.push({ type: 'bombExplode', x: holder.x, y: holder.y });
    killFighter(state, holder, null); // re-arms via the carrier-death path
  }
}

// --- Weapon drops ---------------------------------------------------------------

function stepWeaponSpawns(state) {
  state.nextSpawnTimer -= 1;
  if (state.nextSpawnTimer > 0) return;
  state.nextSpawnTimer = WEAPON_SPAWN_INTERVAL;
  if (state.drops.length >= WEAPON_SPAWN_MAX) return;

  const weaponId = getMode(state.modeId).blaster ? 'saber' : WEAPON_IDS[Math.floor(nextRandom(state) * WEAPON_IDS.length)];
  const { min, max } = getLevel(state).dropRange;
  const x = min + nextRandom(state) * (max - min);
  state.drops.push({
    id: state.nextEntityId++,
    weaponId,
    x,
    y: -30, // enters from above the screen
    landed: false,
  });
  state.events.push({ type: 'weaponSpawn', weaponId, x });
}

function stepDrops(state) {
  const level = getLevel(state);
  for (const drop of state.drops) {
    if (drop.landed) continue;
    drop.y += WEAPON_DROP_FALL_SPEED;
    // Land on the first surface whose top we cross.
    for (const s of [...level.solids, ...level.platforms]) {
      if (drop.x > s.x && drop.x < s.x + s.w &&
          drop.y >= s.y - 8 && drop.y - WEAPON_DROP_FALL_SPEED < s.y - 8) {
        drop.y = s.y - 8;
        drop.landed = true;
        break;
      }
    }
  }
  // A drop that missed every surface falls into the void and is culled.
  const blast = blastBounds(level);
  state.drops = state.drops.filter((d) => d.y <= blast.bottom);
}

function checkPickups(state) {
  for (const fighter of Object.values(state.fighters)) {
    if (!fighter.alive) continue;
    for (let i = 0; i < state.drops.length; i++) {
      const drop = state.drops[i];
      if (Math.hypot(drop.x - fighter.x, drop.y - fighter.y) > PICKUP_RADIUS) continue;
      if (getMode(state.modeId).blaster) {
        if (drop.weaponId !== 'saber' || fighter.hasSaber) continue;
        fighter.hasSaber = true;
        state.drops.splice(i, 1);
        state.events.push({ type: 'pickup', id: fighter.id, weaponId: 'saber' });
        break;
      }
      // Touching a gun takes it; a held gun is swapped away (vanishes).
      fighter.weaponId = drop.weaponId;
      fighter.fireCooldown = 0;
      fighter.chargeFrames = 0;
      state.drops.splice(i, 1);
      state.events.push({ type: 'pickup', id: fighter.id, weaponId: drop.weaponId });
      break;
    }
  }
}

// --- Hazards -----------------------------------------------------------------------

// Static level hazards. Saws deal contact damage + radial knockback with a
// short per-fighter immunity window so a single touch can't drain you instantly
// (the knockback near an edge is usually what kills). Bounce pads are resolved
// in resolveStageCollision, not here.
function stepHazards(state) {
  const hazards = getLevel(state).hazards;
  if (!hazards) return;
  for (const fighter of Object.values(state.fighters)) {
    if (!fighter.alive) continue;
    // Lava ignores the hit cooldown: touching it is always fatal.
    if (hazards.some((h) => h.type === 'lava' && rectOverlapsFighter(h, fighter))) {
      killFighter(state, fighter, null, 'lava');
      continue;
    }
    if (fighter.hazardCooldown > 0) { fighter.hazardCooldown -= 1; continue; }
    for (const h of hazards) {
      if (h.type !== 'saw') continue;
      if (!circleOverlapsFighter(h.x, h.y, h.r, fighter)) continue;
      const dx = fighter.x - h.x;
      const dy = fighter.y - h.y;
      const dist = Math.hypot(dx, dy) || 1;
      damageFighter(state, fighter, SAW_DAMAGE, null, {
        vx: (dx / dist) * SAW_KNOCKBACK,
        vy: (dy / dist) * SAW_KNOCKBACK - 2, // slight upward pop
      }, 'saw');
      fighter.hazardCooldown = HAZARD_HIT_COOLDOWN;
      break;
    }
  }
}

function rectOverlapsFighter(r, f) {
  const halfW = FIGHTER_HURTBOX.w / 2;
  const halfH = FIGHTER_HURTBOX.h / 2;
  return f.x + halfW > r.x && f.x - halfW < r.x + r.w
    && f.y + halfH > r.y && f.y - halfH < r.y + r.h;
}

// --- Round lifecycle ---------------------------------------------------------------

function checkBlastZones(state) {
  const blast = blastBounds(getLevel(state));
  for (const fighter of Object.values(state.fighters)) {
    if (!fighter.alive) continue;
    if (fighter.x < blast.left || fighter.x > blast.right
      || fighter.y < blast.top || fighter.y > blast.bottom) {
      killFighter(state, fighter, null, 'fall');
    }
  }
}

function checkRoundEnd(state) {
  const all = Object.values(state.fighters);
  if (all.length < 2) return;
  const alive = all.filter((f) => f.alive);
  let winner;
  state.roundWinnerTeam = null;
  if (state.teamRound) {
    // Last side standing: every member of it scores, fallen allies included.
    const sides = new Set(alive.map((f) => f.team));
    if (sides.size > 1) return;
    const team = alive[0]?.team ?? null;
    if (team) for (const f of all) if (f.team === team) f.roundWins += 1;
    state.roundWinnerTeam = team;
    winner = alive[0] ?? null;
  } else {
    if (alive.length > 1) return;
    winner = alive[0] ?? null; // null = everyone died: draw, no point
    if (winner) winner.roundWins += 1;
  }
  state.roundWinnerId = winner?.id ?? null;
  if (getMode(state.modeId).saberThrow) state.roundHighlights = roundHighlightsFor(state.fighters);
  state.phase = 'roundEnd';
  state.roundEndTimer = (getMode(state.modeId).saberThrow ? SABER_ROUND_END_LINGER : ROUND_END_LINGER)
    + (getMode(state.modeId).finalKillSlowmo ? FINAL_KILL_SLOWMO_FRAMES : 0);
  state.projectiles = [];
  state.bomb = null; // no fuse ticking under the banner
  state.events.push({
    type: 'roundEnd',
    winnerId: state.roundWinnerId,
    winnerTeam: state.roundWinnerTeam,
    round: state.roundNumber,
    scores: Object.fromEntries(all.map((f) => [f.id, f.roundWins])),
  });
}

function beginNextRoundOrEnd(state) {
  // A team round can bring several players to the target at once: most round
  // wins takes it, then most kills, then join order.
  const champion = Object.values(state.fighters)
    .filter((f) => f.roundWins >= (getMode(state.modeId).saberThrow ? state.settings?.roundWins ?? ROUND_WINS_TARGET : ROUND_WINS_TARGET))
    .sort((a, b) => b.roundWins - a.roundWins || b.kills - a.kills)[0];
  if (champion) {
    state.phase = 'ended';
    state.endTimer = ENDED_LINGER_FRAMES;
    state.winnerId = champion.id;
    state.events.push({ type: 'matchEnd', winnerId: champion.id });
    return;
  }
  state.roundNumber += 1;
  state.roundWinnerId = null;
  state.roundWinnerTeam = null;
  state.phase = 'countdown';
  state.countdownTimer = COUNTDOWN_FRAMES;
  state.drops = [];
  state.projectiles = [];
  state.nextSpawnTimer = Math.floor(WEAPON_SPAWN_INTERVAL / 2);
  // Rotate the map: a different level from this mode's pool than the one
  // just played.
  const pool = levelPool(getMode(state.modeId).levelTag);
  if (pool.length > 1 && !(getMode(state.modeId).saberThrow && state.settings?.map !== 'random' && state.settings?.map)) {
    let next = state.levelIndex;
    while (next === state.levelIndex) {
      next = pool[Math.floor(nextRandom(state) * pool.length)];
    }
    state.levelIndex = next;
  }
  resetFightersForRound(state);
  state.events.push({ type: 'roundReset', round: state.roundNumber, levelIndex: state.levelIndex });
}

// --- Stage collision (fighter AABB vs floor/platforms) -------------------------

function fighterBottom(fighter) {
  return fighter.y + FIGHTER_HURTBOX.h / 2;
}

function isOnPassThroughPlatform(fighter, level) {
  const bottom = fighterBottom(fighter);
  return level.platforms.some((p) =>
    Math.abs(bottom - p.y) < 1 &&
    fighter.x > p.x && fighter.x < p.x + p.w
  );
}

function resolveStageCollision(fighter, level) {
  const halfW = FIGHTER_HURTBOX.w / 2;
  const halfH = FIGHTER_HURTBOX.h / 2;
  const wasFalling = fighter.vy >= 0;
  const prevBottom = fighter.y - fighter.vy + halfH;
  fighter.wallDir = 0; // only a side collision this frame counts as wall contact

  // Solid blocks: land on top; block sides/underside.
  for (const s of level.solids) {
    const overlapsX = fighter.x + halfW > s.x && fighter.x - halfW < s.x + s.w;
    const overlapsY = fighter.y + halfH > s.y && fighter.y - halfH < s.y + s.h;
    if (!overlapsX || !overlapsY) continue;
    if (fighter.vy >= s.y - (s.previousY ?? s.y) && prevBottom <= (s.previousY ?? s.y) + 0.001) {
      landOn(fighter, s.y);
    } else if (fighter.y - fighter.vy - halfH >= s.y + s.h && fighter.vy < 0) {
      fighter.y = s.y + s.h + halfH; // bonked the underside
      fighter.vy = 0;
    } else {
      const fromLeft = fighter.x < s.x + s.w / 2;
      fighter.x = fromLeft ? s.x - halfW : s.x + s.w + halfW;
      fighter.vx = 0;
      fighter.wallDir = fromLeft ? 1 : -1; // wall is on this side of the fighter
      fighter.dashFrames = 0;              // dashing into a wall ends the dash
    }
  }

  // Pass-through platforms: only catch a falling fighter whose feet were above
  // the platform top last frame, unless they're deliberately dropping through.
  if (wasFalling && fighter.dropThroughTimer === 0) {
    for (const p of level.platforms) {
      const overlapsX = fighter.x > p.x && fighter.x < p.x + p.w;
      const bottom = fighter.y + halfH;
      if (overlapsX && prevBottom <= (p.previousY ?? p.y) + 0.001 && bottom >= p.y) {
        landOn(fighter, p.y);
        break;
      }
    }
  }

  // Bounce pads: same top-crossing test as a platform, but instead of landing
  // the fighter is launched upward (and jumps/air-dashes are refreshed). Runs
  // after solid/platform resolution so a fighter resting on the surface the pad
  // sits on (vy just zeroed) still gets flung on contact.
  if (wasFalling) {
    for (const h of level.hazards ?? []) {
      if (h.type !== 'bounce') continue;
      const overlapsX = fighter.x > h.x && fighter.x < h.x + h.w;
      const bottom = fighter.y + halfH;
      if (overlapsX && prevBottom <= h.y + 0.001 && bottom >= h.y) {
        fighter.y = h.y - halfH;
        fighter.vy = -BOUNCE_POWER * (h.boostFactor ?? 1);
        fighter.onGround = false;
        fighter.jumpsRemaining = AIR_JUMPS;
        fighter.airDashesRemaining = AIR_DASHES;
        fighter.dashFrames = 0;
        fighter.flip = null;
        fighter.bounced = true; // caller emits the event
        break;
      }
    }
  }
}

function landOn(fighter, surfaceY) {
  fighter.flip = null;
  fighter.y = surfaceY - FIGHTER_HURTBOX.h / 2;
  fighter.vy = 0;
  fighter.onGround = true;
  fighter.jumpsRemaining = AIR_JUMPS;
  fighter.airDashesRemaining = AIR_DASHES;
}

function isSupported(fighter, level) {
  const bottom = fighterBottom(fighter);
  const halfW = FIGHTER_HURTBOX.w / 2;
  const onSolid = level.solids.some((s) =>
    Math.abs(bottom - s.y) < 1 &&
    fighter.x + halfW > s.x && fighter.x - halfW < s.x + s.w);
  return onSolid || isOnPassThroughPlatform(fighter, level);
}

// --- Geometry helpers --------------------------------------------------------------

function hitsStage(p, level) {
  const inRect = (r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
  return level.solids.some(inRect) || level.platforms.some(inRect);
}

function outOfWorld(p, blast) {
  return p.x < blast.left || p.x > blast.right || p.y < blast.top || p.y > blast.bottom;
}

function pointInFighter(x, y, fighter) {
  const height = fighter.rollFrames > 0 ? QUICKDRAW.rollHeight : fighter.crouching ? QUICKDRAW.crouchHeight : FIGHTER_HURTBOX.h;
  const feet = fighter.y + FIGHTER_HURTBOX.h / 2;
  return Math.abs(x - fighter.x) < FIGHTER_HURTBOX.w / 2
    && y > feet - height && y < feet;
}

function circleOverlapsFighter(cx, cy, r, fighter) {
  const nearX = clamp(cx, fighter.x - FIGHTER_HURTBOX.w / 2, fighter.x + FIGHTER_HURTBOX.w / 2);
  const nearY = clamp(cy, fighter.y - FIGHTER_HURTBOX.h / 2, fighter.y + FIGHTER_HURTBOX.h / 2);
  return Math.hypot(cx - nearX, cy - nearY) <= r;
}

function pressed(input, prev, key) {
  return input[key] && !prev[key];
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
