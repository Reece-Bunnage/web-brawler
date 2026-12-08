import assert from 'node:assert/strict';
import { createInitialState, stepGame, predictFighterStep, EMPTY_INPUT } from '../shared/simulation.js';
import { MASTER_CLASSES } from '../shared/masterClasses.js';
import { LEVELS } from '../shared/levels.js';
import { DT, FIGHTER_HURTBOX } from '../shared/constants.js';
import { Room } from '../server/room.js';
const input = patch => ({ ...EMPTY_INPUT, ...patch });
const step = (s, a = {}, b = {}) => stepGame(s, { a: input(a), b: input(b) }, DT);
function duel(a = 'sentinel', b = 'sentinel') {
  const s = createInitialState([{ id:'a', classId:a }, { id:'b', classId:b }], 7, 0, 'master');
  s.phase = 'playing';s.nextSpawnTimer = 99999;
  for (const [id,x] of [['a',450],['b',500]]) Object.assign(s.fighters[id], {x,y:LEVELS[0].solids[0].y-FIGHTER_HURTBOX.h/2,onGround:true});
  return s;
}
let s = duel('duelist');
s = step(s, { block:true, aimX:1 });
for(let i=0;i<18;i++)s=step(s,{block:true,aimX:1});
s = step(s,{block:true,aimX:1},{shoot:true,aimX:-1});
assert.equal(s.fighters.a.hp,200,'Riposte protects during its extended parry window');
assert.ok(s.fighters.a.riposteFrames>0);assert.ok(s.fighters.b.staggerFrames>0);
s = step(s,{shoot:true,aimX:1});
assert.equal(s.fighters.a.fireCooldown,12,'Riposte halves next slash recovery');
assert.equal(s.fighters.a.riposteFrames,0,'bonus consumed once');
s=duel('duelist');s.fighters.b.x=400;
s=step(s,{block:true,aimX:1},{shoot:true,aimX:1});
assert.equal(s.fighters.a.hp,100,'Riposte does not protect the back');

s=duel('twinblade');s.fighters.b.x=900;
s=step(s,{throw:true,aimX:1});
assert.equal(s.fighters.a.weaponId,'saber');assert.equal(s.fighters.a.splitSaberOut,true);
assert.equal(s.fighters.a.throwsLeft,7,'split throw uses an ordinary charge');
assert.equal(s.projectiles.length,1);assert.equal(s.projectiles[0].doubleBlade,false);
s=step(s,{shoot:true,throw:true,aimX:1});
assert.ok(s.fighters.a.swingFrames>0,'retained blade can slash');
assert.equal(s.projectiles.length,1,'cannot duplicate a thrown blade');
for(let i=0;i<12;i++)s=step(s);
s=step(s,{block:true,aimX:1});assert.equal(s.fighters.a.blocking,true,'retained blade can guard');
for(let i=0;i<100;i++)s=step(s);
assert.equal(s.fighters.a.saberOut,false);assert.equal(s.fighters.a.splitSaberOut,false);
assert.equal(s.fighters.a.weaponId,'saber');
s=duel('twinblade');s.fighters.b.x=900;s=step(s,{throw:true,aimX:1});
assert.equal(s.fighters.a.weaponId,'saber');assert.equal(s.fighters.a.splitSaberOut,true);
assert.equal(s.fighters.a.throwsLeft,7,'ordinary throw uses a charge');

s=duel('sentinel','duelist');s.fighters.b.x=390;
s=step(s,{block:true,aimX:1},{throw:true,aimX:1});
let deflected=s.events.some(e=>e.type==='saberBlock'&&e.id==='a');
for(let i=0;i<12;i++){s=step(s,{block:true,aimX:1});deflected ||= s.events.some(e=>e.type==='saberBlock'&&e.id==='a');}
assert.ok(deflected,'spin deflects a thrown blade from behind');assert.equal(s.fighters.a.hp,200);
s=duel('sentinel','duelist');s.fighters.b.x=400;s=step(s,{block:true,aimX:1},{shoot:true,aimX:1});
assert.equal(s.fighters.a.hp,100,'spin remains vulnerable to melee from behind');
s=duel('sentinel');s.fighters.b.x=1000;
for(let i=0;i<100;i++)s=step(s,{block:true,aimX:1});
assert.equal(s.fighters.a.blocking,false,'spin respects guard exhaustion');

for(const id of ['duelist','sentinel']) {
  s=duel(id);for(let i=0;i<19;i++)s=step(s,{block:true,aimX:1});
  s=step(s,{block:true,aimX:1},{shoot:true,aimX:-1});
  assert.equal(s.fighters.b.staggerFrames>0,id==='duelist','only Duelist gets the wider parry window');
}

for(const id of Object.keys(MASTER_CLASSES)) {
  s=duel(id);s.fighters.b.x=1000;
  s=step(s,{block:true,aimX:1});
  const p=structuredClone(s.fighters.a);
  predictFighterStep(p,input({aimX:1}),s.levelIndex,s.modeId,structuredClone(s.arena));
  const next=step(s,{aimX:1});
  for(const field of ['riposteFrames','weaponId','saberOut','splitSaberOut','blocking'])assert.equal(p[field],next.fighters.a[field],'prediction '+field);
  s.phase='roundEnd';s.roundEndTimer=1;s=step(s);
  assert.equal(s.fighters.a.masterClassId,id);assert.equal(s.fighters.a.riposteFrames,0);
  assert.equal(s.fighters.a.throwsLeft,8);
}
for(const id of ['duelist','twinblade','sentinel']) {
  s=duel(id);s.fighters.b.x=400;s=step(s,{shoot:true,aimX:1});
  assert.equal(s.fighters.b.hp,id==='sentinel'?100:200,'only staff strikes behind');
}
const room=new Room(),socket=()=>({OPEN:1,readyState:1,messages:[],send(raw){this.messages.push(JSON.parse(raw))},close(){}});
const a=socket(),b=socket();room.handleJoin(a,{name:'Alice'});room.handleJoin(b,{name:'Bob'});
const send=(sock,type,extra={})=>room.handleMessage(sock,JSON.stringify({type,...extra}));
send(a,'SET_MODE',{modeId:'master'});send(b,'READY',{ready:true});
send(a,'SELECT_CLASS',{classId:'duelist'});send(b,'SELECT_CLASS',{classId:'twinblade'});
const players=[...room.players.values()];assert.equal(players[1].ready,false);
send(a,'SELECT_CLASS',{classId:'toString'});assert.equal(players[0].classId,'duelist');
assert.equal(b.messages.at(-1).players[0].classId,'duelist');
for(const sock of [a,b])send(sock,'READY',{ready:true});send(a,'START_MATCH');
try {
  assert.equal(room.game.state.fighters[players[0].id].masterClassId,'duelist');
  room.game.broadcastSnapshot();assert.equal(b.messages.at(-1).fighters[1].masterClassId,'twinblade');
  send(a,'SELECT_CLASS',{classId:'sentinel'});assert.equal(players[0].classId,'duelist','no mid-match swaps');
} finally {room.game?.stop()}
console.log('Master classes: passive guards, easier parries, split ownership, prediction and resets passed.');
