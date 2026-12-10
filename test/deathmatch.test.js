import assert from 'node:assert/strict';
import { createInitialState, stepGame, EMPTY_INPUT } from '../shared/simulation.js';
import { MODE_IDS, MODES, killLeaders, standingsForMode } from '../shared/modes.js';
import { LEVELS } from '../shared/levels.js';
import { arenaLevel } from '../shared/arenas.js';
import { DT, FIGHTER_HURTBOX, SABER_THROW_LIMIT } from '../shared/constants.js';
import { Room } from '../server/room.js';
import { GameServer } from '../server/gameServer.js';
const step = (s, inputs = {}) => stepGame(s, Object.fromEntries(Object.entries(inputs).map(([id,p])=>[id,{...EMPTY_INPUT,...p}])), DT);
assert.ok(!MODE_IDS.includes('classic')&&!MODE_IDS.includes('melee'));
assert.equal(MODES.deathmatch.name,'Saber Deathmatch');assert.equal(new Room().modeId,'saber');
for(let count=2;count<=8;count++) {
  const configs=Array.from({length:count},(_,i)=>({id:'p'+i}));
  const s=createInitialState(configs,7,null,'deathmatch',{teams:'always'});
  assert.equal(s.teamRound,false);assert.equal(LEVELS[s.levelIndex].tag,'saber');assert.equal(s.matchTimer,10800);
  assert.ok(Object.values(s.fighters).every(f=>f.weaponId==='saber'&&!f.isMaster&&!f.masterClassId));
  assert.equal(new Set(Object.values(s.fighters).map(f=>`${f.x},${f.y}`)).size,count);
}
let s=createInitialState([{id:'a'},{id:'b'}],7,null,'deathmatch',{map:'outpost'});s.phase='playing';
// Force a respawn while placing the opponent at one authored spawn.
const level=arenaLevel(s), enemy=level.spawnPoints[0];
Object.assign(s.fighters.a,{x:enemy.x,y:enemy.y-FIGHTER_HURTBOX.h/2,onGround:true});
Object.assign(s.fighters.b,{alive:false,respawnTimer:1,throwsLeft:0,hp:0});
s=step(s);
const b=s.fighters.b;
assert.equal(b.invulnFrames,60,'respawn snapshot contains all 60 protected ticks');
assert.equal(b.weaponId,'saber');assert.equal(b.throwsLeft,SABER_THROW_LIMIT);
const dist=p=>Math.hypot(p.x-s.fighters.a.x,p.y-(s.fighters.a.y+FIGHTER_HURTBOX.h/2));
assert.equal(dist({x:b.x,y:b.y+FIGHTER_HURTBOX.h/2}),Math.max(...level.spawnPoints.map(dist)),'respawns farthest from living opponent');
// Attack during protection; it must count down by time, with no cancellation.
s=step(s,{b:{shoot:true,aimX:1}});assert.equal(s.fighters.b.invulnFrames,59);
assert.ok(s.fighters.b.swingFrames>0);
for(let i=0;i<58;i++)s=step(s);
assert.equal(s.fighters.b.invulnFrames,1);
s=step(s);assert.equal(s.fighters.b.invulnFrames,0,'protection expires exactly after one second');
assert.equal(s.phase,'playing');assert.equal(s.drops.length,0);

// Melee eliminations score without entering a round-end phase.
s=createInitialState([{id:'a'},{id:'b'}],7,0,'deathmatch');s.phase='playing';
for(const [id,x] of [['a',400],['b',450]])Object.assign(s.fighters[id],{x,y:569,onGround:true});
s=step(s,{a:{shoot:true,aimX:1}});assert.equal(s.fighters.b.alive,false);
assert.equal(s.fighters.a.kills,1);assert.equal(s.phase,'playing');
assert.equal(s.killFeed.at(-1).cause,'saber');
s.matchTimer=1;s=step(s);assert.equal(s.phase,'ended');assert.equal(s.winnerId,'a');
const fighters={a:{id:'a',kills:3,deaths:2},b:{id:'b',kills:3,deaths:1},c:{id:'c',kills:2,deaths:0}};
assert.deepEqual(killLeaders(fighters).map(f=>f.id),['b']);
assert.equal(standingsForMode(fighters,'deathmatch','b')[0].id,'b');
fighters.a.deaths=1;assert.equal(killLeaders(fighters).length,2,'exact ties share leader marker');
assert.deepEqual(killLeaders({a:{kills:0,deaths:0}}),[]);
const room={broadcast(msg){this.last=msg;},sendTo(){}};
const game=new GameServer(room,[{id:'a'},{id:'b'}],'deathmatch');game.state=s;game.broadcastSnapshot();
assert.equal(room.last.matchTimer,0);assert.equal(room.last.modeId,'deathmatch');
console.log('Saber Deathmatch: menu removal, FFA loadouts, safe spawns, fixed 60-tick protection, scoring, timer, leaders and snapshots passed.');
