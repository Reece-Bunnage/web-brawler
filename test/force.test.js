import assert from 'node:assert/strict';
import { createInitialState, stepGame, predictFighterStep, EMPTY_INPUT } from '../shared/simulation.js';
import { MASTER_CLASSES } from '../shared/masterClasses.js';
import { LEVELS } from '../shared/levels.js';
import { DT, FIGHTER_HURTBOX } from '../shared/constants.js';
const controls = patch => ({...EMPTY_INPUT,...patch});
const step = (s,a={},b={}) => stepGame(s,{a:controls(a),b:controls(b)},DT);
function duel(id, x=650, index=0) {
  const s=createInitialState([{id:'a',classId:id},{id:'b',classId:'duelist'}],7,index,'master');s.phase='playing';
  for(const [id,px] of [['a',450],['b',x]])Object.assign(s.fighters[id],{x:px,y:LEVELS[index].solids[0].y-FIGHTER_HURTBOX.h/2,onGround:true});
  return s;
}
function cast(s,a={},b={}) {
  s=step(s,{force:true,aimX:1,...a},b);
  assert.ok(s.fighters.a.forceFrames>0,'power has visible wind-up');
  const windup=s.fighters.a.forceFrames;
  for(let i=0;i<windup;i++)s=step(s,{aimX:1,...a},b);
  return s;
}
for(const [id,sign] of [['duelist',-1],['sentinel',1]]) {
  let s=cast(duel(id));
  assert.equal(Math.sign(s.fighters.b.vx),sign,id+' moves opponent in correct direction');
  assert.equal(s.fighters.b.hp,200,'Force causes no direct damage');
  assert.ok(s.events.some(e=>e.type==='forceCast'));
  const full=Math.abs(s.fighters.b.vx);
  s=cast(duel(id),{},{block:true,aimX:-1});
  assert.ok(Math.abs(s.fighters.b.vx)<full/2,'facing guard resists Force');
  assert.ok(s.events.some(e=>e.type==='forceImpact'&&e.text==='RESISTED'));
  s=cast(duel(id,350));assert.equal(s.fighters.b.vx,0,'cannot affect opponent behind caster');
  s=cast(duel(id,850));assert.equal(s.fighters.b.vx,0,'range enforced');
}
let s=cast(duel('twinblade'),{aimX:-1});
assert.equal(s.fighters.a.vx,-11);assert.equal(s.fighters.a.vy,-17);assert.equal(s.fighters.a.onGround,false);
assert.equal(s.fighters.a.invulnFrames,0,'Leap grants no invulnerability');
assert.equal(s.fighters.a.jumpsRemaining,1,'Leap does not refill regular jumps');
for(const id of Object.keys(MASTER_CLASSES)) {
  s=duel(id,1000);s=step(s,{force:true,aimX:1});
  const p=structuredClone(s.fighters.a);
  for(let i=0;i<MASTER_CLASSES[id].force.windup;i++) {
    predictFighterStep(p,controls({aimX:1}),s.levelIndex,s.modeId,structuredClone(s.arena));
    s=step(s,{aimX:1});
    for(const key of ['forceFrames','forceCooldown','vx','vy','onGround'])assert.equal(p[key],s.fighters.a[key],'prediction matches '+id+' '+key);
  }
  s.phase='roundEnd';s.roundEndTimer=1;s=step(s);
  assert.equal(s.fighters.a.forceCooldown,0);assert.equal(s.fighters.a.forceFrames,0);
}
s=duel('duelist',1000);let casts=0;
for(let i=0;i<400;i++){s=step(s,{force:true,aimX:1});casts+=s.events.filter(e=>e.type==='forceCast').length;}
assert.equal(casts,1,'held key does not auto-repeat when cooldown expires');
s=step(s);s=step(s,{force:true,aimX:1});assert.ok(s.fighters.a.forceFrames>0,'release and fresh press can cast again');
s=duel('duelist');s=step(s,{force:true,aimX:1});s.fighters.a.flinchFrames=2;
for(let i=0;i<15;i++){s=step(s);assert.ok(!s.events.some(e=>e.type==='forceCast'),'hit interrupts wind-up');}
assert.ok(s.fighters.a.forceCooldown>0,'interrupted cast still spends cooldown');
s=duel('duelist',1000,7); // Tall Foundry pillar blocks the center-to-center ray.
for(const [id,x] of [['a',680],['b',820]])Object.assign(s.fighters[id],{x,y:570,onGround:false});
s=cast(s);assert.equal(s.fighters.b.vx,0,'Force cannot pass through solid wall');
const classic=createInitialState([{id:'a'},{id:'b'}],7,0,'classic');classic.phase='playing';
assert.equal(step(classic,{force:true}).fighters.a.forceCooldown,0,'powers are restricted to Master Duel');
console.log('Force powers: direction, range, resistance, walls, leap, interrupts, cooldowns, prediction and resets passed.');
