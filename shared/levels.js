// Level definitions — data-driven; the sim and renderer share these.
//
// Level shape:
// {
//   id, name,
//   width, height,              // world size in px (optional; defaults to STAGE view size)
//   solids:    [ {x,y,w,h} ],   // full-collision ground blocks (land/bonk/side-push)
//   platforms: [ {x,y,w,h} ],   // thin pass-through platforms (drop through with down)
//     Saber platforms may add {id, breakable:true} for timed collapsing bridges.
//   movingPlatforms: [{id,x,y,endX?,endY?,w,h,period?}], // saber platforms carry riders
//   Solids may add {id, motion:{dx?,dy?,period?}} for solid moving terrain,
//     or {id, crystal:true} for saber-breakable barriers that regrow when clear.
//   iceSurfaces: [{x,y,w,h}],   // saber ground patches with slippery movement
//   Lava may add `surge` (rise distance); bounce pads may add `boostPhase`.
//   hazards:   [ ... ],         // optional static hazards (see below)
//   spawnPoints: [ {x,y} ],     // FEET positions (y = where the hurtbox bottom goes)
//   dropRange: { min, max },    // x-range where guns fall from the sky
//   accent,                     // ground fill color
//   tag,                        // optional: only modes with a matching levelTag
//                               //   play this level (see levelPool); untagged
//                               //   levels are the default rotation
//   theme,                      // optional look (renderer only, see below)
// }
//
// theme: {
//   sky: [top, bottom],         // backdrop gradient (default dark night)
//   haze,                       // color the backdrop silhouettes fade toward
//   stars,                      // false hides the star layer
//   edge,                       // trim + platform color (default slate)
//   suns: [{ x, y, r, color }], // x/y as fractions of the view, barely parallax
//   glows: [{ x, y, r, color }],// world-space radial light, drawn behind the stage
//   snow,                       // true: drifting snowflakes
//   particles: { color, count, speed, size },
//                               // slow floating motes (fireflies, sparkles)
//   clouds,                     // color: a drifting cloud sea along the bottom
// }
//
// Hazard shapes (all optional; a level with no `hazards` behaves as before):
//   { type: 'saw',    x, y, r }        // spinning blade: center + radius; contact
//                                      //   deals damage + knockback radially away.
//   { type: 'bounce', x, y, w, h }     // pad resting on a surface: `y` is the pad's
//                                      //   TOP (align with the surface top it sits on);
//                                      //   walking/landing on it launches you upward.
//                                      //   `h` is cosmetic thickness only.
//   { type: 'lava',   x, y, w, h }     // molten pool: touching it is instant death.
//
// Geometry rules of thumb (jumpVelocity -12, gravity 0.6): a single jump rises
// ~120px, jump + air jump ~240px. Keep vertical steps under those.

import { STAGE, BLAST_MARGIN } from './constants.js';

