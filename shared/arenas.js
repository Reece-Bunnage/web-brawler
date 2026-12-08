// Shared arena geometry: simulation, prediction and rendering resolve the same
// layout. Round-local state is serialized with snapshots, never kept globally.
import { getLevel, worldSize } from './levels.js';
import { FIGHTER_HURTBOX, ARENA_SIZES, ELEVATOR_PERIOD, BRIDGE_LOAD_FRAMES,
  BRIDGE_REBUILD_FRAMES } from './constants.js';

export function createArena(state) {
  const players = Object.keys(state.fighters).length;
  return { players, size: players <= 3 ? 'compact' : players <= 5 ? 'standard' : 'expanded',
    frame: 0, bridges: {} };
}

export function arenaLevel(state) {
  const base = getLevel(state.levelIndex ?? 0);
  if (state.modeId !== 'saber' || base.tag !== 'saber' || !state.arena) return base;
  const { x: sx, y: sy } = ARENA_SIZES[state.arena.size];
  const rect = (r) => ({ ...r, x: r.x * sx, y: r.y * sy,
    ...(r.w == null ? {} : { w: r.w * sx }),
    ...(r.h == null ? {} : { h: r.h * sy }) });
  const size = worldSize(base);
  const level = { ...base, width: size.width * sx, height: size.height * sy,
    solids: base.solids.map(rect), platforms: base.platforms.map(rect),
    spawnPoints: base.spawnPoints.map(rect), hazards: (base.hazards ?? []).map(rect),
    theme: { ...base.theme, glows: base.theme?.glows?.map(rect) },
    arenaSize: state.arena.size, arenaPlatforms: [] };
  const phase = (state.arena.frame % ELEVATOR_PERIOD) / ELEVATOR_PERIOD;
  const travel = (1 - Math.cos(phase * Math.PI * 2)) / 2;
  level.arenaPlatforms = (base.movingPlatforms ?? []).map((p) => ({ ...rect(p),
    startY: p.y * sy, endY: p.endY * sy,
    y: (p.y + (p.endY - p.y) * travel) * sy, kind: 'lift' }));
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
  if (!state.arena || state.modeId !== 'saber') return;
  const before = arenaLevel(state);
  state.arena.frame++;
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
  for (const old of before.arenaPlatforms ?? []) {
    if (old.kind !== 'lift') continue;
    const current = after.arenaPlatforms.find((p) => p.id === old.id);
    for (const f of Object.values(state.fighters)) {
      if (standingOn(f, old) && f.dropThroughTimer === 0) f.y += current.y - old.y;
    }
  }
}

function standingOn(f, p) {
  return f.alive && f.onGround && Math.abs(f.y + FIGHTER_HURTBOX.h / 2 - p.y) < 1
    && f.x > p.x && f.x < p.x + p.w;
}
