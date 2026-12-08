export const MASTER_CLASSES = {
  duelist: { id: 'duelist', name: 'Duelist', weapon: 'Single saber', passive: 'Riposte', control: 'Guard',
    description: 'Your guard has an easier parry window. Parrying gives your next slash half recovery for two seconds.',
    force: { id: 'pull', name: 'Force Pull', cooldown: 360, windup: 12, range: 300, power: 11,
      description: 'Pull an opponent in front of you closer. Guarding resists it; walls block it.' } },
  twinblade: { id: 'twinblade', name: 'Twinblade', weapon: 'Two sabers', passive: 'Split Throw', control: 'Q',
    description: 'Throw one saber with Q and keep the other for melee and blocking. Each throw costs one charge.',
    force: { id: 'leap', name: 'Force Leap', cooldown: 300, windup: 6, horizontal: 11, vertical: 17,
      description: 'Launch upward and toward your aim. You remain vulnerable to attacks.' } },
  sentinel: { id: 'sentinel', name: 'Sentinel', weapon: 'Double-bladed staff', passive: 'Deflecting Spin', control: 'Guard',
    description: 'While guarding, spin your staff to return thrown sabers from any direction. Melee from behind still hits.',
    force: { id: 'push', name: 'Force Push', cooldown: 360, windup: 12, range: 210, power: 16,
      description: 'Shove an opponent in front of you away. Guarding resists it; walls block it.' } },
};
export const masterClass = id => Object.hasOwn(MASTER_CLASSES, id) ? MASTER_CLASSES[id] : MASTER_CLASSES.sentinel;
export const hasStaff = f => f.isMaster && (!f.masterClassId || f.masterClassId === 'sentinel');
export const RIPOSTE_READY_FRAMES = 120;
export const DUELIST_PARRY_WINDOW = 24;
export const FORCE_CONE_DOT = 0.4;
export const FORCE_GUARD_FACTOR = 0.25;
export const FORCE_LIFT = 4;
