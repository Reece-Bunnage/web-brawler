import { getMode } from './modes.js';
// Authoritative round feedback survives missed event packets and is shared by
// local play and online snapshots. These counters never affect combat rules.
import { TICK_RATE, KILL_FEED_LIMIT } from './constants.js';

export function emptyRoundStats() {
  return { kills: 0, blocks: 0, parries: 0, clashes: 0, survivalFrames: 0 };
}

export function recordSaberFeedback(state) {
  if (!getMode(state.modeId).saberThrow && state.modeId !== 'survival' && state.modeId !== 'quickdraw') return;
  for (const ev of state.events) {
    if (ev.type === 'death') recordSaberElimination(state, ev);
    if (ev.type === 'saberBlock') {
      const stats = state.fighters[ev.id]?.roundStats;
      if (stats) { stats.blocks++; if (ev.parry) stats.parries++; }
    }
    if (ev.type === 'saberClash') for (const id of ev.fighterIds ?? []) {
      const stats = state.fighters[id]?.roundStats;
      if (stats) stats.clashes++;
    }
  }
}

export function recordSaberElimination(state, ev) {
  if (!getMode(state.modeId).saberThrow && state.modeId !== 'survival' && state.modeId !== 'quickdraw') return;
  const victim = state.fighters[ev.id];
  const killer = ev.attackerId && ev.attackerId !== ev.id ? state.fighters[ev.attackerId] : null;
  if (killer?.roundStats) killer.roundStats.kills++;
  state.killFeed ??= [];
  state.killFeed.push({ tick: state.tick, victimId: ev.id, victimName: victim?.name ?? ev.id,
    killerId: killer?.id ?? null, killerName: killer?.name ?? null,
    cause: ev.cause ?? 'combat' });
  state.killFeed = state.killFeed.slice(-KILL_FEED_LIMIT);
}

export function roundHighlightsFor(fighters) {
  const list = Object.values(fighters);
  const awards = [
    ['kills', 'Most eliminations', ''], ['parries', 'Perfect parries', ''],
    ['clashes', 'Blade clashes', ''], ['survivalFrames', 'Longest survival', 's'],
  ];
  return awards.flatMap(([key, label, unit]) => {
    const values = list.map((f) => f.roundStats?.[key] ?? 0);
    const best = Math.max(0, ...values);
    if (best === 0) return [];
    if (key === 'survivalFrames' && (best < TICK_RATE || best - Math.min(...values) < TICK_RATE)) return [];
    const winners = list.filter((f) => (f.roundStats?.[key] ?? 0) === best);
    return [{ label, playerIds: winners.map((f) => f.id), names: winners.map((f) => f.name),
      value: unit ? Math.round(best / TICK_RATE * 10) / 10 : best, unit }];
  }).slice(0, 3);
}
