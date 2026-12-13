// Game mode definitions — data-driven, like weapons.js. The sim branches on
// these flags rather than on mode ids, so adding a mode is (mostly) adding an
// entry here.
//
// Mode shape:
// {
//   id, name, description,
//   weaponSpawns,     // guns fall from the sky
//   pickups,          // touching a drop equips it
//   throwEnabled,     // the throw key hurls the held gun
//   respawn,          // dead fighters come back after RESPAWN_DELAY_FRAMES
//   rounds,           // round-based (last man standing, first to N round wins);
//                     // false = one continuous round ended by timer/ladder
//   winCondition,     // 'roundWins' | 'kills' | 'ladder' — drives standings + results UI
//   matchTimeFrames,  // (timed modes) total match length in frames
//   ladder,           // (gun game) weaponId per kill rung; null = fists (final rung)
//   bomb,             // (hot potato) { initialFuse, rearmFuse, passImmunity } in frames
//   equip,            // weaponId everyone holds at round start (saber duel)
//   levelTag,         // plays only levels with this tag (see levelPool in levels.js)
//   teamEvent,        // { chance, minPlayers }: with enough players, a round
//                     //   may split everyone into Light and Dark sides (no
//                     //   friendly fire; last side standing wins the round)
//   finalKillSlowmo,  // the client plays each round's final kill in slow motion
//   saberThrow,       // the throw key sends a held saber out as a boomerang
// }

export const MODES = {
  survival: {
    id: 'survival', name: 'Sword Survival',
    description: 'Co-op for 1–8 players in a vertical dojo. Fight shielded advances, rear flankers and balcony blaster troops. Block heavy strikes and parry bolts. Defend the reactor, stop the alarm runner and beat the captain deadline, then break a three-phase commander. Fallen allies return between waves; a team wipe or reactor loss ends the run.',
    weaponSpawns: false, pickups: false, throwEnabled: false,
    respawn: false, rounds: false, winCondition: 'survival',
    equip: 'katana', levelTag: 'survival', survival: true, minPlayers: 1,
  },
  classic: {
    hidden: true,
    id: 'classic', name: 'Classic',
    description: 'Last one standing wins the round. First to 5 rounds. Guns rain from the sky.',
    weaponSpawns: true, pickups: true, throwEnabled: true,
    respawn: false, rounds: true, winCondition: 'roundWins',
  },
  melee: {
    hidden: true,
    id: 'melee', name: 'Melee Only',
    description: 'Classic rules, no guns — settle it with your fists.',
    weaponSpawns: false, pickups: false, throwEnabled: true,
    respawn: false, rounds: true, winCondition: 'roundWins',
  },
  deathmatch: {
    id: 'deathmatch', name: 'Saber Deathmatch',
    description: '90-second saber FFA. Respawn with a saber and full throws, far from opponents. Respawn protection lasts exactly one second, even while attacking. Most kills wins; fewer deaths breaks a tie. Chase the marked leader and watch the final 30-second countdown.',
    weaponSpawns: false, pickups: false, throwEnabled: false,
    equip: 'saber', levelTag: 'saber', saberThrow: true, saberDeathmatch: true,
    respawnInvulnFrames: 60,
    respawn: true, rounds: false, winCondition: 'kills',
    matchTimeFrames: 90 * 60, // 1 minute 30 seconds at 60 fps
  },
  gungame: {
    id: 'gungame', name: 'Gun Game',
    description: 'Every kill advances your weapon. First kill with bare fists wins.',
    weaponSpawns: false, pickups: false, throwEnabled: false,
    respawn: true, rounds: false, winCondition: 'ladder',
    ladder: ['pistol', 'uzi', 'shotgun', 'bazooka', 'sniper', null], // null = fists
  },
  saber: {
    id: 'saber', name: 'Saber Duel',
    description: 'One swing defeats a regular fighter unless they clash or block (right mouse). Perfect blocks stagger. Kills refill throws in matches with 3+ players. The host chooses solo, mixed, or team rounds. Odd team rounds give the smaller side a double-bladed Master with 200 HP and eight throws.',
    weaponSpawns: false, pickups: false, throwEnabled: false,
    respawn: false, rounds: true, winCondition: 'roundWins',
    equip: 'saber', // everyone starts each round holding this weapon
    levelTag: 'saber', // duels on its own sci-fi arenas
    teamEvent: { chance: 0.35, minPlayers: 3 },
    finalKillSlowmo: true,
    saberThrow: true,
  },
  hotpotato: {
    id: 'hotpotato', name: 'Hot Potato',
    description: 'A ticking bomb sticks to someone — touch or punch to pass it. Outlive the blasts.',
    weaponSpawns: false, pickups: false, throwEnabled: true,
    respawn: false, rounds: true, winCondition: 'roundWins',
    bomb: {
      initialFuse: 600,  // 10 s first fuse of the round
      rearmFuse: 360,    // 6 s after each explosion
      passImmunity: 45,  // frames the previous carrier can't be handed it back
    },
  },
};

