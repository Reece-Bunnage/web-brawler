// Weapon definitions — data-driven; the sim has no per-gun logic.
//
// Weapon shape:
// {
//   id, name,
//   auto,               // true = fires repeatedly while shoot held
//   fireCooldown,       // frames between shots
//   damage,             // per projectile
//   knockback,          // velocity impulse applied to the victim along the shot
//   recoil,             // velocity impulse applied to the shooter, opposite aim
//   projectileSpeed,    // px/frame
//   projectileCount,    // pellets per trigger pull
//   spread,             // max aim deviation in radians (uniform, symmetric)
//   projectileLife,     // frames before a projectile despawns
//   gravityFactor,      // fraction of GRAVITY applied to the projectile
//   explosive,          // rockets: explode on any contact
//   explosionRadius, explosionDamage, explosionKnockback,  // explosive only
//   barrel,             // muzzle distance from fighter center (render + spawn)
// }

export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'Pistol',
    auto: false, fireCooldown: 14,
    damage: 15, knockback: 3, recoil: 0.8,
    projectileSpeed: 18, projectileCount: 1, spread: 0.015,
    projectileLife: 90, gravityFactor: 0,
    explosive: false, barrel: 26,
  },
  uzi: {
    id: 'uzi', name: 'Uzi',
    auto: true, fireCooldown: 5,
    damage: 6, knockback: 1.6, recoil: 0.5,
    projectileSpeed: 16, projectileCount: 1, spread: 0.09,
    projectileLife: 80, gravityFactor: 0,
    explosive: false, barrel: 24,
  },
  shotgun: {
    id: 'shotgun', name: 'Shotgun',
    auto: false, fireCooldown: 38,
    damage: 8, knockback: 4.5, recoil: 4,
    projectileSpeed: 14, projectileCount: 5, spread: 0.22,
    projectileLife: 26, gravityFactor: 0,
    explosive: false, barrel: 30,
  },
  bazooka: {
    id: 'bazooka', name: 'Bazooka',
    auto: false, fireCooldown: 55,
    damage: 0,               // rocket damage is all in the explosion
    knockback: 0, recoil: 3,
    projectileSpeed: 9, projectileCount: 1, spread: 0,
    projectileLife: 180, gravityFactor: 0.12,
    explosive: true, explosionRadius: 85, explosionDamage: 55, explosionKnockback: 11,
    barrel: 34,
  },
  grenade: {
    id: 'grenade', name: 'Grenades',
    // Lobbed with a heavy arc; detonates on first contact (fighter or stage).
    auto: false, fireCooldown: 45,
    damage: 0, knockback: 0, recoil: 1,
    projectileSpeed: 12, projectileCount: 1, spread: 0,
    projectileLife: 200, gravityFactor: 0.5,
    explosive: true, explosionRadius: 75, explosionDamage: 45, explosionKnockback: 10,
    barrel: 22,
  },
  saber: {
    id: 'saber', name: 'Saber',
    // Melee: no projectiles — swings resolve in stepSaberHits (simulation.js).
    // One hit kills, but a victim who is mid-swing (swingFrames > 0) CLASHES
    // instead: no damage, both fighters shoved apart. Saber-mode only; the
    // `melee` flag keeps it out of the sky-drop pool.
    melee: true,
    auto: false, fireCooldown: 24,
    damage: 100,             // one regular fighter or half a Master
    knockback: 9,            // death impulse for the ragdoll
    range: 58,               // reach from fighter center (punch is 42)
    radius: 26,              // hit circle along the blade
    swingFrames: 9,          // active window: clash-parries incoming swings
    clashKnockback: 13,      // both fighters shoved apart on a clash
    recoil: 0, projectileSpeed: 0, projectileCount: 0, spread: 0,
    projectileLife: 0, gravityFactor: 0,
    explosive: false, barrel: 30,
  },
  sniper: {
    id: 'sniper', name: 'Sniper',
    // Hold shoot to charge (a laser sight telegraphs the line), release to fire.
    // Damage, knockback and velocity scale with charge; a full charge is a
    // near one-shot that rings you off the edge. `charge`/`chargeFrames` drive
    // the charge behavior in the sim.
    auto: false, charge: true, chargeFrames: 45,
    fireCooldown: 70,
    damage: 85, knockback: 16, recoil: 5,
    projectileSpeed: 34, projectileCount: 1, spread: 0,
    projectileLife: 60, gravityFactor: 0,
    explosive: false, barrel: 34,
  },
};

// Survival uses steel swords and finite damage; PvP sabers stay lethal.
WEAPONS.katana = { ...WEAPONS.saber, id: 'katana', name: 'Katana', damage: 60 };

// The sky-drop pool: guns only — melee weapons are mode-equipped, never drop.
WEAPONS.revolver = { ...WEAPONS.pistol, id: 'revolver', name: 'Six-shooter',
  modeOnly: true, damage: 100, knockback: 12, fireCooldown: 25,
  projectileSpeed: 8, projectileLife: 160, spread: 0, recoil: 1.1 };
WEAPONS.survivalBlaster = { ...WEAPONS.pistol, id:'survivalBlaster',name:'Raider blaster',
  modeOnly:true,damage:22,projectileSpeed:9,projectileLife:160,fireCooldown:80,spread:0,recoil:0.2 };
WEAPONS.blaster = { ...WEAPONS.pistol, id: 'blaster', name: 'Blaster rifle',
  modeOnly: true, auto: true, fireCooldown: 18, damage: 34, knockback: 3,
  projectileSpeed: 12, projectileLife: 110, spread: 0, recoil: 0.4, barrel: 34,
  magazine: 12 };
export const WEAPON_IDS = Object.keys(WEAPONS).filter((id) => !WEAPONS[id].melee && !WEAPONS[id].modeOnly);
