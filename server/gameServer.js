// Authoritative match loop (instructions §10 Phase 10): runs the shared sim at
// 60 Hz with an accumulator, applies the latest input per player each tick,
// and broadcasts slim snapshots at 30 Hz.

import { createInitialState, stepGame, EMPTY_INPUT } from '../shared/simulation.js';
import { TICK_RATE, SNAPSHOT_RATE, DT } from '../shared/constants.js';
import { matchStart, snapshot, matchEnd } from '../shared/protocol.js';
import { standingsForMode, getMode } from '../shared/modes.js';
import { recordSaberElimination } from '../shared/feedback.js';

const TICK_MS = 1000 / TICK_RATE;
const TICKS_PER_SNAPSHOT = TICK_RATE / SNAPSHOT_RATE;
// Cap catch-up after an event-loop stall so we skip time instead of spiraling.
const MAX_ACCUMULATED_MS = 250;
// The latest input is reused every tick until a newer one arrives. Clients
// send one per tick, so a silence this long means the client stalled (tab
// hidden, window covered, Wi-Fi burst, crash): stop applying held movement,
// attack and block so a stalled player stands still instead of walking off
// the map. Aim is kept.
export const INPUT_STALE_MS = 150;

export class GameServer {
  constructor(room, playerConfigs, modeId = 'classic', settings = {}) {
    this.room = room;
    // Clock-seeded so every match gets a fresh level rotation and drop
    // pattern; GAME_SEED pins it for integration tests.
    const seed = process.env.GAME_SEED ? Number(process.env.GAME_SEED) : (Date.now() >>> 0);
    this.state = createInitialState(playerConfigs, seed, null, modeId, settings);
    this.inputs = {};   // playerId → latest input object (persists across ticks §11)
    this.lastSeq = {};  // playerId → highest seq seen (stale/out-of-order dropped)
    this.lastInputAt = {}; // playerId → performance.now() of their latest input
    this.pendingEvents = []; // events accumulated between snapshots, drained on send
    this.accumulator = 0;
    this.lastTime = 0;
    this.timer = null;
// meloncord was here
    for (const cfg of playerConfigs) {
      this.inputs[cfg.id] = { ...EMPTY_INPUT };
      this.lastSeq[cfg.id] = -1;
      this.lastInputAt[cfg.id] = performance.now();
      this.room.sendTo(cfg.id, matchStart('main', playerConfigs, cfg.id, this.state.modeId));
    }
  }

