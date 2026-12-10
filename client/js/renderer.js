// Canvas rendering. Given a game state (live local state or an interpolated
// snapshot), draw it — the renderer holds no game logic and never mutates the
// state. Transient effects (muzzle flash, explosions, splats) are client-side
// only and fed in via addEvent().

import {
  FLIP_FRAMES, saberCapacity, STAGE, FIGHTER_HURTBOX, GUN_MOUNT_Y, MAX_HP,
  ROUND_WINS_TARGET, TICK_RATE, FINAL_KILL_SLOWMO_FRAMES,
  BRIDGE_LOAD_FRAMES, BRIDGE_REBUILD_FRAMES,
  BLOCK_MAX_FRAMES, BLOCK_BREAK_COOLDOWN, KILL_FEED_FRAMES,
  SURVIVAL, EMOTE_FRAMES,
} from '/shared/constants.js';
import { WEAPONS } from '/shared/weapons.js';
import { worldSize } from '/shared/levels.js';
import { arenaLevel } from '/shared/arenas.js';
import { getMode, killLeaders } from '/shared/modes.js';
import { masterClass, hasStaff } from '/shared/masterClasses.js';
import { QUICKDRAW } from '/shared/quickdraw.js';

const HEAD_R = 8;

// Visual proportions of a stick figure within the hurtbox.
const NECK_Y = -14;   // shoulder line, relative to center
const HIP_Y = 12;
const FOOT_Y = FIGHTER_HURTBOX.h / 2;

// Camera tuning.
const CAM_PADDING = 240;      // world px kept around the fighters' bounding box
const CAM_MAX_ZOOM = 1.25;    // never closer than this
const CAM_EDGE_MARGIN = 120;  // how far past the world edge the view may show
const CAM_POS_EASE = 0.12;    // per-frame lerp toward the target
const CAM_ZOOM_EASE = 0.08;
const CAM_LOOKAHEAD = 6;      // frames of vx projected ahead of each fighter

// Juice tuning.
const SHAKE_MAX = 26;         // cap on shake magnitude (screen px)
const SHAKE_DECAY = 0.82;     // per-frame falloff
const RAGDOLL_GRAVITY = 0.7;
const RAGDOLL_FRICTION = 0.86;
const RAGDOLL_LIFE = 150;     // frames before a corpse fades out
const SABER_DEATH = { burstLife: 26, radius: 86, sparks: 16, trailFrames: 28,
  launch: 5, lift: 6, bounce: 0.38 };

// Final-kill slow motion (modes with finalKillSlowmo): the round-ending kill
// is held on screen while corpses and particles drift at SLOWMO_SCALE speed and
// the camera eases in on the kill. Cosmetic only, like hit-stop.
const SLOWMO_FRAMES = FINAL_KILL_SLOWMO_FRAMES; // ~1.3 s at 60 fps
const SLOWMO_SCALE = 0.3;     // speed of ragdolls/effects during the replay
const SLOWMO_ZOOM = 1.9;      // camera zoom on the kill

// Team Duel blade colors: Light side alternates blue and green, Dark is red.
const TEAM_COLORS = {
  light: { label: 'LIGHT SIDE', symbol: '▲', color: '#5cc8ff', blades: ['#4da6ff', '#6dff6a'] },
  dark: { label: 'DARK SIDE', symbol: '◆', color: '#ff4040', blades: ['#ff2e2e'] },
};

// Smash-style camera: frames all living fighters, zooming between "whole
// level fits" and CAM_MAX_ZOOM, easing toward the target each frame.
class Camera {
  constructor(viewW, viewH) {
    this.viewW = viewW;
    this.viewH = viewH;
    this.x = viewW / 2;
    this.y = viewH / 2;
    this.zoom = 1;
  }

  update(state, level, snap = false) {
    const world = worldSize(level);
    let targets = Object.values(state.fighters).filter((f) => f.alive);
    if (targets.length === 0) targets = Object.values(state.fighters);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const f of targets) {
      const ahead = (f.vx ?? 0) * CAM_LOOKAHEAD;
      minX = Math.min(minX, f.x, f.x + ahead);
      maxX = Math.max(maxX, f.x, f.x + ahead);
      minY = Math.min(minY, f.y);
      maxY = Math.max(maxY, f.y);
    }
    if (!Number.isFinite(minX)) { minX = maxX = world.width / 2; minY = maxY = world.height / 2; }

    const boxW = maxX - minX + CAM_PADDING * 2;
    const boxH = maxY - minY + CAM_PADDING * 2;
    // Zoom floor = whole level in frame (capped at 1:1 for view-sized levels).
    const fitWorld = Math.min(this.viewW / world.width, this.viewH / world.height);
    const minZoom = Math.min(1, fitWorld);
    const zoom = clampNum(Math.min(this.viewW / boxW, this.viewH / boxH), minZoom, CAM_MAX_ZOOM);

    // Keep the view inside the world (plus a small margin of void).
    const cx = clampCenter((minX + maxX) / 2, this.viewW / 2 / zoom, world.width);
    const cy = clampCenter((minY + maxY) / 2, this.viewH / 2 / zoom, world.height);

    if (snap) {
      this.x = cx; this.y = cy; this.zoom = zoom;
    } else {
      this.x += (cx - this.x) * CAM_POS_EASE;
      this.y += (cy - this.y) * CAM_POS_EASE;
      this.zoom += (zoom - this.zoom) * CAM_ZOOM_EASE;
    }
  }

  // Ease toward a fixed point and zoom (the slow-motion close-up).
  focusOn(x, y, zoom, level) {
    const world = worldSize(level);
    const cx = clampCenter(x, this.viewW / 2 / zoom, world.width);
    const cy = clampCenter(y, this.viewH / 2 / zoom, world.height);
    this.x += (cx - this.x) * 0.1;
    this.y += (cy - this.y) * 0.1;
    this.zoom += (zoom - this.zoom) * 0.08;
  }

  applyTransform(ctx) {
    ctx.translate(this.viewW / 2, this.viewH / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.zoom + this.viewW / 2,
      y: (wy - this.y) * this.zoom + this.viewH / 2,
    };
  }
}

