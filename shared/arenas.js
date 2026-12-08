import { getMode } from './modes.js';
// Shared arena geometry: simulation, prediction and rendering resolve the same
// layout. Round-local state is serialized with snapshots, never kept globally.
import { getLevel, worldSize } from './levels.js';
import { FIGHTER_HURTBOX, ARENA_SIZES, ELEVATOR_PERIOD, BRIDGE_LOAD_FRAMES,
  BRIDGE_REBUILD_FRAMES, ARENA_MOTION_PERIOD, LAVA_CYCLE, PAD_BOOST_PERIOD,
  PAD_BOOST_FACTOR, CRYSTAL_REBUILD_FRAMES, TICK_RATE } from './constants.js';
import { WEAPONS } from './weapons.js';

export function createArena(state) {
  const players = Object.keys(state.fighters).length;
  return { players, size: players <= 3 ? 'compact' : players <= 5 ? 'standard' : 'expanded',
    frame: 0, bridges: {}, crystals: {} };
}

export function arenaLevel(state) {
  const base = getLevel(state.levelIndex ?? 0);
  if (!getMode(state.modeId).saberThrow || base.tag !== 'saber' || !state.arena) return base;
  const { x: sx, y: sy } = ARENA_SIZES[state.arena.size];
  const rect = (r) => ({ ...r, x: r.x * sx, y: r.y * sy,
    ...(r.w == null ? {} : { w: r.w * sx }),
    ...(r.h == null ? {} : { h: r.h * sy }) });
  const size = worldSize(base);
  const frame = state.arena.frame;
  const motion = (r) => {
    const p = rect(r);
    if (!r.motion) return p;
    const travel = oscillation(frame, r.motion.period ?? ARENA_MOTION_PERIOD);
    return { ...p, x: p.x + (r.motion.dx ?? 0) * sx * travel,
      y: p.y + (r.motion.dy ?? 0) * sy * travel,
      previousY: p.y + (r.motion.dy ?? 0) * sy * oscillation(Math.max(0, frame - 1), r.motion.period ?? ARENA_MOTION_PERIOD) };
  };
  const crystals = base.solids.filter((s) => s.crystal).map((s) => ({ ...rect(s),
    remaining: state.arena.crystals?.[s.id] ?? 0 }));
  const level = { ...base, width: size.width * sx, height: size.height * sy,
    solids: base.solids.map(motion).filter((s) => !s.crystal || !state.arena.crystals?.[s.id]),
    platforms: base.platforms.map(rect), iceSurfaces: (base.iceSurfaces ?? []).map(rect),
    spawnPoints: base.spawnPoints.map(rect), hazards: (base.hazards ?? []).map(rect),
    theme: { ...base.theme, glows: base.theme?.glows?.map(rect) },
    arenaSize: state.arena.size, arenaPlatforms: [], arenaCrystals: crystals };
  level.hazards = level.hazards.map((h) => {
    if (h.surge) {
      const cycle = lavaCycle(frame);
      const rise = h.surge * sy;
      return { ...h, y: h.y - rise * cycle.height, h: h.h + rise * cycle.height,
        warning: cycle.warning, peakY: h.y - rise };
    }
    if (h.boostPhase != null) return { ...h,
      boosted: (frame + h.boostPhase) % PAD_BOOST_PERIOD < PAD_BOOST_PERIOD / 2,
      boostFactor: (frame + h.boostPhase) % PAD_BOOST_PERIOD < PAD_BOOST_PERIOD / 2 ? PAD_BOOST_FACTOR : 1 };
    return h;
  });
  const surge = level.hazards.find((h) => h.warning);
  if (surge) level.arenaNotice = `LAVA SURGE IN ${Math.ceil(surge.warning / TICK_RATE)} — CLIMB!`;
  level.arenaPlatforms = (base.movingPlatforms ?? []).map((p) => {
    const travel = oscillation(frame, p.period ?? (p.endX == null ? ELEVATOR_PERIOD : ARENA_MOTION_PERIOD));
    return { ...rect(p), startX: p.x * sx, endX: (p.endX ?? p.x) * sx,
      startY: p.y * sy, endY: (p.endY ?? p.y) * sy,
      x: (p.x + ((p.endX ?? p.x) - p.x) * travel) * sx,
      y: (p.y + ((p.endY ?? p.y) - p.y) * travel) * sy,
      previousY: (p.y + ((p.endY ?? p.y) - p.y) * oscillation(Math.max(0, frame - 1),
        p.period ?? (p.endX == null ? ELEVATOR_PERIOD : ARENA_MOTION_PERIOD))) * sy, kind: 'lift' };
  });
  level.platforms = level.platforms.map((p) => {
    if (!p.breakable) return p;
    const status = state.arena.bridges[p.id] ?? { load: 0, remaining: 0 };
    const bridge = { ...p, kind: 'bridge', ...status };
    level.arenaPlatforms.push(bridge);
    return bridge;
  }).filter((p) => !p.remaining);
  level.platforms.push(...level.arenaPlatforms.filter((p) => p.kind === 'lift'));
  return level;
}

