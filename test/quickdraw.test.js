import assert from 'node:assert/strict';
import {createInitialState,stepGame,predictFighterStep,EMPTY_INPUT} from '../shared/simulation.js';
import {LEVELS} from '../shared/levels.js';
import {QUICKDRAW} from '../shared/quickdraw.js';
import {DT,FIGHTER_HURTBOX} from '../shared/constants.js';
import {WEAPONS,WEAPON_IDS} from '../shared/weapons.js';
const input=p=>({...EMPTY_INPUT,...p});
const step=(s,a={},b={})=>stepGame(s,{a:input(a),b:input(b)},DT);
const run=(s,n,a={},b={})=>{for(let i=0;i<n;i++)s=step(s,a,b);return s};
function duel(){const s=createInitialState([{id:'a'},{id:'b'}],7,0,'quickdraw');s.phase='playing';
  for(const [id,x] of [['a',400],['b',700]])Object.assign(s.fighters[id],{x,y:LEVELS[0].solids[0].y-FIGHTER_HURTBOX.h/2,onGround:true});return s;}
const times=new Set(),spawns=new Set();
for(let seed=1;seed<=20;seed++){
  let s=createInitialState(Array.from({length:8},(_,i)=>({id:'p'+i})),seed,null,'quickdraw');
  assert.equal(LEVELS[s.levelIndex].tag,'western');times.add(s.countdownTimer);spawns.add(s.fighters.p0.x+','+s.fighters.p0.y);
  assert.equal(new Set(Object.values(s.fighters).map(f=>f.x+','+f.y)).size,8);
  for(const f of Object.values(s.fighters)){
    const level=LEVELS[s.levelIndex],feet=f.y+FIGHTER_HURTBOX.h/2;
    assert.ok([...level.solids,...level.platforms].some(r=>feet===r.y&&f.x>r.x&&f.x<r.x+r.w),'spawn has safe support');
    assert.ok(!level.solids.some(r=>f.x>r.x&&f.x<r.x+r.w&&f.y>r.y&&f.y<r.y+r.h),'spawn is not inside cover');
  }
}
assert.ok(times.size>5&&spawns.size>5,'spawn assignment and DRAW timing vary');
let s=createInitialState([{id:'a'},{id:'b'}],7,null,'quickdraw'),initial=structuredClone(s.fighters);
while(s.phase==='countdown')s=step(s,{shoot:true,right:true,jump:true,block:true});
assert.equal(s.fighters.a.x,initial.a.x);assert.equal(s.fighters.a.y,initial.a.y);
assert.equal(s.fighters.a.ammo,6);assert.equal(s.projectiles.length,0);
assert.ok(s.events.some(e=>e.type==='roundStart'&&e.quickdraw));
assert.equal(s.quickdraw.drawTick,s.tick);
s=step(s,{shoot:true});assert.equal(s.projectiles.length,0,'held pre-DRAW fire does not sneak through');
s=step(s);s=step(s,{shoot:true,aimX:1});assert.equal(s.fighters.a.ammo,5);

s=duel();s=step(s,{shoot:true,aimX:1});assert.equal(s.projectiles[0].vx,8,'bullets have reactable travel time');
s=run(s,50);assert.equal(s.fighters.b.alive,false,'one revolver hit eliminates');assert.equal(s.fighters.a.kills,1);
s=duel();s=step(s,{shoot:true,aimX:1});s=run(s,10);s=step(s,{}, {jump:true});s=run(s,40);
assert.equal(s.fighters.b.alive,true,'jump can dodge the same shot');

s=duel();
for(let shot=0;shot<6;shot++){s=step(s,{shoot:true,aimX:-1});s=run(s,26);}
assert.equal(s.fighters.a.ammo,0);
s=step(s,{shoot:true,aimX:-1});assert.ok(s.events.some(e=>e.type==='dryFire'));
s=step(s,{force:true});assert.equal(s.fighters.a.reloadFrames,90);
s=step(s,{block:true,shoot:true});assert.equal(s.fighters.a.hatFrames,0,'cannot deflect during reload');
s=run(s,89);assert.equal(s.fighters.a.ammo,6);assert.equal(s.fighters.a.reloadFrames,0);

const bullet=(s,x,vx)=>s.projectiles.push({id:99,ownerId:'a',weaponId:'revolver',x,y:s.fighters.b.y,vx,vy:0,life:100});
s=duel();s.fighters.b.x=600;bullet(s,570,8);
s=step(s,{}, {block:true,aimX:-1});
assert.ok(s.events.some(e=>e.type==='bulletDeflect'));assert.equal(s.projectiles[0].ownerId,'b');
assert.equal(s.fighters.b.hatFrames,0,'hat flick catches one bullet');
s=run(s,40);assert.equal(s.fighters.a.alive,false);assert.equal(s.fighters.b.kills,1);
assert.equal(s.killFeed.at(-1).cause,'ricochet','deflector receives named kill credit');
s=duel();s=run(s,QUICKDRAW.hatFrames+2,{}, {block:true,aimX:-1});bullet(s,s.fighters.b.x-20,8);
s=step(s,{}, {block:true,aimX:-1});assert.equal(s.fighters.b.alive,false,'holding guard is not a shield');
s=duel();bullet(s,s.fighters.b.x+20,-8);s=step(s,{}, {block:true,aimX:-1});
assert.equal(s.fighters.b.alive,false,'hat does not protect the back');

// A brim shot is outside the hurtbox, emits once, and does not spend the guard.
s=duel();bullet(s,s.fighters.b.x-24,8);s.projectiles[0].y=s.fighters.b.y-38;
s=step(s);assert.ok(s.events.some(e=>e.type==='hatNearMiss'&&e.id==='b'));
assert.equal(s.fighters.b.alive,true);assert.equal(s.fighters.b.hp,100);
assert.equal(s.fighters.b.hatOff,true);assert.equal(s.fighters.b.hatCooldown,0);
s=step(s);assert.ok(!s.events.some(e=>e.type==='hatNearMiss'),'one hat cannot fly off twice');
s=step(s,{}, {block:true,aimX:-1});assert.equal(s.fighters.b.hatOff,false,'guard produces a spare hat');
assert.ok(s.fighters.b.hatFrames>0,'losing the hat does not disable defense');
s.fighters.a.hatOff=true;s.phase='roundEnd';s.roundEndTimer=1;s=step(s);
assert.equal(s.fighters.a.hatOff,false,'new round replaces lost hats');

s=duel();const p=structuredClone(s.fighters.a);
for(const controls of [{shoot:true,aimX:-1},{},{force:true},{block:true},{right:true,jump:true},{}]){
  predictFighterStep(p,input(controls),s.levelIndex,s.modeId,structuredClone(s.arena));s=step(s,controls);
  for(const key of ['x','y','ammo','reloadFrames','hatCooldown','hatFrames'])assert.equal(p[key],s.fighters.a[key],'prediction '+key);
}
s.phase='roundEnd';s.roundEndTimer=1;s=step(s);assert.equal(s.phase,'countdown');
assert.equal(s.fighters.a.ammo,6);assert.equal(s.fighters.a.hatCooldown,0);assert.ok(s.quickdraw.total>0);
assert.ok(!WEAPON_IDS.includes('revolver'),'mode weapon stays out of classic drops');
assert.equal(WEAPONS.revolver.damage,100);
console.log('High Noon: safe random spawns, blind lock, timing, one-hit shots, dodges, ammo, reload, deflections and prediction passed.');
