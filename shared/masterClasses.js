export const MASTER_CLASSES = {
  duelist: { id: 'duelist', name: 'Duelist', weapon: 'Single saber', ability: 'Riposte',
    description: 'R raises a brief frontal parry. A successful parry gives your next slash half recovery.',
    cooldown: 300, duration: 24 },
  twinblade: { id: 'twinblade', name: 'Twinblade', weapon: 'Two sabers', ability: 'Split Throw',
    description: 'R throws one saber for free while you keep the other for melee and blocking.',
    cooldown: 360, duration: 0 },
  sentinel: { id: 'sentinel', name: 'Sentinel', weapon: 'Double-bladed staff', ability: 'Deflecting Spin',
    description: 'R spins your staff, returning thrown sabers from any direction. Melee still gets through.',
    cooldown: 420, duration: 60 },
};
export const masterClass = id => Object.hasOwn(MASTER_CLASSES, id) ? MASTER_CLASSES[id] : MASTER_CLASSES.sentinel;
export const hasStaff = f => f.isMaster && (!f.masterClassId || f.masterClassId === 'sentinel');
export const RIPOSTE_READY_FRAMES = 120;