function clampNum(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Clamp a view center along one axis so the view stays within
// [-margin, worldExtent + margin]; a view wider than that centers instead.
function clampCenter(c, halfView, worldExtent) {
  const lo = -CAM_EDGE_MARGIN + halfView;
  const hi = worldExtent + CAM_EDGE_MARGIN - halfView;
  if (lo > hi) return worldExtent / 2;
  return clampNum(c, lo, hi);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.debug = false;    // toggled with F1 (wired in main.js)
    this.netDebug = false; // toggled with F2; shows netStats (set by main.js)
    this.netStats = null;
    this.effects = [];  // {type, x, y, age, ...}
    this.camera = new Camera(canvas.width, canvas.height);
    this._bgCache = new Map();     // level.id → parallax layers
    this._lastLevelIndex = -1;     // camera snaps when the map changes
    this.shake = 0;                // current screen-shake magnitude
    this.hitStop = 0;              // frames the game loop should freeze on
    this.ragdolls = new Map();     // fighterId → client-side corpse physics
    this._figState = new Map();    // fighterId → { wasAir, squash } for pose juice
    this._lastPhase = null;        // detects round (re)starts to clear corpses
    this.slowmo = null;            // { frames, x, y, state } during a final-kill replay
    this._slowmoEnabled = false;   // current mode plays final kills in slow motion
    this._lastDeath = null;        // { x, y, at } of the most recent death event
    this._bladeColors = new Map(); // fighterId → blade color in a team round
    this._fighterColors = new Map(); // fighterId → body color (thrown sabers)
    this.playerLabels = {}; // online: YOU; shared local screen: P1/P2
    this.timeScale = 1;            // < 1 while ragdolls/effects run in slow motion
  }

  // Loops call this before drawing: true while a final-kill replay is playing,
  // and they should hold the frozen state (renderer.slowmo.state) instead of
  // advancing the sim / interpolation.
  get inSlowmo() {
    return this.slowmo != null;
  }

  toggleDebug() {
    this.debug = !this.debug;
  }

  worldToScreen(x, y) {
    return this.camera.worldToScreen(x, y);
  }

  addShake(mag) {
    this.shake = Math.min(SHAKE_MAX, Math.max(this.shake, mag));
  }

  // Client-side hit-stop: the game loops freeze the sim/interpolation for a
  // few frames on big impacts. Purely cosmetic, so it never desyncs online.
  triggerHitStop(frames) {
    this.hitStop = Math.max(this.hitStop, frames);
  }

  spawnRagdoll(ev) {
    const energized = ev.cause === 'saber' || ev.cause === 'saberThrow';
    const dir = Math.sign(ev.vx || 1);
    this.ragdolls.set(ev.id, {
      id: ev.id,
      color: ev.color ?? '#c9ccd6',
      x: ev.x,
      y: ev.y,
      vx: (ev.vx ?? 0) * 1.1 + (energized ? dir * SABER_DEATH.launch : (Math.random() - 0.5) * 2),
      vy: (ev.vy ?? 0) - (energized ? SABER_DEATH.lift : 3),
      angle: 0,
      angVel: ((ev.vx ?? 0) * 0.02) + (Math.random() - 0.5) * 0.3,
      age: 0,
      settled: false,
      energized, bounced: false, trail: [],
    });
  }

  // Feed sim events (from local stepGame or arriving snapshots) to spawn
  // one-shot visual effects.
  addEvent(ev) {
    switch (ev.type) {
      case 'returnToSender':
        this.effects.push({type:'combatCue',text:'RETURN TO SENDER!',color:'#b9faff',x:ev.x,y:ev.y-50,age:0,life:70});break;
      case 'hatNearMiss':
        this.effects.push({ ...ev, type: 'flyingHat', age: 0, life: 75 });
        this.effects.push({ type: 'combatCue', text: 'CLOSE SHAVE!', color: '#ffe1a0', x: ev.x, y: ev.y - 25, age: 0, life: 36 });
        break;
      case 'bulletDeflect':
        this.effects.push({type:'combatCue',text:'HAT TRICK!',color:'#ffe1a0',x:ev.x,y:ev.y-36,age:0,life:36});
        this.effects.push({type:'clash',x:ev.x,y:ev.y,age:0,life:10});this.addShake(3);break;
      case 'forceWindup':
      case 'forceImpact':
        this.effects.push({ type: 'combatCue', text: ev.text.toUpperCase(), color: '#a4eaff', x: ev.x, y: ev.y - 48, age: 0, life: 32 });
        break;
      case 'forceCast':
        this.effects.push({ ...ev, type: 'forceWave', age: 0, life: 22 });
        if (ev.power !== 'leap') this.addShake(3);
        break;
      case 'classCue':
        this.effects.push({ type: 'combatCue', text: ev.text.toUpperCase(), color: '#b4e9ff', x: ev.x, y: ev.y - 44, age: 0, life: 42 });
        break;
      case 'shot': {
        const charged = ev.charged; // full-charge sniper shot
        this.effects.push({ type: 'muzzle', x: ev.x, y: ev.y, age: 0, life: charged ? 8 : 5, big: charged });
        if (charged) this.addShake(9);
        break;
      }
      case 'punch':
        this.effects.push({ type: 'punch', x: ev.x, y: ev.y, age: 0, life: 7 });
        break;
      case 'hit':
        this.effects.push({ type: 'hitspark', x: ev.x, y: ev.y, age: 0, life: 8 });
        this.spawnBlood(ev.x, ev.y, 5);
        this.addShake(4);
        break;
      case 'explosion':
        this.effects.push({ type: 'explosion', x: ev.x, y: ev.y, radius: ev.radius, age: 0, life: 18 });
        this.addShake(Math.min(SHAKE_MAX, (ev.radius ?? 60) * 0.22));
        this.triggerHitStop(3);
        break;
      case 'roundEnd':
        if (this._slowmoEnabled && this._lastDeath && performance.now() - this._lastDeath.at < 500) {
          this.slowmo = { frames: SLOWMO_FRAMES, x: this._lastDeath.x, y: this._lastDeath.y, state: null };
        }
        break;
      case 'death': {
        this._lastDeath = { x: ev.x, y: ev.y, at: performance.now() };
        const saber = ev.cause === 'saber' || ev.cause === 'saberThrow';
        if (saber) {
          this.effects.push({ type: 'saberDeath', x: ev.x, y: ev.y,
            color: this._bladeColors.get(ev.attackerId) ?? this._fighterColors.get(ev.attackerId) ?? '#91eeff',
            age: 0, life: SABER_DEATH.burstLife });
        } else {
          this.effects.push({ type: 'splat', x: ev.x, y: ev.y, age: 0, life: 40 });
          this.spawnBlood(ev.x, ev.y, 12);
        }
        this.spawnRagdoll(ev);
        this.addShake(saber ? 18 : 14);
        this.triggerHitStop(saber ? 6 : 4);
        break;
      }
      case 'dash':
        this.effects.push({ type: 'dashTrail', x: ev.x, y: ev.y, dir: ev.dir, age: 0, life: 12 });
        break;
      case 'wallJump':
        this.effects.push({ type: 'dust', x: ev.x, y: ev.y, dir: ev.dir, age: 0, life: 14 });
        break;
      case 'bounce':
        this.effects.push({ type: 'bounceRing', x: ev.x, y: ev.y, age: 0, life: 14 });
        break;
      case 'throw':
        this.effects.push({ type: 'punch', x: ev.x, y: ev.y, age: 0, life: 6 });
        break;
      case 'respawn':
        this.ragdolls.delete(ev.id); // the corpse is back on its feet
        this.effects.push({ type: 'bounceRing', x: ev.x, y: ev.y, age: 0, life: 14 });
        break;
      case 'bombArm':
      case 'bombPass':
        this.effects.push({ type: 'hitspark', x: ev.x, y: ev.y, age: 0, life: 10 });
        break;
      case 'bombExplode':
        this.effects.push({ type: 'explosion', x: ev.x, y: ev.y, radius: 80, age: 0, life: 18 });
        this.addShake(16);
        this.triggerHitStop(4);
        break;
      case 'saberSwing':
        if (ev.doubleBlade) break; // Master trails follow the live hilt on both sides.
        this.effects.push({ type: 'slash', x: ev.x, y: ev.y, aimX: ev.aimX, aimY: ev.aimY, age: 0, life: 8 });
        break;
      case 'saberClash':
        this.effects.push({ type: 'combatCue', text: 'CLASH', color: '#e7d5ff', x: ev.x, y: ev.y - 30, age: 0, life: 32 });
        this.effects.push({ type: 'clash', x: ev.x, y: ev.y, age: 0, life: 12 });
        this.addShake(10);
        this.triggerHitStop(3);
        break;
      case 'crystalBreak':
        this.effects.push({ type: 'clash', x: ev.x, y: ev.y, age: 0, life: 18 });
        this.addShake(4);
        break;
      case 'saberBlock':
        this.effects.push({ type: 'combatCue', text: ev.parry ? 'PERFECT PARRY' : 'BLOCK',
          color: ev.parry ? '#ffe890' : '#8fe9ff', x: ev.x, y: ev.y - 30, age: 0, life: ev.parry ? 45 : 24 });
        this.effects.push({ type: 'clash', x: ev.x, y: ev.y, age: 0, life: ev.parry ? 16 : 7 });
        this.addShake(ev.parry ? 6 : 2);
        if (ev.parry) this.triggerHitStop(2);
        break;
      case 'guardBreak':
        this.effects.push({ type: 'combatCue', text: 'GUARD EMPTY', color: '#ff8b7d', x: ev.x, y: ev.y - 52, age: 0, life: 42 });
        this.effects.push({ type: 'clash', x: ev.x, y: ev.y - 12, age: 0, life: 16 });
        break;
    }
  }

  draw(liveState) {
    const { ctx } = this;
    // During a final-kill replay, keep drawing the moment of the kill.
    if (this.slowmo && !this.slowmo.state) this.slowmo.state = liveState;
    const state = this.slowmo?.state ?? liveState;
    this.timeScale = this.slowmo ? SLOWMO_SCALE : 1;
    this._slowmoEnabled = Boolean(getMode(state.modeId).finalKillSlowmo);
    this._updateBladeColors(state);

    const levelIndex = state.levelIndex ?? 0;
    const level = arenaLevel(state);
    // Snap (don't glide) when the map rotates to a new level.
    if (this.slowmo) this.camera.focusOn(this.slowmo.x, this.slowmo.y, SLOWMO_ZOOM, level);
    else this.camera.update(state, level, levelIndex !== this._lastLevelIndex);
    this._lastLevelIndex = levelIndex;

    // A fresh countdown means a new round — clear last round's corpses/pose state.
    if (state.phase === 'countdown' && this._lastPhase !== 'countdown') {
      this.ragdolls.clear();
      this._figState.clear();
      this.effects = this.effects.filter(e => e.type !== 'flyingHat');
    }
    this._lastPhase = state.phase;

    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawBackground(level);

    // Screen-shake offset, applied to the world layer only (HUD stays put).
    let sx = 0, sy = 0;
    if (this.shake > 0.3) {
      sx = (Math.random() * 2 - 1) * this.shake;
      sy = (Math.random() * 2 - 1) * this.shake;
      this.shake *= SHAKE_DECAY;
    } else {
      this.shake = 0;
    }

    // World space: everything the camera looks at.
    ctx.save();
    ctx.translate(sx, sy);
    this.camera.applyTransform(ctx);
    this.drawGlows(level);
    this.drawStage(level, state.tick ?? 0);
    if (state.modeId === 'quickdraw' && level.id !== 'frontier-express') this.drawWesternDetails(state);
    if (level.tag === 'western') this.drawBarrels(level);
    if (level.id === 'frontier-express') this.drawTrainCover(level);
    this.drawHazards(level, state.tick ?? 0);
    if(state.survival)this.drawSurvivalObjective(state);
    for (const drop of state.drops ?? []) this.drawDrop(drop, state.tick ?? 0);
    this.stepAndDrawRagdolls(level);
    for (const fighter of Object.values(state.fighters)) {
      if (fighter.alive) this.drawFighter(fighter, state.tick ?? 0, level);
      else if (!this.ragdolls.has(fighter.id)) this.drawCorpse(fighter); // fallback if we missed the death event
    }
    this.drawBombCarrier(state);
    for (const p of state.projectiles ?? []) this.drawProjectile(p);
    this.drawEffects();
    if (this.debug) this.drawDebug(state);
    ctx.restore();

    // Screen space: HUD and banners are pinned to the view.
    this.drawHUD(state);
    if (getMode(state.modeId).saberThrow || state.survival || state.modeId === 'quickdraw') {
      this.drawPlayerMarkers(state);
      this.drawKillFeed(state);
    }
    if (level.arenaNotice && state.phase === 'playing') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = 'bold 22px system-ui';
      ctx.fillStyle = '#24120e';
      ctx.fillRect(STAGE.width / 2 - 220, 14, 440, 40);
      ctx.fillStyle = '#ffcf79';
      ctx.fillText(level.arenaNotice, STAGE.width / 2, 42);
      ctx.restore();
    }
    if (this.netDebug && this.netStats) this.drawNetStats();
    if (state.matchTimer != null && state.phase === 'playing') this.drawMatchClock(state);
    if (this.slowmo) {
      if (state.modeId === 'quickdraw') { ctx.fillStyle='rgba(135,83,24,0.2)';ctx.fillRect(0,0,STAGE.width,STAGE.height); }
      this.drawLetterbox();
      this.slowmo.frames -= 1;
      if (this.slowmo.frames <= 0) this.slowmo = null;
      return; // banners wait until the replay ends
    }
    if (state.phase === 'countdown') this.drawCountdown(state);
    if (state.modeId === 'quickdraw' && state.phase === 'playing' && state.tick - state.quickdraw?.drawTick < 45) {
      ctx.save();ctx.textAlign='center';ctx.font='bold 66px Georgia';ctx.fillStyle='#3d2012';ctx.strokeStyle='#ffe8ac';ctx.lineWidth=5;
      ctx.strokeText('DRAW!',STAGE.width/2,135);ctx.fillText('DRAW!',STAGE.width/2,135);ctx.restore();
    }
    if (state.survival) this.drawSurvivalStatus(state);
    if (state.phase === 'roundEnd') this.drawRoundBanner(state);
    if (state.phase === 'ended') this.drawWinner(state);
  }

  // Cinematic bars that slide in for the slow-motion replay.
  drawLetterbox() {
    const { ctx } = this;
    const t = Math.min(1, (SLOWMO_FRAMES - this.slowmo.frames) / 10);
    const bar = 70 * t;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, STAGE.width, bar);
    ctx.fillRect(0, STAGE.height - bar, STAGE.width, bar);
  }

  // In a team round, Light blades alternate blue/green and Dark blades are red.
  _updateBladeColors(state) {
    this._fighterColors.clear();
    for (const f of Object.values(state.fighters)) this._fighterColors.set(f.id, f.color);
    this._bladeColors.clear();
    if (!state.teamRound) return;
    const count = { light: 0, dark: 0 };
    for (const f of Object.values(state.fighters)) {
      const side = TEAM_COLORS[f.team];
      if (!side) continue;
      this._bladeColors.set(f.id, f.colorId ? f.color : side.blades[count[f.team]++ % side.blades.length]);
    }
  }

  // Parallax backdrop: a sky gradient plus star and silhouette layers that
  // track the camera at fractional factors for depth. Layers are generated
  // once per level from a seeded RNG so every client sees the same skyline.
  drawBackground(level) {
    const { ctx, camera } = this;
    const world = worldSize(level);

    const theme = level.theme ?? {};
    const [skyTop, skyBottom] = theme.sky ?? ['#1a1e2e', '#0f1119'];
    const sky = ctx.createLinearGradient(0, 0, 0, this.canvas.height);
    sky.addColorStop(0, skyTop);
    sky.addColorStop(1, skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    for (const sun of theme.suns ?? []) this.drawSun(sun);

    for (const layer of this._backgroundLayers(level)) {
      const f = layer.factor;
      // A layer at factor f follows camera position AND zoom at strength f,
      // pivoting on the world center so depth reads correctly while zooming.
      const z = 1 + (camera.zoom - 1) * f;
      const cx = world.width / 2 + (camera.x - world.width / 2) * f;
      const cy = world.height / 2 + (camera.y - world.height / 2) * f;
      ctx.save();
      ctx.translate(camera.viewW / 2, camera.viewH / 2);
      ctx.scale(z, z);
      ctx.translate(-cx, -cy);
      for (const s of layer.shapes) {
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.color;
        if (s.r) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(s.x, s.y, s.w, s.h);
        }
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (theme.clouds) this.drawCloudSea(theme.clouds);
    if (theme.snow) this.drawSnow();
    if (theme.particles) this.drawMotes(theme.particles);
  }

  // A soft bank of clouds along the bottom of the view, drifting sideways.
  drawCloudSea(color) {
    const { ctx } = this;
    const t = performance.now() / 1000;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = color;
    for (let row = 0; row < 3; row++) {
      ctx.globalAlpha = 0.35 + row * 0.2;
      const y = h - 70 + row * 34;
      const drift = (t * (8 + row * 6)) % 160;
      for (let x = -160; x < w + 160; x += 160) {
        ctx.beginPath();
        ctx.ellipse(x + drift + row * 50, y, 120, 46 - row * 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Slow floating motes (fireflies, crystal sparkles) that drift and pulse.
  drawMotes({ color = '#ffffff', count = 30, speed = 8, size = 2 }) {
    const { ctx } = this;
    const t = performance.now() / 1000;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    for (let i = 0; i < count; i++) {
      const seed = (i * 2654435761) >>> 0;
      const x = (seed % w) + Math.sin(t * 0.5 + i * 1.7) * 30;
      const y = (((seed >>> 4) % h) - t * speed * (0.5 + (i % 3) * 0.25) + h * 4) % h;
      ctx.globalAlpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2 + i));
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  // A sun with a soft halo, pinned to the view (it's too far away to parallax).
  drawSun({ x, y, r, color }) {
    const { ctx } = this;
    const cx = x * this.canvas.width;
    const cy = y * this.canvas.height;
    const halo = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 3.2);
    halo.addColorStop(0, color);
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Drifting snowflakes in screen space; positions come from a fixed seed
  // plus the clock, so there's nothing to simulate or sync.
  drawSnow() {
    const { ctx } = this;
    const t = performance.now() / 1000;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 90; i++) {
      const seed = (i * 2654435761) >>> 0;
      const speed = 30 + (seed % 50);
      const size = 1 + ((seed >>> 8) % 3);
      const x = ((seed % w) + Math.sin(t * 0.8 + i) * 18 + t * 12) % w;
      const y = (((seed >>> 4) % h) + t * speed) % h;
      ctx.globalAlpha = 0.45 + ((seed >>> 12) % 40) / 100;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // World-space radial light (a reactor core, a lava glow), behind the stage.
  drawGlows(level) {
    const { ctx } = this;
    for (const g of level.theme?.glows ?? []) {
      const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
      grad.addColorStop(0, g.color);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(g.x - g.r, g.y - g.r, g.r * 2, g.r * 2);
    }
  }

  _backgroundLayers(level) {
    const cacheKey = `${level.id}:${level.arenaSize ?? 'default'}`;
    let layers = this._bgCache.get(cacheKey);
    if (layers) return layers;

    const world = worldSize(level);
    const rng = mulberry32(hashString(level.id));
    const stars = [];
    const starCount = level.theme?.stars === false ? 0 : Math.round(40 * world.width / 1280);
    for (let i = 0; i < starCount; i++) {
      stars.push({
        x: -200 + rng() * (world.width + 400),
        y: -150 + rng() * world.height * 0.6,
        r: 0.8 + rng() * 1.4,
        alpha: 0.25 + rng() * 0.4,
        color: '#cdd3ea',
      });
    }
    const silhouettes = (count, minH, maxH, color, alpha) => {
      const shapes = [];
      for (let i = 0; i < count; i++) {
        const w = 80 + rng() * 180;
        const h = minH + rng() * (maxH - minH);
        shapes.push({
          x: -200 + rng() * (world.width + 400 - w),
          y: world.height - h,
          w,
          h: h + 500, // extend below the world so the camera never sees under them
          color,
          alpha,
        });
      }
      return shapes;
    };
    const far = Math.round(10 * world.width / 1280);
    const near = Math.round(6 * world.width / 1280);
    const haze = level.theme?.haze ?? '#12141d';
    layers = [
      { factor: 0.12, shapes: stars },
      { factor: 0.3, shapes: silhouettes(far, 120, 360, mixHex(level.accent, haze, 0.75), 1) },
      { factor: 0.55, shapes: silhouettes(near, 60, 220, mixHex(level.accent, haze, 0.55), 0.9) },
    ];
    this._bgCache.set(cacheKey, layers);
    return layers;
  }

  drawStage(level, tick = 0) {
    const { ctx } = this;
    if (level.id === 'frontier-express') this.drawTrain(tick);
    else if (level.tag === 'western') this.drawWesternTown();
    const edge = level.theme?.edge ?? '#565d7d';
    for (const s of level.solids) {
      if (s.crystal) continue;
      ctx.fillStyle = level.accent;
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.fillStyle = edge;
      ctx.fillRect(s.x, s.y, s.w, 6);
      if (s.motion) {
        ctx.fillStyle = '#9cecff';
        ctx.fillRect(s.x + 12, s.y + s.h - 7, s.w - 24, 3);
      }
    }
    for (const p of level.iceSurfaces ?? []) {
      ctx.fillStyle = '#90eaff';
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeStyle = '#e6fbff';
      ctx.lineWidth = 2;
      for (let x = p.x + 12; x < p.x + p.w - 12; x += 28) line(ctx, x, p.y + 2, x + 12, p.y + p.h - 1);
    }
    for (const p of level.arenaCrystals ?? []) {
      ctx.save();
      ctx.globalAlpha = p.remaining ? 0.15 : 0.85;
      ctx.fillStyle = '#ae8aff';
      ctx.strokeStyle = '#e1c8ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y + p.h);
      ctx.lineTo(p.x, p.y + 14);
      ctx.lineTo(p.x + p.w / 2, p.y);
      ctx.lineTo(p.x + p.w, p.y + 14);
      ctx.lineTo(p.x + p.w, p.y + p.h);
      ctx.closePath();ctx.fill();ctx.stroke();
      line(ctx, p.x + p.w / 2, p.y + 8, p.x + p.w / 2, p.y + p.h);
      ctx.restore();
    }
    for (const p of level.platforms) {
      if (p.kind) continue;
      ctx.fillStyle = edge;
      ctx.fillRect(p.x, p.y, p.w, p.h);
    }
    for (const p of level.arenaPlatforms ?? []) {
      ctx.save();
      if (p.kind === 'lift') {
        ctx.strokeStyle = '#49627b';
        ctx.lineWidth = 3;
        if (p.startX !== p.endX) {
          ctx.setLineDash([6, 6]);
          line(ctx, Math.min(p.startX, p.endX), p.y + 22, Math.max(p.startX, p.endX) + p.w, p.y + 22);
          ctx.setLineDash([]);
        } else for (const x of [p.x + 12, p.x + p.w - 12]) {
          line(ctx, x, Math.min(p.startY, p.endY) - 20, x, Math.max(p.startY, p.endY) + 30);
        }
        ctx.fillStyle = '#233c52';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#8ceaff';
        ctx.fillRect(p.x, p.y, p.w, 4);
      } else {
        const progress = p.load / BRIDGE_LOAD_FRAMES;
        ctx.globalAlpha = p.remaining ? 0.22 : 1;
        ctx.strokeStyle = '#bfa274';
        ctx.lineWidth = 2;
        line(ctx, p.x, p.y - 14, p.x + p.w, p.y - 14);
        if (!p.remaining) {
          ctx.fillStyle = progress > 0.65 ? '#ff745e' : progress > 0 ? '#ffc36d' : '#a98451';
          for (let x = p.x; x < p.x + p.w; x += 18) {
            ctx.fillRect(x, p.y, Math.min(15, p.x + p.w - x), p.h);
            if (progress > 0) {
              ctx.strokeStyle = '#38271c';
              line(ctx, x + 4, p.y, x + 9, p.y + p.h * progress);
            }
          }
        }
        ctx.globalAlpha = 1;
        if (p.load > 0 || p.remaining) {
          ctx.fillStyle = '#15202a';
          ctx.fillRect(p.x, p.y - 27, p.w, 4);
          ctx.fillStyle = p.remaining ? '#81dca0' : '#ffc36d';
          ctx.fillRect(p.x, p.y - 27, p.w * (p.remaining
            ? 1 - p.remaining / BRIDGE_REBUILD_FRAMES : 1 - progress), 4);
        }
      }
      ctx.restore();
    }
  }

  drawWesternTown() {
    const {ctx}=this;ctx.save();
    const buildings=[{x:140,y:420,w:300,name:'SALOON'},{x:540,y:420,w:260,name:'GENERAL STORE'},
      {x:870,y:330,w:240,name:'DUSTWATER BANK'},{x:1180,y:430,w:260,name:'SHERIFF'}];
    for(const b of buildings){
      ctx.fillStyle='#6b442b';ctx.fillRect(b.x,b.y,b.w,780-b.y);
      ctx.strokeStyle='#94613d';ctx.lineWidth=2;
      for(let y=b.y+14;y<780;y+=22)line(ctx,b.x,y,b.x+b.w,y);
      ctx.fillStyle='#b9824c';ctx.fillRect(b.x-8,b.y+20,b.w+16,48);
      ctx.fillStyle='#2b2018';ctx.font='bold 18px Georgia';ctx.textAlign='center';ctx.fillText(b.name,b.x+b.w/2,b.y+50);
      for(let x=b.x+28;x<b.x+b.w-30;x+=66){ctx.fillStyle='#f4cc7c';ctx.fillRect(x,b.y+100,30,45);ctx.strokeStyle='#3c291e';line(ctx,x+15,b.y+100,x+15,b.y+145);}
      ctx.fillStyle='#34251e';ctx.fillRect(b.x+b.w/2-23,700,46,80);
    }
    ctx.strokeStyle='#765233';ctx.lineWidth=10;
    for(const x of [1525,1655])line(ctx,x,290,x,780);
    ctx.lineWidth=5;line(ctx,1525,320,1655,710);line(ctx,1655,320,1525,710);
    ctx.fillStyle='#94704c';ctx.fillRect(1500,220,180,70);ctx.strokeStyle='#4f3929';ctx.lineWidth=4;
    for(const y of [225,250,280])line(ctx,1500,y,1680,y);
    ctx.fillStyle='#ffe4a1';ctx.font='bold 18px Georgia';ctx.fillText('WATER',1555,263);
    ctx.restore();
  }

  drawBarrels(level) {
    const {ctx}=this;ctx.save();
    for(const b of level.solids.filter(s=>s.cover==='barrel')) {
      ctx.fillStyle='#976132';ctx.beginPath();ctx.roundRect(b.x,b.y,b.w,b.h,9);ctx.fill();
      ctx.strokeStyle='#d39a57';ctx.lineWidth=2;
      for(let x=b.x+9;x<b.x+b.w;x+=10)line(ctx,x,b.y+3,x,b.y+b.h-2);
      ctx.fillStyle='#3d4248';ctx.fillRect(b.x,b.y+8,b.w,5);ctx.fillRect(b.x,b.y+b.h-12,b.w,5);
      ctx.strokeStyle='#513820';ctx.lineWidth=3;ctx.strokeRect(b.x+1,b.y+1,b.w-2,b.h-2);
    }
    ctx.restore();
  }

  drawTrainCover(level) {
    const {ctx}=this;ctx.save();
    for(const s of level.solids) {
      if(s.cover==='door') {
        ctx.fillStyle='#38251d';ctx.fillRect(s.x-3,s.y-4,s.w+6,s.h+4);
        ctx.fillStyle='#8d542e';ctx.fillRect(s.x,s.y,s.w,s.h);
        ctx.strokeStyle='#d4a164';ctx.lineWidth=2;
        ctx.strokeRect(s.x+5,s.y+7,s.w-10,38);ctx.strokeRect(s.x+5,s.y+55,s.w-10,s.h-63);
        ctx.fillStyle='#ffe2a0';ctx.beginPath();ctx.arc(s.x+s.w-6,s.y+51,3,0,Math.PI*2);ctx.fill();
      } else if(s.cover==='chimney') {
        ctx.fillStyle='#30393e';ctx.fillRect(s.x,s.y,s.w,s.h);
        ctx.fillStyle='#59676b';ctx.fillRect(s.x+5,s.y+4,6,s.h-4);
        ctx.fillStyle='#929997';ctx.fillRect(s.x,s.y+8,s.w,6);ctx.fillRect(s.x,s.y+s.h-12,s.w,6);
        ctx.fillStyle='#222b30';ctx.fillRect(s.x-5,s.y-5,s.w+10,9);
      }
    }
    ctx.restore();
  }

  drawTrain(tick) {
    const {ctx}=this;ctx.save();
    // The train is the collision reference frame; scenery streams past it.
    ctx.fillStyle='#a36c44';ctx.fillRect(-300,920,2840,160);
    ctx.strokeStyle='#423c36';ctx.lineWidth=8;line(ctx,-300,874,2540,874);line(ctx,-300,898,2540,898);
    ctx.fillStyle='#503b2c';
    for(let i=-3;i<40;i++){const x=i*80-(tick*9%80);ctx.fillRect(x,863,45,48);}
    for(let i=0;i<7;i++) {
      const x=((i*443-tick*3)%2900+2900)%2900-300;
      ctx.fillStyle='rgba(108,71,48,0.22)';ctx.beginPath();ctx.moveTo(x,740);ctx.lineTo(x+100,360+(i%3)*80);ctx.lineTo(x+220,740);ctx.fill();
    }
    const cars=[{x:80,roof:490,name:'FRONTIER EXPRESS'},{x:620,roof:510,name:'MAIL & PASSENGERS'},
      {x:1160,roof:470,name:'GOLD SHIPMENT'},{x:1700,roof:500,name:'LOCOMOTIVE'}];
    for(const [i,c] of cars.entries()){
      ctx.fillStyle=i===3?'#334246':'#6d3027';ctx.fillRect(c.x,c.roof+16,420,724-c.roof);
      ctx.fillStyle='#c49c56';ctx.fillRect(c.x,c.roof+28,420,6);ctx.fillRect(c.x,720,420,8);
      ctx.fillStyle='#263e46';for(let x=c.x+30;x<c.x+390;x+=75){ctx.fillRect(x,c.roof+70,45,64);ctx.strokeStyle='#b38c53';ctx.lineWidth=3;ctx.strokeRect(x,c.roof+70,45,64);}
      ctx.fillStyle='#ffdc8b';ctx.textAlign='center';ctx.font='bold 17px Georgia';ctx.fillText(c.name,c.x+210,c.roof+54);
      for(const x of [c.x+85,c.x+335]){
        ctx.save();ctx.translate(x,824);ctx.rotate(tick*0.12);ctx.fillStyle='#30343a';ctx.beginPath();ctx.arc(0,0,40,0,Math.PI*2);ctx.fill();
        ctx.strokeStyle='#a5a09a';ctx.lineWidth=4;ctx.stroke();for(let j=0;j<6;j++){ctx.rotate(Math.PI/3);line(ctx,0,0,32,0);}ctx.restore();
      }
      if(i<3){ctx.strokeStyle='#4d4943';ctx.lineWidth=12;line(ctx,c.x+420,787,c.x+540,787);}
    }
    for(let i=0;i<8;i++){
      const age=(tick+i*13)%110;ctx.fillStyle=`rgba(55,54,48,${0.28*(1-age/110)})`;
      ctx.beginPath();ctx.arc(2042-age*3,385-age*1.5,12+age*0.32,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }

  drawCowboyHat(color) {
    const { ctx } = this;
    ctx.fillStyle = '#59371f';ctx.fillRect(-17, -2, 34, 5);ctx.fillRect(-10, -12, 20, 11);
    ctx.fillStyle = color;ctx.fillRect(-10, -4, 20, 3);
  }

  drawWesternDetails(state) {
    const { ctx } = this;
    const fighters = Object.values(state.fighters);
    const topScore = Math.max(0, ...fighters.map(f => f.roundWins ?? 0));
    const leaders = topScore > 0 ? fighters.filter(f => f.roundWins === topScore) : [];
    // Tied leaders rotate together on every screen; nobody is singled out arbitrarily.
    const leader = leaders.length ? leaders[Math.floor(state.tick / 180) % leaders.length] : null;
    ctx.save();ctx.translate(1210, 596);
    ctx.fillStyle = '#352317';ctx.fillRect(-4, -4, 108, 126);
    ctx.fillStyle = '#ddbe80';ctx.fillRect(0, 0, 100, 118);
    ctx.textAlign = 'center';ctx.fillStyle = '#392519';ctx.font = 'bold 17px Georgia';ctx.fillText('WANTED', 50, 20);
    ctx.font = '10px Georgia';ctx.fillText(leaders.length > 1 ? 'JOINT LEADERS' : 'FASTEST IN TOWN', 50, 33);
    if (leader) {
      ctx.strokeStyle = leader.color;ctx.lineWidth = 4;
      ctx.beginPath();ctx.arc(50, 54, 8, 0, Math.PI * 2);ctx.stroke();line(ctx, 50, 62, 50, 78);
      ctx.save();ctx.translate(50, 44);this.drawCowboyHat(leader.color);ctx.restore();
      ctx.fillStyle = '#392519';ctx.font = 'bold 12px Georgia';
      ctx.fillText(leader.name || 'Cowboy', 50, 96, 90);
      ctx.font = '10px Georgia';ctx.fillText(`${topScore} ROUND${topScore === 1 ? '' : 'S'} WON`, 50, 110);
    } else {
      ctx.font = '30px Georgia';ctx.fillText('?', 50, 73);
      ctx.font = '11px Georgia';ctx.fillText('YOUR FACE HERE', 50, 102);
    }
    ctx.restore();
    // Tick-driven scenery is identical online, with no colliders or combat effects.
    const cycle = (state.tick + state.roundNumber * 137) % 900;
    if (cycle > 420) return;
    const x = -60 + cycle * 4.5;
    ctx.save();ctx.translate(x, 762 - Math.abs(Math.sin(cycle * 0.045)) * 7);
    ctx.rotate(cycle * 0.12);ctx.strokeStyle = '#a57c43';ctx.lineWidth = 2;ctx.globalAlpha = 0.8;
    for (let i = 0; i < 7; i++) {
      ctx.rotate(Math.PI / 7);ctx.beginPath();ctx.ellipse(0, 0, 19, 11, 0, 0, Math.PI * 2);ctx.stroke();
      line(ctx, -21, 3, 22, -4);
    }
    ctx.restore();
  }

  drawHazards(level, tick) {
    const { ctx } = this;
    for (const h of level.hazards ?? []) {
      if (h.type === 'saw') this.drawSaw(h, tick);
      else if (h.type === 'bounce') this.drawBouncePad(h, tick);
      else if (h.type === 'lava') this.drawLava(h, tick);
    }
  }

  // Molten pool: a hot gradient with a wavy, glowing surface and bubbles.
  drawLava(h, tick) {
    const { ctx } = this;
    if (h.peakY != null) {
      ctx.save();
      ctx.strokeStyle = h.warning ? '#ffdc8b' : 'rgba(255,150,80,0.35)';
      ctx.lineWidth = h.warning ? 3 : 1;
      ctx.setLineDash([12, 8]);
      line(ctx, h.x, h.peakY, h.x + h.w, h.peakY);
      ctx.restore();
    }
    const grad = ctx.createLinearGradient(0, h.y, 0, h.y + h.h);
    grad.addColorStop(0, '#ffb03a');
    grad.addColorStop(0.35, '#ff5a1f');
    grad.addColorStop(1, '#8a1405');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(h.x, h.y + h.h);
    for (let x = 0; x <= h.w; x += 16) {
      ctx.lineTo(h.x + x, h.y + Math.sin(x * 0.05 + tick * 0.08) * 4);
    }
    ctx.lineTo(h.x + h.w, h.y + h.h);
    ctx.closePath();
    ctx.fill();
    // Bubbles rising and popping along the surface.
    ctx.fillStyle = 'rgba(255, 220, 120, 0.8)';
    for (let i = 0; i < 6; i++) {
      const phase = (tick * 0.02 + i * 0.37) % 1;
      const bx = h.x + ((i * 97 + 23) % h.w);
      ctx.globalAlpha = 1 - phase;
      ctx.beginPath();
      ctx.arc(bx, h.y + 10 - phase * 14, 2 + phase * 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawSaw(h, tick) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate((tick * 0.3) % (Math.PI * 2));
    // Toothed disc.
    const teeth = 12;
    ctx.fillStyle = '#c2c7d6';
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.5) / teeth) * Math.PI * 2;
      ctx.lineTo(Math.cos(a0) * h.r, Math.sin(a0) * h.r);
      ctx.lineTo(Math.cos(a1) * (h.r + 6), Math.sin(a1) * (h.r + 6));
    }
    ctx.closePath();
    ctx.fill();
    // Hub.
    ctx.fillStyle = '#7c8298';
    ctx.beginPath();
    ctx.arc(0, 0, h.r * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4b5064';
    ctx.beginPath();
    ctx.arc(0, 0, h.r * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBouncePad(h, tick) {
    const { ctx } = this;
    if (h.boosted) {
      ctx.fillStyle = 'rgba(110,235,255,0.22)';
      ctx.fillRect(h.x, h.y - 50, h.w, 50);
    }
    // Springy pad sitting on its surface, top at h.y; gentle idle pulse.
    const pulse = Math.sin(tick * 0.12) * 1.5;
    const top = h.y - 4 - pulse;
    ctx.fillStyle = '#2b3350';
    ctx.fillRect(h.x, h.y - 2, h.w, h.h + 6);           // base
    ctx.fillStyle = h.boosted ? '#7deaff' : '#ffb347';
    ctx.beginPath();
    ctx.roundRect(h.x, top, h.w, 10, 5);                // bouncy top
    ctx.fill();
    // Up-chevrons hint at the launch.
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 2;
    const cx = h.x + h.w / 2;
    ctx.beginPath();
    ctx.moveTo(cx - 8, top + 6);
    ctx.lineTo(cx, top + 1);
    ctx.lineTo(cx + 8, top + 6);
    ctx.stroke();
  }

  // --- Stick figures -------------------------------------------------------

  drawForceBurst({ x, y, age }) {
    const t = age / 18;
    if (t >= 1) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const p = Math.max(0, t - i * 0.16);
      const r = 7 + 49 * (1 - (1 - p) ** 3);
      ctx.globalAlpha = (1 - t) ** 2;
      ctx.strokeStyle = i ? '#efffff' : '#67dfff';
      ctx.lineWidth = (i ? 2 : 4) * (1 - t);
      ctx.beginPath();
      ctx.ellipse(0, p * 22, r, r * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    for (let i = -4; i <= 4; i++) {
      const dx = i * 10, dy = 54 - Math.abs(i) * 6;
      line(ctx, dx * t, dy * t, dx * (t + 0.23), dy * (t + 0.23));
    }
    ctx.restore();
  }

  drawFighter(f, tick, level) {
    const { ctx } = this;

    // Spawn protection reads as a flicker.
    if ((f.invulnFrames ?? 0) > 0) ctx.globalAlpha = tick % 8 < 4 ? 0.35 : 0.8;

    // Laser sight is drawn in world space, under the figure, before any squash.
    if (f.weaponId === 'sniper' && level) this.drawLaserSight(f, level);

    // Squash & stretch: airborne stretch along vertical speed, plus a squash
    // pulse on landing. Volume-preserving scale around the feet.
    const onGround = f.onGround ?? true;
    const vy = f.vy ?? 0;
    const st = this._figState.get(f.id) ?? { wasAir: false, squash: 0 };
    if (st.wasAir && onGround) {
      st.squash = 1;
      this.effects.push({ type: 'dust', x: f.x, y: f.y + FOOT_Y, dir: 0, age: 0, life: 12 });
    }
    st.wasAir = !onGround;
    st.squash = st.squash > 0.02 ? st.squash * 0.8 : 0;
    this._figState.set(f.id, st);

    const flip = !onGround && f.flip;
    if (flip) this.drawForceBurst(flip);
    const p = flip ? flip.age / FLIP_FRAMES : 0;
    const tuck = Math.sin(Math.PI * p) ** 2;
    const rotation = flip ? flip.dir * Math.PI * 2 * p * p * (3 - 2 * p) : 0;
    let sxScale = 1, syScale = 1;
    if (st.squash > 0) {
      syScale = 1 - 0.28 * st.squash;
      sxScale = 1 + 0.28 * st.squash;
    } else if (!onGround) {
      const stretch = Math.min(0.3, Math.abs(vy) / 26);
      syScale = 1 + stretch;
      sxScale = 1 - stretch * 0.6;
    }

    ctx.save();
    ctx.translate(f.x, f.y);
    if (flip) {
      ctx.rotate(rotation);
      ctx.scale(1, 1 - 0.24 * tuck);
    } else if (sxScale !== 1 || syScale !== 1) {
      ctx.translate(0, FOOT_Y);
      ctx.scale(sxScale, syScale);
      ctx.translate(0, -FOOT_Y);
    }
    ctx.strokeStyle = f.color;
    ctx.fillStyle = f.color;

    ctx.lineWidth = 4;
    ctx.lineCap = 'round';

    if ((f.rollFrames ?? 0) > 0) {
      ctx.save();ctx.translate(0,18);ctx.rotate(f.dashDir*(1-f.rollFrames/QUICKDRAW.rollFrames)*Math.PI*2);
      ctx.beginPath();ctx.arc(0,0,10,0,Math.PI*1.7);ctx.stroke();
      line(ctx,-7,5,7,5);line(ctx,7,5,3,-6);ctx.beginPath();ctx.arc(-6,-4,6,0,Math.PI*2);ctx.fill();ctx.restore();
    } else if (f.crouching || ((f.emoteFrames ?? 0) > 0 && onGround && !f.flinchFrames && !f.swingFrames && !f.blocking)) {
      // Repeated squats: the head and shoulders drop straight down while
      // the knees bend outward and both feet stay planted.
      // Drive motion from the advancing game clock, not the remaining emote
      // timer: prediction rebases can restart that timer at its first pose.
      const progress = (tick % EMOTE_FRAMES) / EMOTE_FRAMES;
      const crouch = f.crouching ? 1 : (1 - Math.cos(progress * Math.PI * 6)) / 2;
      const shoulderY = NECK_Y + crouch * 28;
      const hipY = HIP_Y + crouch * 12;
      for (const side of [-1, 1]) {
        const footX = side * 10;
        const kneeX = side * (6 + crouch * 14);
        const kneeY = FOOT_Y - 9 + crouch * 4;
        line(ctx, 0, hipY, kneeX, kneeY);
        line(ctx, kneeX, kneeY, footX, FOOT_Y);
        if (!f.crouching) {
          line(ctx, 0, shoulderY, side * 13, shoulderY + 10);
          line(ctx, side * 13, shoulderY + 10, side * 8, hipY - 2);
        }
      }
      line(ctx, 0, shoulderY, 0, hipY);
      ctx.beginPath();
      ctx.arc(0, f.crouching ? 7 : -26 + crouch * 28, HEAD_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#14151a';
      ctx.beginPath();ctx.arc(f.facing * 4, f.crouching ? 5 : -28 + crouch * 28, 2, 0, Math.PI * 2);ctx.fill();
      if(f.crouching){ctx.save();ctx.translate(0,28);this.drawArmsWithGun(f,Math.atan2(f.aimY,f.aimX));ctx.restore();}
    } else {
      // Legs swing with horizontal speed; planted when still.
      const speed = Math.min(1, Math.abs(f.vx ?? 0) / 5);
      const phase = Math.sin(tick * 0.35) * speed;
      for (const side of [-1, 1]) {
        const footX = side * (6 + 8 * phase);
        if (!flip) {
          line(ctx, 0, HIP_Y, footX, FOOT_Y);
          continue;
        }
        const kneeX = footX * 0.5 * (1 - tuck) + flip.dir * (13 + side * 4) * tuck;
        const kneeY = (HIP_Y + FOOT_Y) / 2 - (16 + side * 3) * tuck;
        line(ctx, 0, HIP_Y, kneeX, kneeY);
        line(ctx, kneeX, kneeY, footX * (1 - tuck) - flip.dir * 3 * tuck, FOOT_Y - (12 + side * 3) * tuck);
      }

      // Torso.
      line(ctx, 0, NECK_Y, 0, HIP_Y);

      const staff = hasStaff(f) && f.weaponId === 'saber';
      if (!staff) this.drawHead(f);

      if (f.isNpc) {
        // Masks, scarf and helmet distinguish roles beyond enemy colors.
        ctx.fillStyle = '#222432';ctx.fillRect(-8, -29, 16, 5);
        ctx.fillStyle = '#ffffff';ctx.fillRect(f.facing * 3, -28, 3, 2);
        ctx.fillStyle = f.color;
        if (f.npcType === 'flanker') {
          ctx.beginPath();ctx.moveTo(-f.facing * 6, -16);ctx.lineTo(-f.facing * 23, -8);ctx.lineTo(-f.facing * 8, -10);ctx.fill();
        }
        if (f.npcType === 'guard' || f.npcType === 'elite') {
          ctx.fillRect(-11, -37, 22, 6);ctx.fillRect(-12, -32, 4, 16);ctx.fillRect(8, -32, 4, 16);
        }
      }
      // Arms + weapon along the aim direction.
      const angle = Math.atan2(f.aimY ?? 0, f.aimX ?? f.facing);
      if (f.weaponId) {
        // Keep active attacks and guards aligned with their world-space aim.
        if (flip && (f.swingFrames || f.blocking)) {
          ctx.save();
          ctx.translate(0, NECK_Y);
          ctx.scale(1, 1 / (1 - 0.24 * tuck));
          ctx.rotate(-rotation);
          ctx.translate(0, -NECK_Y);
          this.drawArmsWithGun(f, angle);
          ctx.restore();
        } else {
          this.drawArmsWithGun(f, angle);
        }
      } else {
        // Unarmed: one arm forward, one relaxed.
        line(ctx, 0, NECK_Y, Math.cos(angle) * 16, NECK_Y + Math.sin(angle) * 16);
        line(ctx, 0, NECK_Y, -f.facing * 8, NECK_Y + 14);
      }
      // Keep the face readable as the rear blade passes behind it.
      if (staff) this.drawHead(f);
    }

    ctx.restore();

    // HP bar + name above the head.
    if (f.weaponId === 'revolver') {
      ctx.save();ctx.translate(f.x,f.y-35+(f.crouching?34:f.rollFrames>0?32:0));ctx.fillStyle='#59371f';
      if (!f.hatOff && !f.rollFrames) this.drawCowboyHat(f.color);
      if(f.hatFrames>0){const angle=f.facing>0?0:Math.PI;ctx.strokeStyle='#ffe3a0';ctx.lineWidth=4;ctx.beginPath();ctx.arc(0,25,36,angle-1.2,angle+1.2);ctx.stroke();}
      ctx.restore();
    }
    if (f.forceFrames > 0 && f.masterClassId) {
      const power = masterClass(f.masterClassId).force;
      const angle = Math.atan2(f.forceAimY ?? 0, f.forceAimX ?? f.facing);
      ctx.save();ctx.strokeStyle = '#a4eaff';ctx.lineWidth = 2;
      ctx.beginPath();ctx.arc(f.x, f.y, 24 + (1 - f.forceFrames / power.windup) * 15, 0, Math.PI * 2);ctx.stroke();
      line(ctx, f.x, f.y, f.x + Math.cos(angle) * 55, f.y + Math.sin(angle) * 55);ctx.restore();
    }
    if (f.masterClassId && ((f.masterClassId === 'sentinel' && f.blocking) || f.riposteFrames > 0)) {
      ctx.save();ctx.strokeStyle = f.riposteFrames > 0 ? '#ffe780' : '#a1e7ff';ctx.lineWidth = 3;
      ctx.beginPath();
      const spin = f.masterClassId === 'sentinel';
      const angle = spin ? tick * 0.4 : (f.facing > 0 ? 0 : Math.PI);
      ctx.arc(f.x, f.y, 42, angle - (spin ? 2.5 : 1), angle + (spin ? 2.5 : 1));ctx.stroke();ctx.restore();
    }
    const barW = 44;
    const top = f.y - FIGHTER_HURTBOX.h / 2;
    ctx.fillStyle = 'rgba(10,12,20,0.7)';
    ctx.fillRect(f.x - barW / 2, top - 18, barW, 6);
    ctx.fillStyle = hpColor(f.hp / (f.maxHp ?? MAX_HP) * MAX_HP);
    ctx.fillRect(f.x - barW / 2, top - 18, barW * Math.max(0, f.hp) / (f.maxHp ?? MAX_HP), 6);
    ctx.fillStyle = f.color;
    ctx.font = 'bold 11px system-ui';
    ctx.textAlign = 'center';
    if (f.isMaster) ctx.fillStyle = '#ffda70';
    ctx.fillText(f.masterClassId ? `${masterClass(f.masterClassId).name} · ${f.name}` : f.isMaster ? '★ MASTER · ' + f.name : f.name, f.x, top - 24);
    if (f.weaponId === 'saber' || f.weaponId === 'katana' || f.saberOut) {
      const slots = saberCapacity(f);
      const pitch = 40 / slots;
      for (let i = 0; i < slots; i++) {
        if (f.weaponId === 'katana') break;
        ctx.fillStyle = i < f.throwsLeft ? '#91eeff' : '#344052';
        ctx.fillRect(f.x - 19 + i * pitch, top - 10, pitch - 2, 3);
      }
      const ready = !f.saberOut && !f.blockCooldown && !f.blockNeedsRelease;
      const ratio = f.blocking ? 1 - (f.blockFrames ?? 0) / BLOCK_MAX_FRAMES
        : f.saberOut ? 0 : ready ? 1 : 1 - f.blockCooldown / BLOCK_BREAK_COOLDOWN;
      ctx.fillStyle = '#24313e';
      ctx.fillRect(f.x - 22, top - 4, 44, 4);
      ctx.fillStyle = !ready ? '#ff8b7d' : ratio < 0.25 ? '#ffcc71' : '#8fe9ff';
      ctx.fillRect(f.x - 22, top - 4, 44 * Math.max(0, Math.min(1, ratio)), 4);
    }
    if (f.isNpc && (f.attackWindup > 0 || f.spawnFrames > 0)) {
      ctx.save();ctx.fillStyle = f.spawnFrames > 0 ? '#bdeaff' : '#ffb76d';
      ctx.font = 'bold 13px system-ui';
      const warning=f.npcType==='trooper'?'AIMING':['guard','elite','commander'].includes(f.npcType)?'HEAVY · BLOCK / DODGE':'! STRIKE';
      ctx.fillText(f.spawnFrames > 0 ? 'INCOMING' : warning, f.x, top - 43);
      ctx.strokeStyle = ctx.fillStyle;ctx.lineWidth = 2;
      ctx.beginPath();ctx.arc(f.x, f.y, 38, 0, Math.PI * 2);ctx.stroke();
      if(f.npcType==='trooper'&&!f.spawnFrames)line(ctx,f.x,f.y-14,f.x+(f.attackAim??f.facing)*100,f.y-14+(f.attackAimY??0)*100);
      ctx.restore();
    }
    if (f.staggerFrames > 0) {
      ctx.save();
      ctx.fillStyle = '#ffdb69';
      ctx.font = 'bold 13px system-ui';
      ctx.shadowColor = '#241600';
      ctx.shadowBlur = 4;
      ctx.fillText('✦ STAGGER ✦', f.x, top - 43 + 2 * Math.sin(f.staggerFrames));
      ctx.restore();
    }
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  // Hot potato: the ticking bomb above the carrier plus an urgency ring whose
  // pulse speeds up as the fuse runs down.
  drawBombCarrier(state) {
    const bomb = state.bomb;
    if (!bomb) return;
    const carrier = state.fighters[bomb.carrierId];
    if (!carrier || !carrier.alive) return;
    const { ctx } = this;
    const tick = state.tick ?? 0;
    const seconds = Math.ceil(Math.max(0, bomb.fuse) / TICK_RATE);
    const urgency = clampNum(1 - bomb.fuse / 600, 0, 1);
    const pulse = 0.5 + 0.5 * Math.sin(tick * (0.15 + urgency * 0.4));

    // Ring around the carrier.
    ctx.strokeStyle = `rgba(255, 80, 60, ${0.35 + 0.45 * pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(carrier.x, carrier.y, 46 + pulse * 6, 0, Math.PI * 2);
    ctx.stroke();

    // Bomb over the head with the fuse countdown.
    const by = carrier.y - FIGHTER_HURTBOX.h / 2 - 44;
    ctx.fillStyle = '#1b1d26';
    ctx.beginPath();
    ctx.arc(carrier.x, by, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffb347';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(carrier.x + 4, by - 7);
    ctx.lineTo(carrier.x + 9, by - 13);
    ctx.stroke();
    ctx.fillStyle = pulse > 0.6 ? '#ffd24d' : '#ff6b4d'; // spark flicker
    ctx.beginPath();
    ctx.arc(carrier.x + 9, by - 13, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(String(seconds), carrier.x, by - 20);
    ctx.textAlign = 'left';
  }

  drawHead(f) {
    const { ctx } = this;
    // Head (filled, with a face dot so facing reads even unarmed).
    const headY = NECK_Y - HEAD_R + 1;
    ctx.beginPath();
    ctx.arc(0, headY - HEAD_R + 4, HEAD_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#14151a';
    ctx.beginPath();
    ctx.arc(f.facing * 4, headY - HEAD_R + 2, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = f.color;
  }

  drawMasterSaber(f, aim, color, duration) {
    const { ctx } = this;
    const face = f.facing || 1;
    // A symmetric staff finishes a half-turn in the same pose it started in.
    const t = f.swingFrames > 0 ? 1 - f.swingFrames / duration : 0;
    const ease = t * t * (3 - 2 * t);
    const reach = Math.sin(Math.PI * ease);
    const tilt = Math.sin(aim);
    const angle = f.masterClassId === 'sentinel' && f.blocking ? (f.blockFrames ?? 0) * 0.45
      : f.blocking ? face * -1.43
      : face * (-1.36 + tilt * 0.38 + Math.PI * ease);
    const x = face * (18 + 4 * reach);
    const y = NECK_Y + 8 + (f.blocking ? 0 : tilt * 10);
    const grip = 4 * Math.cos(Math.PI * ease);
    // Both arms end on the rotating grip. The hands exchange ends as it turns.
    for (const side of [-1, 1]) {
      const elbowX = face * (6 + side * 3);
      const elbowY = NECK_Y + 10 + side * 3 + (y - NECK_Y - 8) * 0.5;
      line(ctx, 0, NECK_Y, elbowX, elbowY);
      line(ctx, elbowX, elbowY, x + side * grip * Math.cos(angle), y + side * grip * Math.sin(angle));
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    drawStaffTrails(ctx, color, face * reach * 0.84);
    ctx.translate(-4, 0);
    drawGunShape(ctx, 'saber', color, true);
    ctx.restore();
  }

  drawArmsWithGun(f, angle) {
    const { ctx } = this;
    const weapon = WEAPONS[f.weaponId];
    const hx = Math.cos(angle);
    const hy = Math.sin(angle);
    const bladeColor = this._bladeColors.get(f.id) ?? f.color;
    if (hasStaff(f) && weapon.id === 'saber') {
      this.drawMasterSaber(f, angle, bladeColor, weapon.swingFrames);
    } else if (f.masterClassId === 'twinblade' && weapon.id === 'saber') {
      // Separate hilts and arms make this distinct from the double-ended staff.
      for (const side of f.splitSaberOut ? [1] : [-1, 1]) {
        const swing = f.swingFrames > 0 ? (1 - f.swingFrames / weapon.swingFrames) * 2 - 1 : -0.5;
        const tilt = f.blocking ? -Math.PI / 2 : angle + swing + side * 0.55;
        const x = f.facing * (16 + side * 5), y = NECK_Y + 9 + side * 7;
        line(ctx, 0, NECK_Y, x, y);
        ctx.save();ctx.translate(x, y);ctx.rotate(tilt);drawGunShape(ctx, 'saber', bladeColor);ctx.restore();
      }
    } else {
      // Both hands grip toward the gun.
      line(ctx, 0, NECK_Y, hx * 14, NECK_Y + hy * 14 + 2);
      line(ctx, 0, NECK_Y, hx * 18, NECK_Y + hy * 18);

      // Melee blades sweep across the aim while a swing is active, and rest in
      // a raised guard otherwise.
      let weaponAngle = angle;
      if (weapon.melee) {
        if (f.blocking) {
          weaponAngle = -Math.PI / 2 + 0.35 * (f.facing ?? 1); // guard: blade up, tipped forward
        } else if ((f.swingFrames ?? 0) > 0) {
          const p = 1 - f.swingFrames / weapon.swingFrames; // 0 → 1 over the swing
          weaponAngle = angle + (-1.1 + 2.2 * p);
        } else {
          weaponAngle = angle - 0.5; // resting guard, blade up
        }
      }

      ctx.save();
      ctx.translate(hx * 10, NECK_Y + hy * 10);
      ctx.rotate(weaponAngle);
      drawGunShape(ctx, weapon.id, bladeColor);
      ctx.restore();
    }

    // Raised guard: a glowing arc on the side the fighter faces.
    if (weapon.melee && f.blocking) {
      const face = f.facing ?? 1;
      const pulse = 0.75 + 0.2 * Math.sin(performance.now() / 70);
      ctx.save();
      ctx.strokeStyle = bladeColor;
      ctx.shadowColor = bladeColor;
      ctx.shadowBlur = 14;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 5;
      ctx.beginPath();
      const mid = face > 0 ? 0 : Math.PI;
      ctx.arc(face * 4, -4, 36, mid - 1.0, mid + 1.0);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff'; // white-hot core, like the blade
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // Sniper laser: a line from the muzzle along the aim, raycast to the first
  // solid surface, brightening/thickening as the shot charges.
  drawLaserSight(f, level) {
    const { ctx } = this;
    const weapon = WEAPONS.sniper;
    const ax = f.aimX ?? f.facing ?? 1;
    const ay = f.aimY ?? 0;
    const len = Math.hypot(ax, ay) || 1;
    const dx = ax / len;
    const dy = ay / len;
    const ox = f.x + dx * weapon.barrel;
    const oy = f.y + GUN_MOUNT_Y + dy * weapon.barrel;

    const maxDist = 2600;
    const step = 10;
    let dist = maxDist;
    for (let d = step; d <= maxDist; d += step) {
      const px = ox + dx * d;
      const py = oy + dy * d;
      const inRect = (r) => px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h;
      if (level.solids.some(inRect)) { dist = d; break; }
    }

    const charge = Math.min(1, (f.chargeFrames ?? 0) / weapon.chargeFrames);
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.5 * charge;
    ctx.strokeStyle = charge >= 0.99 ? '#ff5a4d' : '#ff8a7a';
    ctx.lineWidth = 1 + 2 * charge;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + dx * dist, oy + dy * dist);
    ctx.stroke();
    // Charge glow at the muzzle.
    if (charge > 0) {
      ctx.globalAlpha = charge;
      ctx.fillStyle = '#ffd24d';
      ctx.beginPath();
      ctx.arc(ox, oy, 2 + 5 * charge, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  spawnBlood(x, y, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 1 + Math.random() * 3.5;
      this.effects.push({
        type: 'blood', x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.5,
        age: 0, life: 22 + Math.random() * 14,
      });
    }
  }

  // Client-side corpse physics: fly from the killing blow, tumble, land on the
  // level's solids, slide to rest, then fade. Purely cosmetic.
  stepAndDrawRagdolls(level) {
    const ts = this.timeScale;
    for (const [id, r] of this.ragdolls) {
      r.age += ts;
      if (r.age > RAGDOLL_LIFE) { this.ragdolls.delete(id); continue; }

      if (!r.settled) {
        if (r.energized && r.age < SABER_DEATH.trailFrames) {
          r.trail.push({ x: r.x, y: r.y, angle: r.angle });
          if (r.trail.length > 6) r.trail.shift();
        } else r.trail.shift();
        r.vy = Math.min(r.vy + RAGDOLL_GRAVITY * ts, 18);
        r.x += r.vx * ts;
        r.y += r.vy * ts;
        r.angle += r.angVel * ts;

        // Rest on the first solid whose top the corpse crosses while falling.
        const foot = r.y + 24;
        for (const s of level.solids) {
          if (r.x > s.x && r.x < s.x + s.w && foot >= s.y && foot - r.vy * ts <= s.y + 2 && r.vy >= 0) {
            r.y = s.y - 24;
            if (r.energized && !r.bounced && r.vy > 3) {
              r.vy *= -SABER_DEATH.bounce;
              r.bounced = true;
              this.effects.push({ type: 'dust', x: r.x, y: s.y - 12, dir: Math.sign(r.vx), age: 0, life: 14 });
            } else r.vy = 0;
            r.vx *= RAGDOLL_FRICTION;
            r.angVel *= 0.5;
            if (Math.abs(r.vx) < 0.2) { r.vx = 0; r.settled = true; r.angle = Math.PI / 2 * Math.sign(r.angle || 1); }
            break;
          }
        }
      }

      for (let i = 0; i < r.trail.length; i++) {
        this.drawRagdoll({ ...r, ...r.trail[i], opacity: (i + 1) / r.trail.length * 0.18, ghost: true });
      }
      this.drawRagdoll(r);
    }
  }

  drawRagdoll(r) {
    const { ctx } = this;
    const fade = r.age > RAGDOLL_LIFE - 40 ? (RAGDOLL_LIFE - r.age) / 40 : 1;
    ctx.save();
    ctx.globalAlpha = (r.opacity ?? 0.85) * fade;
    if (r.energized && r.age < SABER_DEATH.trailFrames) {
      ctx.shadowColor = r.color;
      ctx.shadowBlur = r.ghost ? 12 : 5;
    }
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);
    ctx.strokeStyle = r.color;
    ctx.fillStyle = r.color;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    line(ctx, 0, -18, 0, 10);       // torso
    line(ctx, 0, 10, -8, 26);       // legs, splayed
    line(ctx, 0, 10, 9, 24);
    line(ctx, 0, -14, -11, -4);     // arms, limp
    line(ctx, 0, -14, 10, -8);
    ctx.beginPath();
    ctx.arc(0, -26, HEAD_R - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawCorpse(f) {
    // Fallen stick figure where they died, faded. Off-view corpses are
    // clipped by the canvas, so no bounds guard is needed.
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.translate(f.x, f.y + FIGHTER_HURTBOX.h / 2 - 6);
    ctx.rotate(Math.PI / 2 * (f.facing || 1));
    ctx.strokeStyle = f.color;
    ctx.fillStyle = f.color;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    line(ctx, 0, -20, 0, 8);          // torso
    line(ctx, 0, 8, -7, 26);          // legs
    line(ctx, 0, 8, 7, 24);
    line(ctx, 0, -16, -9, -2);        // arms
    line(ctx, 0, -16, 9, -4);
    ctx.beginPath();
    ctx.arc(0, -26, HEAD_R - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --- Weapons on the map ------------------------------------------------------

  drawDrop(drop, tick) {
    const { ctx } = this;
    ctx.save();
    // Gentle bob + glow so drops read as pickups.
    const bob = drop.landed ? Math.sin(tick * 0.1) * 2 : 0;
    ctx.translate(drop.x, drop.y + bob);
    ctx.shadowColor = '#ffd24d';
    ctx.shadowBlur = 12;
    ctx.strokeStyle = '#e8e8ec';
    ctx.fillStyle = '#e8e8ec';
    ctx.lineWidth = 3;
    drawGunShape(ctx, drop.weaponId);
    ctx.restore();

    if (!drop.landed) {
      // Little chute line while falling.
      ctx.strokeStyle = 'rgba(232,232,236,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(drop.x, drop.y - 18, 12, Math.PI, 0);
      ctx.stroke();
    }
  }

  drawProjectile(p) {
    const { ctx } = this;
    const weapon = WEAPONS[p.weaponId];
    if (p.kind === 'saber') {
      // A spinning saber, glowing in its owner's blade color.
      const color = this._bladeColors.get(p.ownerId) ?? this._fighterColors.get(p.ownerId) ?? '#ffffff';
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin ?? 0);
      if (p.doubleBlade) drawStaffTrails(ctx, color, 0.62);
      ctx.translate(p.doubleBlade ? -4 : -28, 0);
      drawGunShape(ctx, 'saber', color, p.doubleBlade);
      ctx.restore();
      return;
    }
    if (p.kind === 'thrown') {
      // A tumbling gun.
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin ?? 0);
      ctx.strokeStyle = '#e8e8ec';
      ctx.fillStyle = '#e8e8ec';
      ctx.lineWidth = 3;
      ctx.translate(-8, 0);
      drawGunShape(ctx, p.weaponId);
      ctx.restore();
      return;
    }
    if (p.weaponId === 'grenade') {
      // Lobbed bomb: dark orb + lit fuse spark.
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = '#2c2f3a';
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd24d';
      ctx.beginPath();
      ctx.arc(3, -6, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (weapon.explosive) {
      // Rocket: fat body + flame.
      const angle = Math.atan2(p.vy, p.vx);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(angle);
      ctx.fillStyle = '#c8ccdd';
      ctx.fillRect(-8, -3, 14, 6);
      ctx.fillStyle = '#ff9040';
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.lineTo(-15 - Math.random() * 4, -2);
      ctx.lineTo(-15 - Math.random() * 4, 2);
      ctx.fill();
      ctx.restore();
    } else {
      // Bullet: short tracer along the velocity.
      const len = ['blaster','survivalBlaster'].includes(p.weaponId) ? 28 : p.weaponId === 'revolver' ? 22 : Math.min(10, Math.hypot(p.vx, p.vy));
      const nx = p.vx / (Math.hypot(p.vx, p.vy) || 1);
      const ny = p.vy / (Math.hypot(p.vx, p.vy) || 1);
      ctx.strokeStyle = ['blaster','survivalBlaster'].includes(p.weaponId) ? this._bladeColors.get(p.ownerId) ?? this._fighterColors.get(p.ownerId) ?? '#65f5ff' : p.weaponId === 'revolver' ? this._fighterColors.get(p.ownerId) ?? '#ffe08a' : '#ffe08a';
      if (['blaster','survivalBlaster'].includes(p.weaponId)) { ctx.shadowColor=ctx.strokeStyle;ctx.shadowBlur=12; }
      ctx.lineWidth = p.weaponId === 'revolver' ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(p.x - nx * len, p.y - ny * len);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      if (p.weaponId === 'revolver') {ctx.fillStyle='#fff6d5';ctx.beginPath();ctx.arc(p.x,p.y,2,0,Math.PI*2);ctx.fill();}
      ctx.shadowBlur = 0;
    }
  }

  // --- Effects -------------------------------------------------------------------

  drawEffects() {
    const { ctx } = this;
    this.effects = this.effects.filter((e) => e.age <= e.life);
    for (const e of this.effects) {
      const t = e.age / e.life;
      switch (e.type) {
        case 'flyingHat': {
          ctx.save();ctx.globalAlpha = Math.min(1, (1 - t) * 4);
          ctx.translate(e.x + e.dir * e.age * 2.8, e.y - e.age * 3 + e.age * e.age * 0.065);
          ctx.rotate(e.dir * e.age * 0.13);this.drawCowboyHat(e.color);ctx.restore();break;
        }
        case 'forceWave': {
          ctx.save();ctx.globalAlpha = 1 - t;ctx.strokeStyle = '#a4eaff';ctx.lineWidth = 4 * (1 - t) + 1;
          const radius = Math.max(4, e.radius * (e.power === 'pull' ? 1 - t : t));
          const angle = Math.atan2(e.aimY, e.aimX);
          ctx.beginPath();
          if (e.power === 'leap') ctx.ellipse(e.x, e.y + 24, radius, radius * 0.25, 0, 0, Math.PI * 2);
          else ctx.arc(e.x, e.y, radius, angle - 1.1, angle + 1.1);
          ctx.stroke();ctx.restore();break;
        }
        case 'saberDeath': {
          ctx.save();
          ctx.globalAlpha = (1 - t) ** 2;
          ctx.strokeStyle = e.color;
          ctx.shadowColor = e.color;
          ctx.shadowBlur = 14;
          ctx.lineWidth = 5 * (1 - t) + 1;
          const radius = 8 + SABER_DEATH.radius * t;
          ctx.beginPath();
          ctx.ellipse(e.x, e.y, radius, radius * 0.48, -0.3, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          for (let i = 0; i < SABER_DEATH.sparks; i++) {
            const a = i / SABER_DEATH.sparks * Math.PI * 2;
            const d = radius * (i % 2 ? 1 : 0.7);
            line(ctx, e.x + Math.cos(a) * d, e.y + Math.sin(a) * d,
              e.x + Math.cos(a) * (d + 16 * (1 - t)), e.y + Math.sin(a) * (d + 16 * (1 - t)));
          }
          ctx.restore();
          break;
        }
        case 'combatCue': {
          ctx.save();
          ctx.globalAlpha = 1 - t;
          ctx.font = 'bold 15px system-ui';
          ctx.textAlign = 'center';
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#10131f';
          ctx.strokeText(e.text, e.x, e.y - 20 * t);
          ctx.fillStyle = e.color;
          ctx.fillText(e.text, e.x, e.y - 20 * t);
          ctx.restore();
          break;
        }
        case 'muzzle': {
          const r = (e.big ? 11 : 6) * (1 - t) + 2;
          ctx.fillStyle = `rgba(255, 220, 120, ${1 - t})`;
          ctx.beginPath();
          ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
          ctx.fill();
          // Spark spokes for extra snap (bigger on a charged shot).
          ctx.strokeStyle = `rgba(255, 240, 190, ${(1 - t) * 0.8})`;
          ctx.lineWidth = 1.5;
          const spokes = e.big ? 6 : 4;
          for (let i = 0; i < spokes; i++) {
            const a = (i / spokes) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(e.x + Math.cos(a) * r, e.y + Math.sin(a) * r);
            ctx.lineTo(e.x + Math.cos(a) * (r + (e.big ? 12 : 7)), e.y + Math.sin(a) * (r + (e.big ? 12 : 7)));
            ctx.stroke();
          }
          break;
        }
        case 'blood': {
          e.vy += 0.35 * this.timeScale; // droplets fall
          e.x += e.vx * this.timeScale;
          e.y += e.vy * this.timeScale;
          ctx.fillStyle = `rgba(200, 40, 40, ${Math.max(0, 1 - t)})`;
          ctx.beginPath();
          ctx.arc(e.x, e.y, 2.4 * (1 - t) + 0.6, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'punch': {
          ctx.strokeStyle = `rgba(255,255,255,${1 - t})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(e.x, e.y, 6 + t * 10, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'hitspark': {
          ctx.fillStyle = `rgba(255, 90, 90, ${1 - t})`;
          for (let i = 0; i < 4; i++) {
            const a = (i / 4) * Math.PI * 2 + t * 2;
            ctx.fillRect(e.x + Math.cos(a) * 10 * t, e.y + Math.sin(a) * 10 * t, 3, 3);
          }
          break;
        }
        case 'explosion': {
          ctx.strokeStyle = `rgba(255, 160, 60, ${1 - t})`;
          ctx.lineWidth = 6 * (1 - t) + 1;
          ctx.beginPath();
          ctx.arc(e.x, e.y, e.radius * t, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = `rgba(255, 220, 120, ${(1 - t) * 0.5})`;
          ctx.beginPath();
          ctx.arc(e.x, e.y, e.radius * t * 0.7, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'splat': {
          ctx.fillStyle = `rgba(200, 40, 40, ${1 - t})`;
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const d = 6 + t * 22;
            ctx.beginPath();
            ctx.arc(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d - t * 8, 3.5 * (1 - t) + 1, 0, Math.PI * 2);
            ctx.fill();
          }
          break;
        }
        case 'dashTrail': {
          // Speed lines trailing opposite the dash direction.
          ctx.strokeStyle = `rgba(255,255,255,${(1 - t) * 0.6})`;
          ctx.lineWidth = 2;
          for (let i = 0; i < 3; i++) {
            const y = e.y - 14 + i * 14;
            const len = (26 - i * 6) * (1 - t);
            ctx.beginPath();
            ctx.moveTo(e.x - e.dir * 8, y);
            ctx.lineTo(e.x - e.dir * (8 + len), y);
            ctx.stroke();
          }
          break;
        }
        case 'dust': {
          // Kick-off puffs drifting away from the wall.
          ctx.fillStyle = `rgba(200,205,225,${(1 - t) * 0.5})`;
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(e.x + e.dir * t * (10 + i * 6), e.y + 16 - i * 10, 3 * (1 - t) + 1, 0, Math.PI * 2);
            ctx.fill();
          }
          break;
        }
        case 'bounceRing': {
          // Expanding launch ring at the pad.
          ctx.strokeStyle = `rgba(255,179,71,${1 - t})`;
          ctx.lineWidth = 3 * (1 - t) + 1;
          ctx.beginPath();
          ctx.ellipse(e.x, e.y, 10 + t * 34, 5 + t * 12, 0, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case 'slash': {
          // Saber swing: a bright crescent sweeping across the aim.
          const ang = Math.atan2(e.aimY ?? 0, e.aimX ?? 1);
          ctx.strokeStyle = `rgba(255,255,255,${1 - t})`;
          ctx.lineWidth = 3 * (1 - t) + 1;
          ctx.beginPath();
          ctx.arc(e.x - Math.cos(ang) * 30, e.y - Math.sin(ang) * 30,
            34 + t * 10, ang - 0.9 + t * 0.6, ang + 0.9 + t * 0.6);
          ctx.stroke();
          break;
        }
        case 'clash': {
          // Blades meeting: white shockwave ring + orbiting sparks.
          ctx.strokeStyle = `rgba(255,255,255,${1 - t})`;
          ctx.lineWidth = 4 * (1 - t) + 1;
          ctx.beginPath();
          ctx.arc(e.x, e.y, 6 + t * 42, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = `rgba(255,210,77,${1 - t})`;
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + t * 1.5;
            const d = 8 + t * 34;
            ctx.fillRect(e.x + Math.cos(a) * d - 1.5, e.y + Math.sin(a) * d - 1.5, 3, 3);
          }
          break;
        }
      }
      e.age += this.timeScale;
    }
  }

  // --- HUD & banners -----------------------------------------------------------------

  drawHUD(state) {
    const { ctx } = this;
    const mode = getMode(state.modeId);
    const fighters = Object.values(state.fighters).filter((f) => !f.isNpc);
    // One row of slots along the bottom. Up to five fit at full width; with
    // more players (up to 8) the slots narrow so the row still fits the stage.
    const slotW = Math.min(210, Math.floor((STAGE.width - 16) / Math.max(1, fighters.length)));
    const compact = slotW < 190;
    const pipGap = compact ? 14 : 16;
    const startX = (STAGE.width - fighters.length * slotW) / 2;

    fighters.forEach((f, i) => {
      const x = startX + i * slotW;
      const y = STAGE.height - 74;
      if (mode.juggernaut) {
        ctx.fillStyle='rgba(10,25,40,0.92)';ctx.fillRect(x+8,y-38,slotW-16,34);
        ctx.fillStyle=f.isJedi?'#ffb99f':'#89f5ff';ctx.font='bold 11px system-ui';
        const cls = f.isJedi ? masterClass(f.masterClassId) : null;
        ctx.fillText(f.isJedi?`JEDI · ${cls.name}`:`SQUAD · ${f.blasterAmmo}/12`,x+14,y-23);
        const key = this.playerLabels[f.id]==='P2'?'Num0':'R';
        const powerState=f.forceFrames>0?'CAST':f.forceCooldown?`${Math.ceil(f.forceCooldown/TICK_RATE)}s`:'READY';
        ctx.font='10px system-ui';ctx.fillText(f.isJedi?`${key} ${cls.force.name.replace('Force ', '')} · ${powerState}`:f.reloadFrames?`Reloading · ${(f.reloadFrames/TICK_RATE).toFixed(1)}s`:`${key} · reload`,x+14,y-10);
      } else if (mode.blaster) {
        ctx.fillStyle='rgba(10,25,40,0.92)';ctx.fillRect(x+8,y-38,slotW-16,34);
        ctx.fillStyle=f.weaponId==='blaster'?'#89f5ff':'#cdd3ea';ctx.font='bold 11px system-ui';
        ctx.fillText(f.reloadFrames?`RELOADING · ${(f.reloadFrames/TICK_RATE).toFixed(1)}s`:f.weaponId==='blaster'?`RIFLE · ${f.blasterAmmo}/12`:`SABER · Rifle ${f.blasterAmmo}/12`,x+14,y-23);
        const p2=this.playerLabels[f.id]==='P2';
        ctx.font='10px system-ui';ctx.fillText(f.hasSaber?`${p2?'Num2':'Tab'} swap · ${p2?'Num0':'R'} reload`:`Find a saber · ${p2?'Num0':'R'} reload`,x+14,y-10);
      }
      if (state.modeId === 'quickdraw') {
        ctx.fillStyle='rgba(40,23,13,0.9)';ctx.fillRect(x+8,y-48,slotW-16,44);
        ctx.fillStyle='#ffe4ad';ctx.font='11px system-ui';
        const reloadKey=this.playerLabels[f.id]==='P2'?'Num0':'R';
        ctx.fillText(f.reloadFrames?`RELOADING · ${(f.reloadFrames/TICK_RATE).toFixed(1)}s`:`${'●'.repeat(f.ammo??0)}${'○'.repeat(QUICKDRAW.ammo-(f.ammo??0))} · ${reloadKey} reload`,x+14,y-30);
        ctx.fillText(f.hatCooldown?`Hat · ${(f.hatCooldown/TICK_RATE).toFixed(1)}s`:'Hat deflect · READY',x+14,y-12);
        ctx.fillStyle='#ffe4ad';ctx.fillText(f.rollFrames?'ROLLING':f.rollCooldown?`Roll · ${(f.rollCooldown/TICK_RATE).toFixed(1)}s`:'Shift roll · C crouch',x+14,y-55);
      }
      if (f.masterClassId && !mode.juggernaut) {
        const cls = masterClass(f.masterClassId);
        ctx.fillStyle = 'rgba(10,12,20,0.85)';ctx.fillRect(x + 8, y - 52, slotW - 16, 49);
        ctx.fillStyle = '#a6edff';ctx.font = '11px system-ui';
        const control = cls.control === 'Q' && this.playerLabels[f.id] === 'P2' ? ',' : cls.control;
        ctx.fillText(`${cls.passive} · ${control}`, x + 14, y - 12);
        const wait = Math.ceil((f.forceCooldown ?? 0) / TICK_RATE);
        const key = this.playerLabels[f.id] === 'P2' ? 'Num0' : 'R';
        ctx.fillStyle = wait ? '#aeb8cf' : '#a4eaff';
        ctx.fillText(`${key}: ${cls.force.name} · ${f.forceFrames > 0 ? 'CASTING' : wait ? wait + 's' : 'READY'}`, x + 14, y - 34);
      }

      ctx.fillStyle = 'rgba(10, 12, 20, 0.75)';
      ctx.beginPath();
      ctx.roundRect(x + 8, y, slotW - 16, 60, 10);
      ctx.fill();
      const side = state.teamRound ? TEAM_COLORS[f.team] : null;
      if (side) {
        ctx.strokeStyle = side.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.fillStyle = f.color;
      ctx.font = compact ? 'bold 12px system-ui' : 'bold 14px system-ui';
      const marker = this.playerLabels[f.id];
      const label = (marker ? `${marker} · ` : '') + (mode.juggernaut ? (f.isJedi?'JEDI · ':'') : side ? `${side.symbol} ` : '') + f.name
        + (f.weaponId ? ` · ${WEAPONS[f.weaponId].name}` : '');
      ctx.fillText(fitText(ctx, label, slotW - 36), x + 20, y + 21);

      // HP bar — or the respawn countdown while waiting to come back.
      const barW = slotW - 40;
      if (!f.alive && (f.respawnTimer ?? 0) > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '12px system-ui';
        ctx.fillText(`back in ${Math.ceil(f.respawnTimer / TICK_RATE)}…`, x + 20, y + 38);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x + 20, y + 30, barW, 8);
        ctx.fillStyle = f.alive ? hpColor(f.hp / (f.maxHp ?? MAX_HP) * MAX_HP) : '#555';
        ctx.fillRect(x + 20, y + 30, barW * Math.max(0, f.hp) / (f.maxHp ?? MAX_HP), 8);
      }

      // Bottom row is the mode's score: round pips, K/D, or the weapon ladder.
      if (mode.survival) {
        ctx.fillStyle = '#e8e8ef';ctx.font = '12px system-ui';
        ctx.fillText(f.alive ? `${f.kills} defeated` : 'Returns next wave', x + 20, y + 54);
      } else if (mode.winCondition === 'kills') {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = 'bold 13px system-ui';
        ctx.fillText(`K ${f.kills ?? 0} · D ${f.deaths ?? 0}`, x + 20, y + 54);
      } else {
        const pips = mode.ladder ? mode.ladder.length : getMode(state.modeId).saberThrow ? state.settings?.roundWins ?? ROUND_WINS_TARGET : ROUND_WINS_TARGET;
        const filled = mode.ladder ? f.ladderLevel ?? 0 : f.roundWins;
        for (let w = 0; w < pips; w++) {
          ctx.beginPath();
          ctx.arc(x + 26 + w * Math.min(pipGap, (slotW - 46) / Math.max(1, pips - 1)), y + 50, pips > 5 ? 3 : 5, 0, Math.PI * 2);
          if (w < filled) {
            ctx.fillStyle = f.color;
            ctx.fill();
          } else {
            ctx.strokeStyle = 'rgba(255,255,255,0.25)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }
    });
  }

  // Deathmatch clock, top-center; goes red and pulses inside the last 10 s.
  drawMatchClock(state) {
    const { ctx } = this;
    const total = Math.max(0, Math.ceil(state.matchTimer / TICK_RATE));
    const text = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    const deathmatch = getMode(state.modeId).saberDeathmatch;
    const urgent = total <= (deathmatch ? 30 : 10);
    ctx.fillStyle = 'rgba(10, 12, 20, 0.75)';
    ctx.beginPath();
    ctx.roundRect(STAGE.width / 2 - 46, 14, 92, 36, 8);
    ctx.fill();
    ctx.fillStyle = urgent
      ? `rgba(255, 80, 60, ${0.7 + 0.3 * Math.sin((state.tick ?? 0) * 0.3)})`
      : '#ffffff';
    ctx.font = 'bold 22px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(text, STAGE.width / 2, 40);
    if (deathmatch) {
      const leaders = killLeaders(state.fighters);
      const label = leaders.length ? `${leaders.length>1?'LEADERS':'LEADER'}: ${leaders.map(f=>f.name).join(' & ')} · ${leaders[0].kills} KILLS` : 'SABER DEATHMATCH · FIRST KILL TAKES THE LEAD';
      ctx.fillStyle='rgba(10,12,20,0.88)';ctx.fillRect(STAGE.width/2-250,58,500,urgent?53:30);
      ctx.font='bold 14px system-ui';ctx.fillStyle='#ffdf7e';ctx.fillText(fitText(ctx,label,480),STAGE.width/2,78);
      if(urgent){ctx.fillStyle='#ffad84';ctx.font='bold 15px system-ui';ctx.fillText(`FINAL ${total} SECONDS`,STAGE.width/2,100);}
    }
    ctx.textAlign = 'left';
  }

  // F2 overlay: is the problem the network or this machine? Healthy LAN ≈
  // 60 snap/s, p90 gap ≤ 25 ms, interp 33-50 ms, pred err a few px.
  drawNetStats() {
    const { ctx } = this;
    const s = this.netStats;
    const lines = [
      `fps      ${s.fps.toFixed(0)}`,
      `snap/s   ${s.snapRate.toFixed(0)}`,
      `gap ms   ${s.meanGap.toFixed(1)} / p90 ${s.p90Gap.toFixed(1)}`,
      `interp   ${s.interpDelay.toFixed(0)} ms`,
      `snap     ${s.snapKB.toFixed(1)} KB · ${s.netKBs.toFixed(0)} KB/s`,
      `pred err ${s.predErrPx.toFixed(1)} px${s.predicting ? '' : ' (off)'}`,
      `pending  ${s.pending}`,
    ];
    const x = STAGE.width - 216;
    ctx.fillStyle = 'rgba(10, 12, 20, 0.75)';
    ctx.beginPath();
    ctx.roundRect(x, 14, 202, 16 * lines.length + 14, 8);
    ctx.fill();
    ctx.fillStyle = '#7dff7a';
    ctx.font = '12px ui-monospace, monospace';
    lines.forEach((line, i) => ctx.fillText(line, x + 12, 32 + i * 16));
  }

  drawCountdown(state) {
    const { ctx } = this;
    if(state.modeId==='quickdraw') {
      const revealAt=state.quickdraw?.revealAt??0;
      const alpha=Math.max(0,Math.min(1,(state.countdownTimer-revealAt+QUICKDRAW.revealFrames)/QUICKDRAW.revealFrames));
      ctx.save();ctx.fillStyle=`rgba(5,3,2,${alpha})`;ctx.fillRect(0,0,STAGE.width,STAGE.height);
      ctx.textAlign='center';ctx.fillStyle=alpha>0.6?'#f5d79a':'#3e2416';ctx.font='bold 44px Georgia';
      ctx.fillText(alpha>=1?'HIGH NOON':'WAIT FOR THE SIGNAL…',STAGE.width/2,STAGE.height/2);
      ctx.font='18px Georgia';ctx.fillText('Six shots. One chance. Keep your hat handy.',STAGE.width/2,STAGE.height/2+42);ctx.restore();return;
    }
    const seconds = Math.ceil((state.countdownTimer ?? 0) / TICK_RATE);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, STAGE.width, STAGE.height);
    const mode = getMode(state.modeId);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 28px system-ui';
    // Continuous modes have no rounds — announce the mode instead.
    ctx.fillText(mode.rounds ? `ROUND ${state.roundNumber ?? 1}` : mode.name.toUpperCase(),
      STAGE.width / 2, STAGE.height / 2 - 90);
    ctx.font = 'bold 110px system-ui';
    ctx.fillText(seconds > 0 ? String(seconds) : 'GO!', STAGE.width / 2, STAGE.height / 2);
    if (mode.juggernaut) {
      const jedi = Object.values(state.fighters).find(f=>f.isJedi);
      ctx.font='bold 28px system-ui';ctx.fillStyle='#ffb99f';ctx.fillText('JEDI JUGGERNAUT',STAGE.width/2,STAGE.height/2-140);
      ctx.font='bold 22px system-ui';ctx.fillStyle='#ffffff';
      ctx.fillText(`${jedi?.name ?? 'Jedi'} · ${masterClass(jedi?.masterClassId).name} · ${jedi?.maxHp ?? 0} HP vs BLASTER SQUAD`,STAGE.width/2,STAGE.height/2+145);
    } else if (state.teamRound) {
      ctx.font = 'bold 30px system-ui';
      ctx.fillStyle = TEAM_COLORS.light.color;
      ctx.fillText('TEAM DUEL', STAGE.width / 2, STAGE.height / 2 - 140);
      ctx.font = 'bold 22px system-ui';
      const vs = '  vs  ';
      const lw = ctx.measureText(TEAM_COLORS.light.label).width;
      const vw = ctx.measureText(vs).width;
      const dw = ctx.measureText(TEAM_COLORS.dark.label).width;
      let x = STAGE.width / 2 - (lw + vw + dw) / 2;
      ctx.textAlign = 'left';
      ctx.fillStyle = TEAM_COLORS.light.color;
      ctx.fillText(TEAM_COLORS.light.label, x, STAGE.height / 2 + 96);
      x += lw;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(vs, x, STAGE.height / 2 + 96);
      x += vw;
      ctx.fillStyle = TEAM_COLORS.dark.color;
      ctx.fillText(TEAM_COLORS.dark.label, x, STAGE.height / 2 + 96);
      ctx.textAlign = 'center';
    }
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '20px system-ui';
    const level = arenaLevel(state);
    const size = level.arenaSize ? ` · ${level.arenaSize.toUpperCase()}` : '';
    ctx.fillText(level.name + size, STAGE.width / 2, STAGE.height / 2 + 56);
    if (level.mechanicHint) {
      ctx.font = '17px system-ui';
      ctx.fillText(level.mechanicHint, STAGE.width / 2, STAGE.height / 2 + 86);
    }
    ctx.textAlign = 'left';
  }

  drawPlayerMarkers(state) {
    const { ctx } = this;
    ctx.save();
    ctx.textAlign = 'center';
    const leaders = getMode(state.modeId).saberDeathmatch ? new Set(killLeaders(state.fighters).map(f=>f.id)) : new Set();
    for (const f of Object.values(state.fighters)) {
      if (!f.alive) continue;
      if (f.isNpc) continue;
      const own = this.playerLabels[f.id];
      const side = state.survival ? { symbol: '▲', color: '#8fe9ff' } : state.teamRound ? TEAM_COLORS[f.team] : null;
      const leader = leaders.has(f.id);
      if (!own && !side && !leader) continue;
      const role = getMode(state.modeId).juggernaut ? (f.isJedi ? 'JEDI' : 'SQUAD') : state.survival ? 'ALLY' : f.team?.toUpperCase();
      const text = leader ? `${own?own+' · ':''}★ LEADER` : own ? own + (side ? ` · ${side.symbol} ${role}` : '') : getMode(state.modeId).juggernaut ? role : side.symbol;
      ctx.font = own ? 'bold 14px system-ui' : 'bold 16px system-ui';
      const width = ctx.measureText(text).width + 16;
      const point = this.camera.worldToScreen(f.x, f.y - FIGHTER_HURTBOX.h / 2 - 58);
      const x = Math.max(width / 2 + 4, Math.min(STAGE.width - width / 2 - 4, point.x));
      const y = Math.max(24, Math.min(STAGE.height - 100, point.y));
      ctx.fillStyle = '#111725';
      ctx.strokeStyle = leader ? '#ffdf7e' : own ? '#ffffff' : side.color;
      ctx.lineWidth = own ? 2 : 1;
      ctx.beginPath();ctx.roundRect(x - width / 2, y - 18, width, 24, 6);ctx.fill();ctx.stroke();
      ctx.fillStyle = side?.color ?? '#ffffff';
      ctx.fillText(text, x, y);
      ctx.beginPath();ctx.moveTo(x - 4, y + 9);ctx.lineTo(x + 4, y + 9);ctx.lineTo(x, y + 15);ctx.fill();
    }
    ctx.restore();
  }

  drawKillFeed(state) {
    const { ctx } = this;
    const causes = { blaster:'BLASTER',blasterReflect:'REFLECTED BOLT',revolver:'QUICKDRAW',ricochet:'HAT DEFLECTION',saber: 'SLASH', saberThrow: 'SABER THROW', lava: 'LAVA', saw: 'GRINDER',
      fall: 'FELL', disconnect: 'LEFT', combat: 'ELIMINATED' };
    const entries = (state.killFeed ?? []).filter((entry) => state.tick - entry.tick < KILL_FEED_FRAMES);
    ctx.save();
    ctx.font = 'bold 14px system-ui';
    ctx.textAlign = 'left';
    for (const [i, entry] of entries.entries()) {
      const y = 18 + i * 29;
      const age = state.tick - entry.tick;
      ctx.globalAlpha = Math.min(1, (KILL_FEED_FRAMES - age) / TICK_RATE);
      ctx.fillStyle = 'rgba(10,15,25,0.85)';
      ctx.fillRect(14, y, 360, 25);
      const mine = Object.hasOwn(this.playerLabels, entry.killerId) || Object.hasOwn(this.playerLabels, entry.victimId);
      ctx.fillStyle = mine ? '#fff0ad' : '#ecf0fa';
      const names = entry.killerName ? `${entry.killerName} → ${entry.victimName}` : entry.victimName;
      ctx.fillText(fitText(ctx, `${names} · ${causes[entry.cause] ?? 'ELIMINATED'}`, 340), 24, y + 18);
    }
    ctx.restore();
  }

  drawRoundHighlights(state, y) {
    const awards = state.roundHighlights ?? [];
    if (!awards.length) return;
    const { ctx } = this;
    const width = 280, gap = 12;
    const start = (STAGE.width - awards.length * (width + gap) + gap) / 2;
    ctx.save();
    ctx.textAlign = 'center';
    awards.forEach((award, i) => {
      const x = start + i * (width + gap);
      ctx.fillStyle = 'rgba(12,16,28,0.92)';
      ctx.beginPath();ctx.roundRect(x, y, width, 86, 9);ctx.fill();
      ctx.fillStyle = '#91e9ff';ctx.font = 'bold 15px system-ui';
      ctx.fillText(award.label.toUpperCase(), x + width / 2, y + 23);
      ctx.fillStyle = '#ffffff';ctx.font = 'bold 18px system-ui';
      const names = award.names.slice(0, 2).join(' & ') + (award.names.length > 2 ? ` +${award.names.length - 2}` : '');
      ctx.fillText(fitText(ctx, names, width - 24), x + width / 2, y + 48);
      ctx.fillStyle = '#ffe6a0';ctx.font = '16px system-ui';
      ctx.fillText(`${award.value}${award.unit}`, x + width / 2, y + 71);
    });
    ctx.restore();
  }

  drawSurvivalObjective(state) {
    const {ctx}=this,o=state.survival.objective;if(!o)return;
    ctx.save();ctx.textAlign='center';
    if(o.type==='reactor'||o.type==='alarm'){
      ctx.fillStyle=o.type==='reactor'?'#1e6c7c':'#7b2855';ctx.fillRect(o.x-28,o.y-30,56,60);
      ctx.strokeStyle=o.type==='reactor'?'#7ff4ff':'#ff90c9';ctx.lineWidth=3;ctx.strokeRect(o.x-28,o.y-30,56,60);
      ctx.fillStyle='#ffffff';ctx.font='bold 13px system-ui';ctx.fillText(o.type==='reactor'?'REACTOR':'ALARM',o.x,o.y-42);
      ctx.fillRect(o.x-18,o.y-18,36,5);ctx.fillRect(o.x-18,o.y+8,36,5);
    }
    const target=state.fighters[o.targetId];
    if(target?.alive){ctx.strokeStyle='#ffd063';ctx.lineWidth=3;ctx.beginPath();ctx.arc(target.x,target.y,46,0,Math.PI*2);ctx.stroke();
      ctx.fillStyle='#ffda78';ctx.font='bold 14px system-ui';ctx.fillText(o.type==='commander'?`PHASE ${target.bossPhase} · GUARD ${target.bossGuard}/${target.bossGuardMax}`:'PRIORITY TARGET',target.x,target.y-100);}
    ctx.restore();
  }

  drawSurvivalStatus(state) {
    const { ctx } = this, run = state.survival;
    const remaining = run.pending.length + Object.values(state.fighters).filter((f) => f.isNpc && f.alive).length;
    const alive = Object.values(state.fighters).filter((f) => !f.isNpc && f.alive).length;
    ctx.save();ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(13,18,30,0.92)';ctx.fillRect(STAGE.width / 2 - 235, 14, 470, 58);
    ctx.fillStyle = '#ffe0a1';ctx.font = 'bold 23px system-ui';
    ctx.fillText(`SWORD SURVIVAL · WAVE ${run.wave}/${SURVIVAL.waves}`, STAGE.width / 2, 39);
    ctx.fillStyle = '#e2eaf6';ctx.font = '16px system-ui';
    ctx.fillText(`${remaining} enemies remaining · ${alive} allies standing`, STAGE.width / 2, 61);
    const o=run.objective;
    if(o&&o.type!=='clear'){
      const boss=state.fighters[o.targetId];
      const text=o.type==='reactor'?`DEFEND REACTOR · ${o.hp}/${o.maxHp} HP`
        :o.type==='alarm'?o.complete?'ALARM STOPPED':o.failed?'ALARM SOUNDED · REINFORCEMENTS INBOUND':`STOP THE ALARM RUNNER · ${Math.round(o.progress/o.limit*100)}%`
        :o.type==='captain'?o.complete?'CAPTAIN DEFEATED':o.failed?'DEADLINE MISSED · REINFORCEMENTS INBOUND':`DEFEAT THE MARKED CAPTAIN · ${Math.ceil(o.timer/60)}s`
        :boss?.alive?`COMMANDER · PHASE ${boss.bossPhase}/3 · ${Math.ceil(boss.hp)}/${boss.maxHp} HP · GUARD ${boss.bossGuard}`:'DEFEAT THE COMMANDER AND ESCORT';
      ctx.fillStyle='rgba(13,18,30,0.94)';ctx.fillRect(STAGE.width/2-340,78,680,32);ctx.fillStyle='#ffe19c';ctx.font='bold 14px system-ui';ctx.fillText(text,STAGE.width/2,99);
    }
    if (state.phase === 'intermission') {
      ctx.fillStyle = 'rgba(12,16,26,0.88)';ctx.fillRect(0, STAGE.height / 2 - 55, STAGE.width, 110);
      ctx.fillStyle = '#b6ffca';ctx.font = 'bold 42px system-ui';
      ctx.fillText(`WAVE ${run.wave} CLEARED`, STAGE.width / 2, STAGE.height / 2 - 8);
      ctx.fillStyle = '#ffffff';ctx.font = '22px system-ui';
      ctx.fillText(`Team restored · Next wave in ${Math.ceil(run.breakTimer / TICK_RATE)}`, STAGE.width / 2, STAGE.height / 2 + 30);
    }
    ctx.restore();
  }

  drawRoundBanner(state) {
    const { ctx } = this;
    const winner = state.roundWinnerId ? state.fighters[state.roundWinnerId] : null;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(0, STAGE.height / 2 - 70, STAGE.width, 110);
    const side = TEAM_COLORS[state.roundWinnerTeam];
    ctx.fillStyle = side ? side.color : winner ? winner.color : '#ffffff';
    ctx.font = 'bold 54px system-ui';
    ctx.textAlign = 'center';
    const text = getMode(state.modeId).juggernaut && side ? (state.roundWinnerTeam === 'dark' ? 'The Jedi takes the round!' : 'The blaster squad wins!')
      : side ? `The ${side.label.toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} wins the round!`
      : winner ? `${winner.name} takes the round!` : 'DRAW!';
    ctx.fillText(text, STAGE.width / 2, STAGE.height / 2);
    this.drawRoundHighlights(state, STAGE.height / 2 + 58);
    ctx.textAlign = 'left';
  }

  drawWinner(state) {
    const { ctx } = this;
    const winner = state.winnerId ? state.fighters[state.winnerId] : null;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, STAGE.width, STAGE.height);
    ctx.fillStyle = winner ? winner.color : '#ffffff';
    ctx.font = 'bold 72px system-ui';
    ctx.textAlign = 'center';
    const text = state.survival ? state.survival.victory ? 'TEAM VICTORY!' : state.survival.failureReason ?? 'THE TEAM FELL'
      : winner ? `${winner.name} WINS THE MATCH!` : 'DRAW!';
    ctx.fillText(text, STAGE.width / 2, STAGE.height / 2 - 40);
    if (state.survival) {
      ctx.font = '24px system-ui';
      ctx.fillText(`${state.survival.cleared} / ${SURVIVAL.waves} waves cleared`, STAGE.width / 2, STAGE.height / 2 + 4);
    }
    this.drawRoundHighlights(state, STAGE.height / 2 + 30);
    ctx.textAlign = 'left';
  }

  drawDebug(state) {
    const { ctx } = this;
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#00e5ff';
    for (const f of Object.values(state.fighters)) {
      if (!f.alive) continue;
      ctx.strokeRect(
        f.x - FIGHTER_HURTBOX.w / 2, f.y - FIGHTER_HURTBOX.h / 2,
        FIGHTER_HURTBOX.w, FIGHTER_HURTBOX.h,
      );
      ctx.fillStyle = '#00e5ff';
      ctx.font = '11px monospace';
      ctx.fillText(`hp:${f.hp} ${f.weaponId ?? 'fists'}`,
        f.x - FIGHTER_HURTBOX.w / 2, f.y - FIGHTER_HURTBOX.h / 2 - 30);
    }
    ctx.strokeStyle = '#ff3355';
    for (const p of state.projectiles ?? []) {
      ctx.strokeRect(p.x - 2, p.y - 2, 4, 4);
    }
    // Hazard bounds: saw hit-circles and bounce-pad launch lines.
    ctx.strokeStyle = '#ffaa00';
    for (const h of arenaLevel(state).hazards ?? []) {
      if (h.type === 'saw') {
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (h.type === 'bounce') {
        ctx.beginPath();
        ctx.moveTo(h.x, h.y);
        ctx.lineTo(h.x + h.w, h.y);
        ctx.stroke();
      }
    }
  }
}

// Build a drawable state from two snapshots, lerping fighter/projectile/drop
// positions by t (0 → a, 1 → b). Discrete fields come from the newer snapshot.
export function interpolateSnapshots(a, b, t) {
  const lerpBy = (arrA, arrB, key = 'id') => {
    const older = new Map(arrA.map((e) => [e[key], e]));
    return arrB.map((eb) => {
      const ea = older.get(eb[key]) ?? eb;
      const result = { ...eb, x: ea.x + (eb.x - ea.x) * t, y: ea.y + (eb.y - ea.y) * t };
      if (eb.doubleBlade) result.spin = ea.spin + (eb.spin - ea.spin) * t;
      if (eb.isMaster && ea.swingFrames > eb.swingFrames && ea.swingFrames - eb.swingFrames === 1) {
        result.swingFrames = ea.swingFrames - t;
      }
      return result;
    });
  };
  const fighters = {};
  for (const f of lerpBy(a.fighters, b.fighters)) fighters[f.id] = f;
  return {
    phase: b.phase,
    countdownTimer: b.countdownTimer,
    roundNumber: b.roundNumber,
    levelIndex: b.levelIndex,
    arena: b.arena,
    survival: b.survival,
    killFeed: b.killFeed,
    roundHighlights: b.roundHighlights,
    roundWinnerId: b.roundWinnerId,
    roundWinnerTeam: b.roundWinnerTeam,
    teamRound: b.teamRound,
    winnerId: b.winnerId,
    modeId: b.modeId,
    settings: b.settings,
    quickdraw: b.quickdraw,
    matchTimer: b.matchTimer,
    bomb: b.bomb,
    tick: b.tick,
    fighters,
    drops: lerpBy(a.drops ?? [], b.drops ?? []),
    projectiles: lerpBy(a.projectiles ?? [], b.projectiles ?? []),
    events: [],
  };
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawStaffTrails(ctx, color, sweep) {
  if (Math.abs(sweep) < 0.01) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  const alpha = ctx.globalAlpha;
  for (let i = 1; i <= 5; i++) {
    ctx.rotate(-sweep / 5);
    ctx.globalAlpha = alpha * (6 - i) * 0.045;
    for (const sign of [-1, 1]) line(ctx, sign * 10, 0, sign * (42 - i), 0);
  }
  ctx.restore();
}

function drawGunShape(ctx, weaponId, color = '#cdd3ea', doubleBlade = false) {
  switch (weaponId) {
    case 'survivalBlaster':
    case 'blaster': {
      ctx.fillStyle='#334657';ctx.fillRect(-9,-5,27,10);ctx.fillRect(-15,-4,8,12);
      ctx.fillStyle='#9daebe';ctx.fillRect(17,-3,19,6);ctx.fillRect(1,4,6,9);
      ctx.fillStyle='#67f0ff';ctx.fillRect(33,-4,5,8);ctx.fillRect(3,-9,10,3);break;
    }
    case 'katana': {
      ctx.fillStyle = '#302934';ctx.fillRect(-2, -3, 12, 6);
      ctx.fillStyle = '#d5ad65';ctx.fillRect(9, -6, 3, 12);
      ctx.fillStyle = '#dce7ef';
      ctx.beginPath();ctx.moveTo(12, -2);ctx.lineTo(52, -2);ctx.lineTo(46, 3);ctx.lineTo(12, 3);ctx.closePath();ctx.fill();
      ctx.strokeStyle = '#ffffff';ctx.lineWidth = 1;line(ctx, 13, 2, 46, 2);
      break;
    }
    case 'saber': {
      // Hilt + a glowing blade: colored halo around a white-hot core.
      ctx.fillStyle = '#9aa0b4';
      ctx.fillRect(-2, -2.5, 12, 5);
      if (doubleBlade) {
        ctx.fillStyle = '#263041';
        ctx.fillRect(-1, -2, 10, 4);
        ctx.fillStyle = '#d6e2f1';
        for (const x of [-3, 8]) ctx.fillRect(x, -3, 3, 6);
      }
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      line(ctx, 10, 0, 46, 0);
      if (doubleBlade) line(ctx, -2, 0, -38, 0);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      line(ctx, 10, 0, 46, 0);
      if (doubleBlade) line(ctx, -2, 0, -38, 0);
      ctx.restore();
      break;
    }
    case 'revolver':
      ctx.fillStyle='#b4aaa0';ctx.fillRect(0,-3,22,5);ctx.beginPath();ctx.arc(4,0,5,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#714a29';ctx.fillRect(-2,2,6,10);break;
    case 'pistol':
      ctx.fillRect(0, -2.5, 16, 5);
      ctx.fillRect(1, 0, 4, 9);
      break;
    case 'uzi':
      ctx.fillRect(-2, -3, 18, 6);
      ctx.fillRect(3, 0, 4, 10);
      ctx.fillRect(-2, 0, 3, 7);
      break;
    case 'shotgun':
      ctx.fillRect(-6, -3, 30, 5);
      ctx.fillRect(-10, -1, 8, 5);
      break;
    case 'bazooka':
      ctx.fillRect(-12, -5, 38, 10);
      ctx.fillRect(2, 4, 5, 6);
      break;
    case 'grenade':
      ctx.beginPath();
      ctx.arc(4, 2, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(2, -7, 4, 4); // fuse cap
      break;
    default:
      ctx.fillRect(0, -2, 14, 4);
  }
}

// Shortens text with an ellipsis until it fits maxWidth in the current font.
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function hpColor(hp) {
  if (hp > 60) return '#6fe26f';
  if (hp > 30) return '#ffd24d';
  return '#ff5a4d';
}

// --- Background helpers --------------------------------------------------------

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Blend hexA toward hexB by t (0 → A, 1 → B).
function mixHex(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ch = (shift) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}