  start() {
    this.lastTime = performance.now();
    // Short interval + accumulator: sim advances in exact TICK_MS steps
    // regardless of timer jitter.
    this.timer = setInterval(() => this.pump(), 4);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  pump() {
    const now = performance.now();
    this.accumulator = Math.min(this.accumulator + (now - this.lastTime), MAX_ACCUMULATED_MS);
    this.lastTime = now;
    this.expireStaleInputs(now);

    while (this.accumulator >= TICK_MS) {
      this.accumulator -= TICK_MS;
      this.tick();
      if (!this.timer) return; // match ended mid-catch-up
    }
  }

  tick() {
    this.state = stepGame(this.state, this.inputs, DT);
    this.pendingEvents.push(...this.state.events);

    if (this.state.tick % TICKS_PER_SNAPSHOT === 0) {
      this.broadcastSnapshot();
    }

    if (this.state.phase === 'ended' && this.state.endTimer <= 0) {
      this.finish();
    }
  }

  // Neutralize the held input of any player we haven't heard from in
  // INPUT_STALE_MS (keeping their aim). Their next input restores control.
  expireStaleInputs(now) {
    for (const id of Object.keys(this.inputs)) {
      if (now - this.lastInputAt[id] < INPUT_STALE_MS) continue;
      const held = this.inputs[id];
      if (held.neutral) continue;
      this.inputs[id] = { ...EMPTY_INPUT, aimX: held.aimX, aimY: held.aimY, neutral: true };
    }
  }

  receiveInput(playerId, seq, input) {
    if (!(playerId in this.inputs)) return;
    if (typeof seq !== 'number' || seq <= this.lastSeq[playerId]) return; // stale
    this.lastSeq[playerId] = seq;
    this.lastInputAt[playerId] = performance.now();
    // Sanitize: only known fields; aim components are finite numbers, the
    // rest booleans.
    const clean = {};
    for (const key of Object.keys(EMPTY_INPUT)) {
      if (key === 'aimX' || key === 'aimY') {
        const v = Number(input?.[key]);
        clean[key] = Number.isFinite(v) ? v : 0;
      } else {
        clean[key] = Boolean(input?.[key]);
      }
    }
    this.inputs[playerId] = clean;
  }

  removePlayer(playerId) {
    if (!(playerId in this.inputs)) return;
    delete this.inputs[playerId];
    delete this.lastSeq[playerId];
    delete this.lastInputAt[playerId];
    // Leaving forfeits: the fighter is removed from this and future rounds.
    const fighter = this.state.fighters[playerId];
    if (fighter) {
      recordSaberElimination(this.state, { id: playerId, cause: 'disconnect' });
      this.pendingEvents.push({ type: 'death', id: playerId, x: fighter.x, y: fighter.y });
      delete this.state.fighters[playerId];
    }
    // PvP needs two humans; co-op continues solo. NPCs never count as room
    // participants, and cannot keep an abandoned match running.
    const remaining = Object.values(this.state.fighters).filter((f) => !f.isNpc);
    const cooperative = getMode(this.state.modeId).survival;
    if (remaining.length < (cooperative ? 1 : 2) && this.timer) {
      this.state.winnerId = cooperative ? null : remaining[0]?.id ?? null;
      this.finish();
    }
  }

  broadcastSnapshot() {
    // Send only what the client needs to render, floats rounded.
    const r1 = (v) => Math.round(v * 10) / 10;
    const fighters = Object.values(this.state.fighters).map((f) => ({
      id: f.id,
      name: f.name,
      color: f.color,
      colorId: f.colorId,
      preferredSide: f.preferredSide,
      x: r1(f.x),
      y: r1(f.y),
      vx: r1(f.vx),
      vy: r1(f.vy),
      onGround: f.onGround,
      facing: f.facing,
      aimX: Math.round(f.aimX * 100) / 100,
      aimY: Math.round(f.aimY * 100) / 100,
      hp: Math.round(f.hp),
      maxHp: f.maxHp,
      isNpc: f.isNpc,
      npcType: f.npcType,
      moveSpeed: f.moveSpeed,
      spawnFrames: f.spawnFrames,
      attackWindup: f.attackWindup,
      attackAim: f.attackAim, attackAimY: f.attackAimY,
      bossPhase: f.bossPhase, bossGuard: f.bossGuard, bossGuardMax: f.bossGuardMax,
      alive: f.alive,
      roundWins: f.roundWins,
      kills: f.kills,
      deaths: f.deaths,
      ladderLevel: f.ladderLevel,
      team: f.team, isMaster: f.isMaster, crouching: f.crouching, rollFrames: f.rollFrames, rollCooldown: f.rollCooldown,
      masterClassId: f.masterClassId,
      forceCooldown: f.forceCooldown,
      forceFrames: f.forceFrames,
      forceAimX: f.forceAimX,
      forceAimY: f.forceAimY,
      ammo: f.ammo, reloadFrames: f.reloadFrames, hatFrames: f.hatFrames, hatCooldown: f.hatCooldown, hatOff: f.hatOff, blasterAmmo: f.blasterAmmo, isJedi: f.isJedi, hasSaber: f.hasSaber,
      riposteFrames: f.riposteFrames,
      splitSaberOut: f.splitSaberOut,
      respawnTimer: f.respawnTimer,
      invulnFrames: f.invulnFrames,
      weaponId: f.weaponId,
      chargeFrames: f.chargeFrames,
      swingFrames: f.swingFrames,
      emoteFrames: f.emoteFrames,
      blocking: f.blocking,
      blockFrames: f.blockFrames,
      blockCooldown: f.blockCooldown,
      blockNeedsRelease: f.blockNeedsRelease,
      throwsLeft: f.throwsLeft,
      staggerFrames: f.staggerFrames,
      saberOut: f.saberOut,
      // Movement state the client needs to re-seed its own-fighter prediction.
      jumpsRemaining: f.jumpsRemaining,
      flip: f.flip,
      airDashesRemaining: f.airDashesRemaining,
      dashFrames: f.dashFrames,
      dashDir: f.dashDir,
      dashCooldown: f.dashCooldown,
      dropThroughTimer: f.dropThroughTimer,
      wallDir: f.wallDir,
      flinchFrames: f.flinchFrames,
      fireCooldown: f.fireCooldown,
    }));
    const projectiles = this.state.projectiles.map((p) => ({
      id: p.id, weaponId: p.weaponId, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy),
      kind: p.kind, doubleBlade: p.doubleBlade, spin: p.spin, ownerId: p.ownerId, deflections: p.deflections,
    }));
    const drops = this.state.drops.map((d) => ({
      id: d.id, weaponId: d.weaponId, x: r1(d.x), y: r1(d.y), landed: d.landed,
    }));
    // Events pass through from the sim with full-precision floats; round the
    // wire copies (a burst of uzi shot/hit events would otherwise quadruple
    // the payload with 17-digit coordinates). The sim events stay untouched.
    const events = this.pendingEvents.map((ev) => {
      const out = { ...ev };
      for (const k of ['x', 'y', 'vx', 'vy']) {
        if (typeof out[k] === 'number') out[k] = r1(out[k]);
      }
      return out;
    });
    this.pendingEvents = [];
    this.room.broadcast(snapshot(this.state.tick, this.state.phase, fighters, events, {
      countdownTimer: this.state.countdownTimer,
      roundNumber: this.state.roundNumber,
      levelIndex: this.state.levelIndex,
      settings: this.state.settings,
      quickdraw: this.state.quickdraw,
      arena: this.state.arena,
      survival: this.state.survival,
      killFeed: this.state.killFeed,
      roundHighlights: this.state.roundHighlights,
      roundWinnerId: this.state.roundWinnerId,
      roundWinnerTeam: this.state.roundWinnerTeam,
      teamRound: this.state.teamRound,
      winnerId: this.state.winnerId,
      modeId: this.state.modeId,
      matchTimer: this.state.matchTimer,
      bomb: this.state.bomb,
      ackSeq: { ...this.lastSeq }, // per-player last applied input seq (for prediction)
      projectiles,
      drops,
    }));
  }

  finish() {
    this.stop();
    const standings = standingsForMode(this.state.fighters, this.state.modeId, this.state.winnerId);
    this.room.broadcast(matchEnd(this.state.winnerId, standings, this.state.modeId));
    this.room.onMatchOver();
    console.log(`[game] match over, winner: ${this.state.winnerId ?? 'none'}`);
  }
}