MODES.master = {
  ...MODES.saber,
  id: 'master', name: 'Master Duel · 1v1',
  description: 'Choose Duelist, Twinblade or Sentinel. Keep your class guard and throw traits, plus Force Pull, Leap or Push on R. Each has 200 HP and eight throws.',
  minPlayers: 2, maxPlayers: 2, allMasters: true, teamEvent: null,
};

MODES.blaster = {
  ...MODES.saber,
  id: 'blaster', name: 'Blaster Mayhem', teamEvent: null,
  description: 'FFA with starting blaster rifles and falling lightsabers. Collect a saber, then Tab swaps saber/rifle. R reloads 12 shots; empty rifles auto-reload. Timed saber blocks reflect bolts toward your aim; held guards absorb bolts but drain guard. Three blaster hits defeat a fighter. Local P2 swaps with NumPad 2 and reloads with NumPad 0.',
  weaponSpawns: true, pickups: true, blaster: true, equip: 'blaster',
};

MODES.juggernaut = {
  ...MODES.blaster,
  id: 'juggernaut', name: 'Jedi Juggernaut', juggernaut: true,
  description: 'One rotating Jedi faces a blaster squad. Jedi classes cycle Duelist (Pull), Twinblade (Leap), Sentinel (Push), with class passives and Force powers on R. Boosted health and brief protection after bolt hits resist focus fire. Troopers get unlimited 12-shot magazines: R reloads; empty rifles auto-reload. No swapping or friendly fire. Everyone gets a Jedi turn before repeats. Local P2 uses NumPad 0 for powers/reload.',
  weaponSpawns: false, pickups: false, equip: 'saber',
};

MODES.quickdraw = {
  id: 'quickdraw', name: 'High Noon · Quickdraw',
  description: 'Blind spawns, a random DRAW signal, and one-hit six-shooters in a frontier town or aboard the Frontier Express. Shift rolls on the ground and dashes in the air. Hold C/Ctrl to crouch behind barrels. Right-click/E flicks your hat to deflect a frontal bullet. R reloads. Local P2 crouches with NumPad 3.',
  weaponSpawns: false, pickups: false, throwEnabled: false, respawn: false,
  rounds: true, winCondition: 'roundWins', equip: 'revolver', levelTag: 'western',
  quickdraw: true, finalKillSlowmo: true,
};
MODES.sled = {
  id: 'sled', name: 'Sketch Sled', sled: true, minPlayers: 1,
  description: 'Draw from a blank canvas with limited ink. Test a landing, then submit your track before two minutes are up. Everyone, including the creator, gets two attempts on each submitted map. Highest average landed airtime wins for its creator. A/D or arrows lean; R ends an attempt. Online: 1–8 players. Local: solo practice.',
  weaponSpawns: false, pickups: false, throwEnabled: false, respawn: false,
  rounds: false, winCondition: 'sled',
};
export const MODE_IDS = Object.keys(MODES).filter(id => !MODES[id].hidden);

export function killLeaders(fighters) {
  const list = Object.values(fighters);
  const kills = Math.max(0, ...list.map(f => f.kills ?? 0));
  if (!kills) return [];
  const top = list.filter(f => f.kills === kills);
  const deaths = Math.min(...top.map(f => f.deaths ?? 0));
  return top.filter(f => (f.deaths ?? 0) === deaths);
}

export function getMode(id) {
  return MODES[id] ?? MODES.classic;
}

// Shared standings sort used by the client results screen (local) and the
// server's MATCH_END (online), so both agree on placement.
export function standingsForMode(fighters, modeId, winnerId) {
  const mode = getMode(modeId);
  const list = Object.values(fighters).filter((f) => !f.isNpc).map((f) => ({
    id: f.id,
    name: f.name,
    color: f.color,
    roundWins: f.roundWins,
    kills: f.kills ?? 0,
    deaths: f.deaths ?? 0,
    ladderLevel: f.ladderLevel ?? 0,
    winner: mode.survival ? winnerId === 'players' : f.id === winnerId,
  }));
  list.sort((a, b) => {
    if (mode.survival) return b.kills - a.kills || a.deaths - b.deaths;
    if (mode.winCondition === 'kills') return b.kills - a.kills || a.deaths - b.deaths;
    if (mode.winCondition === 'ladder') return b.ladderLevel - a.ladderLevel || a.deaths - b.deaths;
    return b.roundWins - a.roundWins;
  });
  return list;
}