export const LEVELS = [
  {
    id: 'classic',
    name: 'Classic',
    solids: [{ x: 140, y: 600, w: 1000, h: 120 }],
    platforms: [
      { x: 280, y: 440, w: 220, h: 12 },
      { x: 780, y: 440, w: 220, h: 12 },
      { x: 540, y: 340, w: 200, h: 12 }, // center step up
      { x: 290, y: 250, w: 160, h: 12 }, // high corners
      { x: 830, y: 250, w: 160, h: 12 },
    ],
    spawnPoints: [
      { x: 340, y: 600 }, { x: 940, y: 600 }, { x: 540, y: 600 }, { x: 740, y: 600 },
      { x: 240, y: 600 }, { x: 1040, y: 600 }, { x: 390, y: 440 }, { x: 890, y: 440 },
    ],
    dropRange: { min: 200, max: 1080 },
    accent: '#3a3f55',
  },
  {
    id: 'towers',
    name: 'Twin Towers',
    height: 1080, // taller than the view — the camera pans vertically
    solids: [
      { x: 160, y: 700, w: 300, h: 380 }, // left tower (deadly gap between)
      { x: 820, y: 700, w: 300, h: 380 }, // right tower
    ],
    platforms: [
      { x: 540, y: 860, w: 200, h: 12 }, // stepping stone over the pit
      { x: 540, y: 580, w: 200, h: 12 }, // climb up the middle from the tops
      { x: 560, y: 440, w: 180, h: 12 },
      { x: 540, y: 300, w: 200, h: 12 }, // high perch
    ],
    spawnPoints: [
      { x: 260, y: 700 }, { x: 1020, y: 700 }, { x: 380, y: 700 }, { x: 900, y: 700 },
      { x: 320, y: 700 }, { x: 960, y: 700 }, { x: 600, y: 580 }, { x: 680, y: 580 },
    ],
    dropRange: { min: 200, max: 1080 },
    accent: '#4a3f55',
  },
  {
    id: 'islands',
    name: 'Islands',
    solids: [
      { x: 80, y: 560, w: 280, h: 60 },
      { x: 500, y: 480, w: 280, h: 60 },
      { x: 920, y: 560, w: 280, h: 60 },
    ],
    platforms: [
      { x: 390, y: 400, w: 100, h: 12 },
      { x: 790, y: 400, w: 100, h: 12 },
      { x: 240, y: 300, w: 120, h: 12 }, // upper ring
      { x: 920, y: 300, w: 120, h: 12 },
      { x: 590, y: 220, w: 120, h: 12 }, // top island
    ],
    spawnPoints: [
      { x: 160, y: 560 }, { x: 1060, y: 560 }, { x: 560, y: 480 }, { x: 720, y: 480 },
      { x: 290, y: 560 }, { x: 990, y: 560 }, { x: 300, y: 300 }, { x: 980, y: 300 },
    ],
    dropRange: { min: 100, max: 1180 },
    accent: '#3f5546',
  },
  {
    id: 'pit',
    name: 'The Pit',
    solids: [
      { x: 100, y: 460, w: 280, h: 260 },
      { x: 900, y: 460, w: 280, h: 260 },
      { x: 380, y: 640, w: 520, h: 80 }, // sunken center floor
    ],
    platforms: [
      { x: 530, y: 480, w: 220, h: 12 },
      { x: 230, y: 320, w: 180, h: 12 }, // rim climbs above the walls
      { x: 870, y: 320, w: 180, h: 12 },
      { x: 540, y: 300, w: 200, h: 12 }, // high center span
    ],
    spawnPoints: [
      { x: 220, y: 460 }, { x: 1060, y: 460 }, { x: 500, y: 640 }, { x: 780, y: 640 },
      { x: 320, y: 460 }, { x: 960, y: 460 }, { x: 640, y: 640 }, { x: 640, y: 480 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#55483f',
  },
  {
    id: 'skyline',
    name: 'Skyline',
    height: 1080, // vertical cityscape — the camera pans up the towers
    solids: [
      { x: 120, y: 900, w: 220, h: 180 }, // left rooftop
      { x: 520, y: 820, w: 240, h: 260 }, // taller center building
      { x: 940, y: 900, w: 220, h: 180 }, // right rooftop
    ],
    platforms: [
      { x: 360, y: 760, w: 160, h: 12 }, // ledges between the buildings
      { x: 760, y: 760, w: 160, h: 12 },
      { x: 240, y: 620, w: 180, h: 12 },
      { x: 860, y: 620, w: 180, h: 12 },
      { x: 520, y: 540, w: 200, h: 12 },
      { x: 320, y: 400, w: 160, h: 12 },
      { x: 800, y: 400, w: 160, h: 12 },
      { x: 540, y: 280, w: 200, h: 12 }, // penthouse perch
    ],
    spawnPoints: [
      { x: 230, y: 900 }, { x: 1050, y: 900 }, { x: 560, y: 820 }, { x: 720, y: 820 },
      { x: 160, y: 900 }, { x: 1120, y: 900 }, { x: 440, y: 760 }, { x: 840, y: 760 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#3f4a5c',
  },
  {
    id: 'canyon',
    name: 'The Canyon',
    width: 2560,
    solids: [
      { x: 120, y: 560, w: 500, h: 160 },   // left mesa
      { x: 800, y: 640, w: 960, h: 80 },    // sunken canyon floor
      { x: 1230, y: 460, w: 100, h: 180 },  // center pillar (wall-jump post)
      { x: 1940, y: 560, w: 500, h: 160 },  // right mesa
    ],
    platforms: [
      { x: 640, y: 480, w: 140, h: 12 },    // bridges over the side gaps
      { x: 1780, y: 480, w: 140, h: 12 },
      { x: 1150, y: 330, w: 260, h: 12 },   // crow's nest above the pillar
      { x: 360, y: 360, w: 140, h: 12 },    // climb up the mesas
      { x: 2060, y: 360, w: 140, h: 12 },
      { x: 1200, y: 170, w: 160, h: 12 },   // lookout above the nest
    ],
    spawnPoints: [
      { x: 300, y: 560 }, { x: 2260, y: 560 }, { x: 1000, y: 640 }, { x: 1560, y: 640 },
      { x: 480, y: 560 }, { x: 2080, y: 560 }, { x: 1280, y: 460 }, { x: 1680, y: 640 },
    ],
    dropRange: { min: 200, max: 2360 },
    accent: '#54452f',
  },
  {
    id: 'sawmill',
    name: 'Sawmill',
    // Standard-size hazard arena: two floor saws flank a central bounce pad
    // that launches you to the high perch.
    solids: [{ x: 120, y: 620, w: 1040, h: 100 }],
    platforms: [
      { x: 250, y: 470, w: 200, h: 12 },
      { x: 830, y: 470, w: 200, h: 12 },
      { x: 540, y: 340, w: 200, h: 12 }, // high center (reach via bounce pad)
      { x: 300, y: 240, w: 160, h: 12 }, // upper catwalks
      { x: 820, y: 240, w: 160, h: 12 },
    ],
    hazards: [
      { type: 'saw', x: 470, y: 600, r: 32 },
      { type: 'saw', x: 810, y: 600, r: 32 },
      { type: 'bounce', x: 600, y: 620, w: 80, h: 14 },
    ],
    spawnPoints: [
      { x: 200, y: 620 }, { x: 1080, y: 620 }, { x: 340, y: 620 }, { x: 940, y: 620 },
      { x: 350, y: 470 }, { x: 930, y: 470 }, { x: 380, y: 240 }, { x: 900, y: 240 },
    ],
    dropRange: { min: 200, max: 1080 },
    accent: '#4a4038',
  },
  {
    id: 'foundry',
    name: 'The Foundry',
    width: 2200,
    // Wide industrial floor split by two saw-topped divider walls; side bounce
    // pads fling you up onto the flanking platforms, a floor saw guards the
    // sunken middle.
    solids: [
      { x: 80, y: 600, w: 520, h: 120 },   // left ground
      { x: 900, y: 640, w: 400, h: 80 },   // sunken middle
      { x: 1600, y: 600, w: 520, h: 120 }, // right ground
      { x: 720, y: 460, w: 60, h: 260 },   // left divider wall
      { x: 1420, y: 460, w: 60, h: 260 },  // right divider wall
    ],
    platforms: [
      { x: 560, y: 470, w: 180, h: 12 },
      { x: 1460, y: 470, w: 180, h: 12 },
      { x: 980, y: 440, w: 240, h: 12 }, // center overpass
      { x: 300, y: 400, w: 160, h: 12 }, // side ascents
      { x: 1740, y: 400, w: 160, h: 12 },
      { x: 980, y: 250, w: 200, h: 12 }, // high gantry over the middle
    ],
    hazards: [
      { type: 'saw', x: 1100, y: 620, r: 34 }, // sunken-middle gate
      { type: 'saw', x: 750, y: 430, r: 30 },  // atop left wall
      { type: 'saw', x: 1450, y: 430, r: 30 }, // atop right wall
      { type: 'bounce', x: 300, y: 600, w: 90, h: 14 },
      { type: 'bounce', x: 1810, y: 600, w: 90, h: 14 },
    ],
    spawnPoints: [
      { x: 200, y: 600 }, { x: 2000, y: 600 }, { x: 960, y: 640 }, { x: 1240, y: 640 },
      { x: 480, y: 600 }, { x: 1720, y: 600 }, { x: 620, y: 470 }, { x: 1580, y: 470 },
    ],
    dropRange: { min: 150, max: 2050 },
    accent: '#4a4038',
  },
  {
    id: 'gauntlet',
    name: 'The Gauntlet',
    width: 2560,
    // Longest map: a run of ledges across two pits, traversed by bounce pads,
    // with saws gating the approaches and the high central perch.
    solids: [
      { x: 60, y: 600, w: 420, h: 120 },    // left start
      { x: 700, y: 640, w: 300, h: 80 },    // pit ledge 1
      { x: 1180, y: 600, w: 240, h: 120 },  // central pillar
      { x: 1620, y: 640, w: 300, h: 80 },   // pit ledge 2
      { x: 2100, y: 600, w: 400, h: 120 },  // right end
    ],
    platforms: [
      { x: 500, y: 460, w: 160, h: 12 },
      { x: 1000, y: 420, w: 180, h: 12 },
      { x: 1440, y: 420, w: 180, h: 12 },
      { x: 1940, y: 460, w: 160, h: 12 },
      { x: 1180, y: 300, w: 240, h: 12 }, // high center perch
      { x: 300, y: 320, w: 150, h: 12 },  // tall end climbs
      { x: 2110, y: 320, w: 150, h: 12 },
      { x: 1200, y: 160, w: 200, h: 12 }, // summit above the perch
    ],
    hazards: [
      { type: 'bounce', x: 780, y: 640, w: 90, h: 14 },
      { type: 'bounce', x: 1700, y: 640, w: 90, h: 14 },
      { type: 'bounce', x: 1250, y: 600, w: 100, h: 14 }, // pillar → perch
      { type: 'saw', x: 600, y: 580, r: 30 },   // over pit 1
      { type: 'saw', x: 2000, y: 580, r: 30 },  // over pit 2
      { type: 'saw', x: 1180, y: 570, r: 32 },  // guards the pillar top
    ],
    spawnPoints: [
      { x: 160, y: 600 }, { x: 2400, y: 600 }, { x: 720, y: 640 }, { x: 1830, y: 640 },
      { x: 330, y: 600 }, { x: 2250, y: 600 }, { x: 940, y: 640 }, { x: 1390, y: 600 },
    ],
    dropRange: { min: 150, max: 2400 },
    accent: '#3c4a4a',
  },
  // --- Saber Duel arenas (tag: 'saber') ------------------------------------------
  // Sci-fi duelling grounds, played only in Saber Duel. Every one seats 8.
  {
    id: 'outpost',
    name: 'Desert Outpost',
    tag: 'saber',
    // A clean duel courtyard under twin suns. Low side awnings create flanks
    // without hiding fighters behind walls; the upper perch has two approaches.
    solids: [
      { x: 80, y: 600, w: 1120, h: 120 },
    ],
    platforms: [
      { x: 530, y: 380, w: 220, h: 12 },
    ],
    movingPlatforms: [
      { id: 'awning-left', x: 260, endX: 330, y: 490, w: 240, h: 12 },
      { id: 'awning-right', x: 780, endX: 710, y: 490, w: 240, h: 12 },
    ],
    mechanicHint: 'Shifting awnings open new approaches to the upper perch.',
    spawnPoints: [
      { x: 130, y: 600 }, { x: 1150, y: 600 }, { x: 420, y: 600 }, { x: 860, y: 600 },
      { x: 280, y: 600 }, { x: 1000, y: 600 }, { x: 550, y: 600 }, { x: 730, y: 600 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#a8743f',
    theme: {
      sky: ['#f3a65b', '#6b3426'],
      haze: '#f0a462',
      stars: false,
      edge: '#d9a56b',
      suns: [
        { x: 0.7, y: 0.2, r: 34, color: '#fff1c4' },
        { x: 0.8, y: 0.3, r: 22, color: '#ffc98a' },
      ],
    },
  },
  {
    id: 'refinery',
    name: 'Lava Refinery',
    tag: 'saber',
    // Landing pads either side of a lava pool, linked by catwalks and a
    // pillar standing in the melt. Touch the lava and you're done.
    solids: [
      { x: 60, y: 560, w: 300, h: 160 },   // west landing pad
      { x: 920, y: 560, w: 300, h: 160 },  // east landing pad
      { x: 580, y: 520, w: 120, h: 200 },  // pillar in the lava
    ],
    platforms: [
      { x: 380, y: 450, w: 160, h: 12 },   // catwalks over the pool
      { x: 740, y: 450, w: 160, h: 12 },
      { x: 560, y: 330, w: 160, h: 12 },   // control gantry
      { x: 140, y: 380, w: 160, h: 12 },
      { x: 980, y: 380, w: 160, h: 12 },
    ],
    hazards: [
      { type: 'lava', x: 360, y: 640, w: 560, h: 80, surge: 160 },
    ],
    mechanicHint: 'Lava surges after a two-second warning. Get above the marked line!',
    spawnPoints: [
      { x: 120, y: 560 }, { x: 1160, y: 560 }, { x: 300, y: 560 }, { x: 980, y: 560 },
      { x: 640, y: 520 }, { x: 460, y: 450 }, { x: 820, y: 450 }, { x: 640, y: 330 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#3d2723',
    theme: {
      sky: ['#3b0f0c', '#140605'],
      haze: '#5a1a10',
      stars: false,
      edge: '#8a4a32',
      glows: [{ x: 640, y: 700, r: 520, color: 'rgba(255, 110, 30, 0.35)' }],
    },
  },
  {
    id: 'reactor',
    mechanicHint: 'Ride the elevators, jump off, or press down to drop through.',
    name: 'Reactor Shaft',
    tag: 'saber',
    height: 1080, // tall: the camera pans down the shaft
    // A bottomless reactor shaft splits the station floor. Catwalks bridge
    // it; fall in and you don't come back.
    solids: [
      { x: 100, y: 860, w: 420, h: 220 },  // west deck
      { x: 760, y: 860, w: 420, h: 220 },  // east deck
      { x: 100, y: 640, w: 260, h: 40 },   // upper ledges
      { x: 920, y: 640, w: 260, h: 40 },
    ],
    platforms: [
      { x: 520, y: 760, w: 240, h: 12 },   // lower bridge over the shaft
      { x: 400, y: 520, w: 180, h: 12 },
      { x: 700, y: 520, w: 180, h: 12 },
      { x: 540, y: 380, w: 200, h: 12 },   // upper bridge
      { x: 200, y: 420, w: 160, h: 12 },
      { x: 920, y: 420, w: 160, h: 12 },
    ],
    movingPlatforms: [
      { id: 'lift-left', x: 365, y: 760, endY: 440, w: 145, h: 14 },
      { id: 'lift-right', x: 770, y: 440, endY: 760, w: 145, h: 14 },
    ],
    spawnPoints: [
      { x: 200, y: 860 }, { x: 1080, y: 860 }, { x: 420, y: 860 }, { x: 860, y: 860 },
      { x: 230, y: 640 }, { x: 1050, y: 640 }, { x: 640, y: 760 }, { x: 640, y: 380 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#26303f',
    theme: {
      sky: ['#0b1626', '#04070d'],
      haze: '#0b1626',
      edge: '#6f86a8',
      glows: [
        { x: 640, y: 1100, r: 520, color: 'rgba(90, 200, 255, 0.6)' },
        { x: 640, y: 1100, r: 200, color: 'rgba(210, 245, 255, 0.75)' },
      ],
    },
  },
  {
    id: 'icebase',
    name: 'Ice Base',
    tag: 'saber',
    // A frozen rebel-style base: snow bunkers, a shield generator in the
    // middle, and launch pads that throw you up to the high gantry.
    solids: [
      { x: 60, y: 600, w: 1160, h: 120 },  // snowfield
      { x: 340, y: 520, w: 80, h: 80 },    // west bunker
      { x: 860, y: 520, w: 80, h: 80 },    // east bunker
      { x: 580, y: 480, w: 120, h: 120 },  // shield generator
    ],
    platforms: [
      { x: 180, y: 420, w: 160, h: 12 },
      { x: 940, y: 420, w: 160, h: 12 },
      { x: 520, y: 340, w: 240, h: 12 },   // high gantry
    ],
    hazards: [
      { type: 'bounce', x: 460, y: 600, w: 80, h: 14, boostPhase: 0 },
      { type: 'bounce', x: 740, y: 600, w: 80, h: 14, boostPhase: 180 },
    ],
    iceSurfaces: [{ x: 100, y: 600, w: 220, h: 7 }, { x: 960, y: 600, w: 220, h: 7 }],
    mechanicHint: 'Blue ice carries momentum. Launch pads alternate boosted jumps.',
    spawnPoints: [
      { x: 120, y: 600 }, { x: 1160, y: 600 }, { x: 260, y: 600 }, { x: 1020, y: 600 },
      { x: 380, y: 520 }, { x: 900, y: 520 }, { x: 640, y: 480 }, { x: 640, y: 340 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#9fb3c8',
    theme: {
      sky: ['#7f9bbd', '#d6e2ee'],
      haze: '#c3d3e4',
      stars: false,
      edge: '#eef4fa',
      snow: true,
    },
  },
  {
    id: 'treetops',
    mechanicHint: 'Rope bridges crack underfoot, collapse, then rebuild. Keep moving!',
    name: 'Treetop Village',
    tag: 'saber',
    width: 1600,
    // A forest-moon village at night: tree-house decks joined by rope
    // bridges and branches. There's no ground below, so a fall is fatal.
    solids: [
      { x: 80, y: 520, w: 260, h: 40 },    // west deck
      { x: 500, y: 440, w: 240, h: 40 },   // inner decks
      { x: 860, y: 440, w: 240, h: 40 },
      { x: 1260, y: 520, w: 260, h: 40 },  // east deck
      { x: 170, y: 560, w: 80, h: 160 },   // trunks under the decks
      { x: 580, y: 480, w: 80, h: 240 },
      { x: 940, y: 480, w: 80, h: 240 },
      { x: 1350, y: 560, w: 80, h: 160 },
    ],
    platforms: [
      { id: 'bridge-0', x: 340, y: 480, w: 160, h: 12, breakable: true },
      { id: 'bridge-1', x: 740, y: 440, w: 120, h: 12, breakable: true },
      { id: 'bridge-2', x: 1100, y: 480, w: 160, h: 12, breakable: true },
      { x: 200, y: 360, w: 160, h: 12 },   // branches
      { x: 1240, y: 360, w: 160, h: 12 },
      { x: 640, y: 300, w: 320, h: 12 },   // canopy lookout
    ],
    spawnPoints: [
      { x: 140, y: 520 }, { x: 1460, y: 520 }, { x: 280, y: 520 }, { x: 1320, y: 520 },
      { x: 560, y: 440 }, { x: 1040, y: 440 }, { x: 800, y: 440 }, { x: 800, y: 300 },
    ],
    dropRange: { min: 150, max: 1450 },
    accent: '#4a3522',
    theme: {
      sky: ['#1d3b2a', '#08140d'],
      haze: '#123020',
      edge: '#9a7a4e',
      glows: [
        { x: 210, y: 500, r: 170, color: 'rgba(255, 190, 90, 0.28)' },
        { x: 1390, y: 500, r: 170, color: 'rgba(255, 190, 90, 0.28)' },
        { x: 800, y: 420, r: 220, color: 'rgba(255, 190, 90, 0.18)' },
      ],
      particles: { color: '#e9ff7a', count: 40, speed: 10, size: 2 },
    },
  },
  {
    id: 'clouds',
    mechanicHint: 'Landing pads drift toward the plaza and back. Time your crossings.',
    name: 'Cloud Colony',
    tag: 'saber',
    // A mining colony floating above a sunset cloud sea: a central plaza with
    // a tower, landing pads either side, walkways and spires above.
    solids: [
      { x: 440, y: 520, w: 400, h: 50 },   // central plaza
      { id: 'island-left', x: 100, y: 440, w: 220, h: 40, motion: { dx: 70 } },
      { id: 'island-right', x: 960, y: 440, w: 220, h: 40, motion: { dx: -70 } },
      { x: 600, y: 380, w: 80, h: 140 },   // plaza tower
    ],
    platforms: [
      { x: 320, y: 480, w: 120, h: 12 },   // walkways out to the pads
      { x: 840, y: 480, w: 120, h: 12 },
      { x: 220, y: 300, w: 160, h: 12 },   // spires
      { x: 900, y: 300, w: 160, h: 12 },
      { x: 560, y: 240, w: 160, h: 12 },   // above the tower
    ],
    spawnPoints: [
      { x: 160, y: 440 }, { x: 1120, y: 440 }, { x: 270, y: 440 }, { x: 1010, y: 440 },
      { x: 490, y: 520 }, { x: 790, y: 520 }, { x: 640, y: 380 }, { x: 640, y: 240 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#c9d1df',
    theme: {
      sky: ['#f6a79c', '#7a68c2'],
      haze: '#e2aec6',
      stars: false,
      edge: '#f7f2ea',
      suns: [{ x: 0.18, y: 0.6, r: 46, color: '#ffdcae' }],
      clouds: '#f8d3dc',
    },
  },
  {
    id: 'hangar',
    mechanicHint: 'The shuttle lifts and lands. Fight on its hull or flank underneath.',
    name: 'Hangar Bay',
    tag: 'saber',
    // A starship hangar with a lifting shuttle. Its underside stays far enough
    // above the floor for a fighter to pass beneath even on compact layouts.
    solids: [
      { x: 60, y: 620, w: 1160, h: 100 },  // deck
      { id: 'shuttle-hull', x: 480, y: 520, w: 320, h: 20, motion: { dy: -100 } },
      { id: 'shuttle-cockpit', x: 560, y: 480, w: 160, h: 40, motion: { dy: -100 } },
      { x: 160, y: 560, w: 80, h: 60 },    // cargo crates
      { x: 1040, y: 560, w: 80, h: 60 },
    ],
    platforms: [
      { x: 120, y: 440, w: 220, h: 12 },   // side catwalks
      { x: 940, y: 440, w: 220, h: 12 },
      { x: 400, y: 340, w: 160, h: 12 },
      { x: 720, y: 340, w: 160, h: 12 },
      { x: 540, y: 220, w: 200, h: 12 },   // control gantry
    ],
    spawnPoints: [
      { x: 110, y: 620 }, { x: 1170, y: 620 }, { x: 340, y: 620 }, { x: 940, y: 620 },
      { x: 200, y: 560 }, { x: 1080, y: 560 }, { x: 520, y: 520 }, { x: 760, y: 520 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#2b3240',
    theme: {
      sky: ['#04050c', '#0b1022'],
      haze: '#0b1022',
      edge: '#9aa6b8',
      suns: [{ x: 0.78, y: 0.26, r: 90, color: '#5f9bd6' }], // the planet outside
      glows: [{ x: 640, y: 620, r: 300, color: 'rgba(120, 180, 255, 0.2)' }],
    },
  },
  {
    id: 'crystals',
    mechanicHint: 'Slash glowing crystal barriers to open shortcuts. They regrow when clear.',
    name: 'Crystal Mine',
    tag: 'saber',
    // A cave lit by glowing crystals. Two grinders churn in the low floor
    // between the ledges; the pillar between them is the safe way across.
    solids: [
      { x: 60, y: 580, w: 360, h: 140 },   // west ledge
      { x: 860, y: 580, w: 360, h: 140 },  // east ledge
      { x: 420, y: 660, w: 440, h: 60 },   // low floor
      { x: 600, y: 540, w: 80, h: 120 },   // stalagmite pillar
      { id: 'crystal-left', x: 360, y: 492, w: 38, h: 88, crystal: true },
      { id: 'crystal-right', x: 882, y: 492, w: 38, h: 88, crystal: true },
    ],
    platforms: [
      { x: 440, y: 470, w: 120, h: 12 },
      { x: 720, y: 470, w: 120, h: 12 },
      { x: 200, y: 420, w: 160, h: 12 },
      { x: 920, y: 420, w: 160, h: 12 },
      { x: 560, y: 330, w: 160, h: 12 },
    ],
    hazards: [
      { type: 'saw', x: 495, y: 650, r: 28 },  // mining grinders
      { type: 'saw', x: 785, y: 650, r: 28 },
    ],
    spawnPoints: [
      { x: 120, y: 580 }, { x: 1160, y: 580 }, { x: 330, y: 580 }, { x: 950, y: 580 },
      { x: 640, y: 540 }, { x: 500, y: 470 }, { x: 780, y: 470 }, { x: 640, y: 330 },
    ],
    dropRange: { min: 150, max: 1130 },
    accent: '#2c2140',
    theme: {
      sky: ['#1a0f2e', '#06030d'],
      haze: '#1a0f2e',
      stars: false,
      edge: '#b48cff',
      glows: [
        { x: 240, y: 600, r: 230, color: 'rgba(180, 120, 255, 0.28)' },
        { x: 1040, y: 600, r: 230, color: 'rgba(180, 120, 255, 0.28)' },
        { x: 640, y: 700, r: 280, color: 'rgba(110, 220, 255, 0.22)' },
      ],
      particles: { color: '#dcc6ff', count: 35, speed: 6, size: 1.6 },
    },
  },
  {
    id: 'dojo', name: 'Moonlit Dojo', tag: 'survival', width: 1536,
    solids: [
      { x: 0, y: 600, w: 1536, h: 120 },
      { x: -40, y: -200, w: 40, h: 920 },
      { x: 1536, y: -200, w: 40, h: 920 },
    ],
    platforms: [
      { x: 250, y: 480, w: 220, h: 12 },
      { x: 1066, y: 480, w: 220, h: 12 },
      { x: 658, y: 390, w: 220, h: 12 },
      { x: 658, y: 510, w: 220, h: 12 },
      { x: 60, y: 360, w: 180, h: 12 }, { x: 1296, y: 360, w: 180, h: 12 },
      { x: 300, y: 250, w: 210, h: 12 }, { x: 1026, y: 250, w: 210, h: 12 },
      { x: 658, y: 270, w: 220, h: 12 }, { x: 658, y: 140, w: 220, h: 12 },
    ],
    spawnPoints: Array.from({ length: 8 }, (_, i) => ({ x: 320 + i * 128, y: 600 })),
    enemySpawns: [{ x: 80, y: 600 }, { x: 1456, y: 600 },
      {x:140,y:360},{x:1396,y:360},{x:400,y:250},{x:1136,y:250},
      {x:768,y:140},{x:360,y:480},{x:1176,y:480}],
    dropRange: { min: 100, max: 1436 }, accent: '#392c43',
    mechanicHint: 'Block heavy strikes · Parry blaster bolts · Use balconies · Protect the wave objective',
    theme: { sky: ['#15162e', '#493451'], haze: '#30253f', edge: '#be9b76',
      suns: [{ x: 0.78, y: 0.2, r: 44, color: '#eee4cc' }],
      particles: { color: '#ffb7cd', count: 28, speed: 8, size: 2 } },
  },
];

LEVELS.push({
  id: 'dustwater', name: 'Dustwater Gulch', tag: 'western', width: 1760, height: 900,
  solids: [
    {x:0,y:780,w:1760,h:120},
    {x:475,y:690,w:65,h:90}, {x:875,y:710,w:80,h:70},
    {x:1360,y:680,w:70,h:100},
    {x:240,y:740,w:48,h:40,cover:'barrel'}, {x:1190,y:740,w:48,h:40,cover:'barrel'},
    {x:1530,y:740,w:48,h:40,cover:'barrel'},
  ],
  platforms: [
    {x:60,y:650,w:140,h:14},
    {x:140,y:540,w:300,h:14}, {x:160,y:420,w:260,h:14},
    {x:540,y:590,w:180,h:14}, {x:560,y:420,w:240,h:14},
    {x:870,y:510,w:240,h:14}, {x:930,y:330,w:180,h:14},
    {x:1180,y:560,w:220,h:14}, {x:1220,y:430,w:220,h:14},
    {x:1490,y:570,w:170,h:14}, {x:1500,y:430,w:160,h:14},
    {x:1510,y:290,w:160,h:14},
  ],
  spawnPoints: [
    {x:90,y:780}, {x:400,y:780}, {x:740,y:780}, {x:1140,y:780}, {x:1650,y:780},
    {x:260,y:420}, {x:650,y:420}, {x:1020,y:330}, {x:1320,y:430}, {x:1590,y:290},
  ],
  dropRange:{min:80,max:1680},accent:'#b7753f',
  mechanicHint:'Click/F fires · R reloads · Right-click/E hat deflect · Shift roll · C crouch',
  theme:{sky:['#dca56a','#f4d7a3'],haze:'#be8451',edge:'#f7d794',
    suns:[{x:0.8,y:0.21,r:45,color:'#fff2c2'}]},
});

LEVELS.push({
  id:'frontier-express',name:'Frontier Express',tag:'western',width:2240,height:1040,
  solids:[
    ...[80,620,1160,1700].map(x=>({x,y:740,w:420,h:70})),
    ...[340,880,1420,1960].map(x=>({x,y:700,w:48,h:40,cover:'barrel'})),
    // Closed carriage doors break the deck firing lane; jump or take a roof route.
    ...[280,820,1360,1900].map(x=>({x,y:628,w:28,h:112,cover:'door'})),
    {x:360,y:408,w:34,h:82,cover:'chimney'},
    {x:920,y:428,w:34,h:82,cover:'chimney'},
    {x:1450,y:388,w:34,h:82,cover:'chimney'},
    {x:2020,y:398,w:45,h:102,cover:'chimney'},
  ],
  platforms:[
    ...[500,1040,1580].map(x=>({x,y:740,w:120,h:14})),
    {x:110,y:610,w:150,h:14},{x:180,y:490,w:270,h:14},
    {x:650,y:620,w:130,h:14},{x:710,y:510,w:280,h:14},
    {x:1190,y:600,w:130,h:14},{x:1250,y:470,w:280,h:14},
    {x:1730,y:610,w:130,h:14},{x:1780,y:500,w:290,h:14},
  ],
  spawnPoints:[{x:140,y:740},{x:440,y:740},{x:680,y:740},{x:980,y:740},
    {x:1220,y:740},{x:1520,y:740},{x:1760,y:740},{x:2060,y:740},
    {x:320,y:490},{x:850,y:510},{x:1390,y:470},{x:1920,y:500}],
  dropRange:{min:120,max:2100},accent:'#6c4933',
  mechanicHint:'Doors block deck shots · Chimneys cover the roofs · Jump around cover · Shift roll · C crouch',
  theme:{sky:['#cc8d51','#f4cd96'],haze:'#9a5f3d',edge:'#c69b60',stars:false,
    suns:[{x:0.78,y:0.22,r:48,color:'#ffe7ae'}]},
});

// Indices of the levels a mode plays: those tagged with the mode's levelTag,
// or every untagged level when the mode has none.
export function levelPool(levelTag) {
  const pool = [];
  LEVELS.forEach((level, i) => {
    if ((level.tag ?? null) === (levelTag ?? null)) pool.push(i);
  });
  return pool.length ? pool : LEVELS.map((_, i) => i);
}

export function getLevel(index) {
  return LEVELS[index] ?? LEVELS[0];
}

// World size of a level; older levels omit width/height and get the view size.
export function worldSize(level) {
  return { width: level.width ?? STAGE.width, height: level.height ?? STAGE.height };
}

// Kill boundaries sit a fixed margin outside the level's world.
export function blastBounds(level) {
  const { width, height } = worldSize(level);
  return {
    left: -BLAST_MARGIN.side,
    right: width + BLAST_MARGIN.side,
    top: -BLAST_MARGIN.top,
    bottom: height + BLAST_MARGIN.bottom,
  };
}