export function stepArena(state) {
  if (!state.arena || !getMode(state.modeId).saberThrow) return;
  const before = arenaLevel(state);
  state.arena.frame++;
  state.arena.crystals ??= {};
  for (const p of before.arenaCrystals ?? []) {
    if (!p.remaining) continue;
    // Never regrow a solid inside a fighter, including a standing rider.
    const occupied = Object.values(state.fighters).some((f) => f.alive && overlaps(f, p, true));
    state.arena.crystals[p.id] = p.remaining === 1 && occupied ? 1 : p.remaining - 1;
  }
  for (const p of before.arenaPlatforms ?? []) {
    if (p.kind !== 'bridge') continue;
    const status = state.arena.bridges[p.id] ??= { load: 0, remaining: 0 };
    if (status.remaining > 0) {
      if (--status.remaining === 0) status.load = 0;
      continue;
    }
    const occupied = Object.values(state.fighters).some((f) => standingOn(f, p));
    // Once cracked, a bridge keeps counting down, giving everyone the same
    // visible warning even if the first fighter jumps away.
    if (occupied || status.load > 0) status.load++;
    if (status.load >= BRIDGE_LOAD_FRAMES) status.remaining = BRIDGE_REBUILD_FRAMES;
  }
  const after = arenaLevel(state);
  const movers = [...(before.arenaPlatforms ?? []).filter((p) => p.kind === 'lift'),
    ...before.solids.filter((p) => p.motion)];
  for (const old of movers) {
    const current = [...after.arenaPlatforms, ...after.solids].find((p) => p.id === old.id);
    for (const f of Object.values(state.fighters)) {
      if (standingOn(f, old) && (old.motion || f.dropThroughTimer === 0)) {
        f.x += current.x - old.x;
        f.y += current.y - old.y;
      }
    }
  }
}

export function breakArenaCrystals(state) {
  if (!state.arena || !getMode(state.modeId).saberThrow) return;
  const weapon = WEAPONS.saber;
  const fresh = new Set(state.events.filter((ev) => ev.type === 'saberSwing').map((ev) => ev.id));
  if (fresh.size === 0) return;
  for (const p of arenaLevel(state).arenaCrystals ?? []) {
    if (p.remaining) continue;
    const hit = Object.values(state.fighters).some((f) => f.alive && fresh.has(f.id)
      && (f.isMaster ? [0.5, 1, -0.5, -1] : [0.5, 1]).some((reach) => {
        const x = f.x + f.aimX * weapon.range * reach;
        const y = f.y + f.aimY * weapon.range * reach;
        const dx = x - Math.max(p.x, Math.min(x, p.x + p.w));
        const dy = y - Math.max(p.y, Math.min(y, p.y + p.h));
        return dx * dx + dy * dy <= weapon.radius * weapon.radius;
      }));
    if (!hit) continue;
    state.arena.crystals[p.id] = CRYSTAL_REBUILD_FRAMES;
    state.events.push({ type: 'crystalBreak', x: p.x + p.w / 2, y: p.y + p.h / 2 });
  }
}

function overlaps(f, p, includeTop = false) {
  return f.x + FIGHTER_HURTBOX.w / 2 > p.x && f.x - FIGHTER_HURTBOX.w / 2 < p.x + p.w
    && f.y + FIGHTER_HURTBOX.h / 2 >= p.y - (includeTop ? 1 : 0)
    && f.y - FIGHTER_HURTBOX.h / 2 < p.y + p.h;
}

function oscillation(frame, period) {
  return (1 - Math.cos((frame % period) / period * Math.PI * 2)) / 2;
}

export function lavaCycle(frame) {
  const { rest, warning, rise, hold, fall } = LAVA_CYCLE;
  const phase = frame % (rest + warning + rise + hold + fall);
  const start = rest + warning;
  const height = phase < start ? 0 : phase < start + rise ? (phase - start) / rise
    : phase < start + rise + hold ? 1 : 1 - (phase - start - rise - hold) / fall;
  return { height, warning: phase >= rest && phase < start ? start - phase : 0 };
}

function standingOn(f, p) {
  const margin = p.motion ? FIGHTER_HURTBOX.w / 2 : 0;
  return f.alive && f.onGround && Math.abs(f.y + FIGHTER_HURTBOX.h / 2 - p.y) < 1
    && f.x + margin > p.x && f.x - margin < p.x + p.w;
}

export function isOnIce(f, level) {
  return f.onGround && (level.iceSurfaces ?? []).some((p) => standingOn(f, p));
}
