import { LEVELS } from './levels.js';

// The same catalog drives the picker, server validation, bodies, and blades.
export const PLAYER_COLORS = [
  { id: 'blue', name: 'Blue', color: '#4da6ff', side: 'light' },
  { id: 'red', name: 'Red', color: '#ff4040', side: 'dark' },
  { id: 'green', name: 'Green', color: '#6dff6a', side: 'light' },
  { id: 'crimson', name: 'Crimson', color: '#ff6696', side: 'dark' },
  { id: 'cyan', name: 'Cyan', color: '#69e5ff', side: 'light' },
  { id: 'orange', name: 'Orange', color: '#ff993e', side: 'dark' },
  { id: 'gold', name: 'Yellow', color: '#ffe16a', side: 'random' },
  { id: 'purple', name: 'Purple', color: '#bf86ff', side: 'random' },
];
export const colorFor = id => PLAYER_COLORS.find(c => c.id === id);
export function canFormTeams(players) {
  const sides = new Set(players.map(p => colorFor(p.colorId)?.side));
  return players.length >= 2 && (sides.has('random') || (sides.has('light') && sides.has('dark')));
}
export const SABER_MAPS = LEVELS.filter(l => l.tag === 'saber');
export const DEFAULT_SETTINGS = Object.freeze({ roundWins: 5, teams: 'mixed', map: 'random' });
export function normalizeSettings(value = {}) {
  return {
    roundWins: [5, 10].includes(value?.roundWins) ? value.roundWins : 5,
    teams: ['mixed', 'off', 'always'].includes(value?.teams) ? value.teams : 'mixed',
    map: SABER_MAPS.some(l => l.id === value?.map) ? value.map : 'random',
  };
}
