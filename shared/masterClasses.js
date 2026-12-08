export const MASTER_CLASSES = {
  duelist: { id: 'duelist', name: 'Duelist', weapon: 'Single saber', passive: 'Riposte', control: 'Guard',
    description: 'Your guard has an easier parry window. Parrying gives your next slash half recovery for two seconds.' },
  twinblade: { id: 'twinblade', name: 'Twinblade', weapon: 'Two sabers', passive: 'Split Throw', control: 'Q',
    description: 'Throw one saber with Q and keep the other for melee and blocking. Each throw costs one charge.' },
  sentinel: { id: 'sentinel', name: 'Sentinel', weapon: 'Double-bladed staff', passive: 'Deflecting Spin', control: 'Guard',
    description: 'While guarding, spin your staff to return thrown sabers from any direction. Melee from behind still hits.' },
};
export const masterClass = id => Object.hasOwn(MASTER_CLASSES, id) ? MASTER_CLASSES[id] : MASTER_CLASSES.sentinel;
export const hasStaff = f => f.isMaster && (!f.masterClassId || f.masterClassId === 'sentinel');
export const RIPOSTE_READY_FRAMES = 120;
export const DUELIST_PARRY_WINDOW = 24;
