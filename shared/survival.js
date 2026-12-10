// Deterministic co-op wave director and input-driven NPCs. Runs on the same
// authoritative simulator as human movement; clients never drive enemy AI.
import { SURVIVAL, FIGHTER_HURTBOX, COUNTDOWN_FRAMES, ENDED_LINGER_FRAMES } from './constants.js';
import { arenaLevel } from './arenas.js';

export const ENEMIES = {
  swordsman: { name: 'Swordsman', hp: 40, speed: 3.1, damage: 25, windup: 36, recovery: 40, color: '#df8868' },
  flanker: { name: 'Flanker', hp: 40, speed: 4.8, damage: 25, windup: 27, recovery: 32, color: '#bd9aff' },
  guard: { name: 'Armored Guard', hp: 120, speed: 2.4, damage: 35, windup: 48, recovery: 48, color: '#b9c9d4', heavy:true },
  elite: { name: 'Elite Captain', hp: 240, speed: 3, damage: 40, windup: 48, recovery: 42, color: '#ffca63', heavy:true },
  trooper: {name:'Balcony Trooper',hp:60,speed:2.8,damage:22,windup:32,recovery:80,color:'#ff967d',ranged:true},
  saboteur: {name:'Alarm Runner',hp:90,speed:4.2,damage:20,windup:30,recovery:40,color:'#ff76b8'},
  commander: {name:'Saber Commander',hp:600,speed:3.4,damage:50,windup:54,recovery:48,color:'#ff5454',heavy:true},
};

export function humanFighters(state) {
  return Object.values(state.fighters).filter((f) => !f.isNpc);
}

export function initializeSurvival(state) {
  state.survival = { wave: 1, cleared: 0, pending: [], spawnTimer: 0, breakTimer: 0, nextNpc: 1, victory: false };
  for (const f of humanFighters(state)) { f.team = 'players'; f.maxHp = SURVIVAL.playerHp; f.hp = f.maxHp; }
  placeHumans(state);
  prepareWave(state);
}

function placeHumans(state) {
  const humans = humanFighters(state), points = arenaLevel(state).spawnPoints;
  const center = (points[0].x + points.at(-1).x) / 2;
  const spacing = points.length > 1 ? (points.at(-1).x - points[0].x) / (points.length - 1) : 0;
  humans.forEach((f, i) => {
    f.x = center + (i - (humans.length - 1) / 2) * spacing;
    f.y = points[0].y - FIGHTER_HURTBOX.h / 2;
  });
}

function prepareWave(state) {
  const run = state.survival;
  const count = SURVIVAL.baseEnemies + run.wave * SURVIVAL.perWave
    + (humanFighters(state).length - 1) * SURVIVAL.perExtraPlayer;
  run.pending = Array.from({ length: count }, (_, i) =>
    run.wave >= 2 && i % 4 === 3 ? 'trooper' : i % 4 === 2 ? 'guard' : i % 4 === 1 ? 'flanker' : 'swordsman');
  const players=humanFighters(state).length;
  run.objective = run.wave===2 ? {type:'reactor',x:768,y:570,hp:500+players*200,maxHp:500+players*200}
    : run.wave===3 ? {type:'alarm',x:768,y:239,progress:0,limit:180,targetId:null,complete:false,failed:false}
    : run.wave===4 ? {type:'captain',timer:1200,targetId:null,complete:false,failed:false}
    : run.wave===5 ? {type:'commander',targetId:null,phase:1} : {type:'clear'};
  if(run.wave===3)run.pending.unshift('saboteur');
  if(run.wave===4)run.pending.unshift('elite');
  if(run.wave===5)run.pending.unshift('commander');
  run.spawnTimer = 0;
}

export function stepSurvivalSpawns(state, createFighter, resetFighter) {
  const run = state.survival;
  for (const f of Object.values(state.fighters)) {
    if (f.isNpc && !f.alive && --f.corpseTimer <= 0) delete state.fighters[f.id];
  }
  if (run.spawnTimer > 0) run.spawnTimer--;
  const active = Object.values(state.fighters).filter((f) => f.isNpc && f.alive).length;
  const cap = Math.min(SURVIVAL.maxActive, 4 + humanFighters(state).length);
  if (!run.pending.length || active >= cap || run.spawnTimer > 0) return;
  const type = run.pending.shift(), stats = ENEMIES[type], ordinal = run.nextNpc++;
  const id = `npc${ordinal}`;
  const f = createFighter({ id, name: stats.name }, 0);
  resetFighter(f);
  const spawns = arenaLevel(state).enemySpawns;
  const pool=stats.ranged?spawns.filter(p=>p.y<=390):spawns;
  const humans=humanFighters(state).filter(p=>p.alive);
  const candidates=pool.filter(p=>humans.every(h=>Math.hypot(p.x-h.x,p.y-h.y)>200));
  const spawn=(candidates.length?candidates:pool)[(ordinal*5+run.wave)%(candidates.length||pool.length)];
  Object.assign(f, { isNpc: true, npcType: type, team: 'enemies', color: stats.color,
    maxHp: stats.hp, hp: stats.hp, moveSpeed: stats.speed, weaponId: stats.ranged?'survivalBlaster':'katana',
    x: spawn.x, y: spawn.y - FIGHTER_HURTBOX.h / 2,
    invulnFrames: SURVIVAL.spawnWarning, spawnFrames: SURVIVAL.spawnWarning,
    attackWindup: 0, attackRecovery: 0, attackAim: 1, targetId: null, targetTimer: 0,
    corpseTimer: SURVIVAL.corpseLife });
  if(type==='commander') {
    f.maxHp=f.hp=600+180*(humanFighters(state).length-1);f.bossPhase=1;
    f.bossGuard=f.bossGuardMax=3+Math.floor(humanFighters(state).length/3);
  }
  const objective=run.objective;
  if(objective&&!objective.targetId&&((objective.type==='alarm'&&type==='saboteur')||(objective.type==='captain'&&type==='elite')||type==='commander'))objective.targetId=id;
  state.fighters[id] = f;
  run.spawnTimer = SURVIVAL.spawnInterval;
  state.events.push({ type: 'enemySpawn', id, x: f.x, y: f.y });
}

export function enemyInputs(state, f) {
  const input = { left: false, right: false, jump: false, down: false, shoot: false, block: false,
    dash: false, throw: false, aimX: f.facing, aimY: 0 };
  if (!f.alive) return input;
  if (f.spawnFrames > 0) { f.spawnFrames--; return input; }
  const targets = humanFighters(state).filter((p) => p.alive);
  if (f.targetTimer > 0) f.targetTimer--;
  let target = f.targetTimer > 0 ? targets.find((p) => p.id === f.targetId) : null;
  if (!target) {
    // Spread pressure across the team instead of piling every entrance enemy
    // onto the closest ally. A short commitment prevents target oscillation.
    const score = (p) => Math.hypot(p.x - f.x, p.y - f.y)
      + Object.values(state.fighters).filter((n) => n.isNpc && n.alive && n.id !== f.id
        && n.targetId === p.id).length * SURVIVAL.targetCrowdPenalty;
    targets.sort((a, b) => score(a) - score(b));
    target = targets[0];
    f.targetId = target?.id ?? null;f.targetTimer = SURVIVAL.targetHold;
  }
  const type = ENEMIES[f.npcType];
  const objective=state.survival.objective;
  if(f.npcType==='saboteur'&&objective?.type==='alarm'&&!objective.complete&&!objective.failed) {
    target={id:'alarm',x:objective.x,y:objective.y};
    if(Math.hypot(target.x-f.x,target.y-f.y)<55&&f.onGround){objective.progress++;return input;}
  } else if(objective?.type==='reactor'&&Number(f.id.slice(3))%3===0)target={id:'reactor',x:objective.x,y:objective.y, facing:1};
  if (!target) return input;
  if (f.staggerFrames > 0 || (f.flinchFrames > 0&&!type.heavy)) { f.attackWindup = 0; return input; }
  if (f.attackWindup > 0) {
    input.aimX = f.attackAim;
    input.aimY = f.attackAimY??0;
    if (--f.attackWindup === 0) { input.shoot = true; f.attackRecovery = type.recovery; }
    return input;
  }
  if (f.attackRecovery > 0) { f.attackRecovery--; return input; }
  const dx = target.x - f.x, dy = target.y - f.y;
  input.aimX = Math.sign(dx) || f.facing;
  const guard = f.npcType === 'guard' || f.npcType === 'elite' || (f.npcType==='commander'&&f.bossGuard>0);
  if (guard && Math.abs(dx) < 180 && Math.abs(dy) < 70 && (state.tick + Number(f.id.slice(3)) * 23) % 180 < 45) {
    input.block = true;
    input.left=dx < -80;input.right=dx > 80;return input;
  }
  const attackers = Object.values(state.fighters).filter((p) => p.isNpc && p.alive
    && p.attackWindup > 0 && p.targetId === target.id).length;
  const flanking=f.npcType==='flanker'&&target.id!=='reactor'&&Math.abs(dy)<70&&Math.sign(f.x-target.x)===(target.facing||1);
  const clearShot=type.ranged&&Math.hypot(dx,dy)<720&&!arenaLevel(state).solids.concat(arenaLevel(state).platforms).some(r=>{
    for(let t=0.08;t<1;t+=0.04){const x=f.x+dx*t,y=f.y-14+dy*t;if(x>r.x&&x<r.x+r.w&&y>r.y&&y<r.y+r.h)return true;}return false;
  });
  if (target.id!=='alarm' && !flanking && (clearShot || (!type.ranged&&Math.abs(dx) < SURVIVAL.attackRange && Math.abs(dy) < SURVIVAL.attackHeight)) && !f.fireCooldown) {
    if (attackers < SURVIVAL.maxAttackers) {
      f.attackWindup = type.windup-(f.npcType==='commander'?(f.bossPhase-1)*6:0);
      const length=Math.hypot(dx,dy)||1;
      f.attackAim = type.ranged?dx/length:input.aimX;f.attackAimY=type.ranged?dy/length:0;f.targetId = target.id;
    }
    return input;
  }
  input.left = dx < -40; input.right = dx > 40;
  if(flanking){
    const flank=target.x-(target.facing||1)*95-f.x;input.left=flank<-12;input.right=flank>12;
  }
  // This prototype's low platforms need only direct jumps and a timed air
  // jump. Downward pursuit drops through rather than camping on a platform.
  input.down = f.onGround && dy > SURVIVAL.jumpHeight;
  input.jump = (dy < -SURVIVAL.jumpHeight || (!f.onGround&&dy < -2)) && Math.abs(dx) < SURVIVAL.jumpApproach
    && (f.onGround || (f.vy >= -1 && f.jumpsRemaining > 0));
  if(dy < -SURVIVAL.jumpHeight) {
    const feet=f.y+FIGHTER_HURTBOX.h/2;
    const routes=arenaLevel(state).platforms.filter(p=>feet-p.y>25&&feet-p.y<165&&f.x>p.x-230&&f.x<p.x+p.w+230)
      .sort((a,b)=>(Math.abs(target.x-a.x-a.w/2)+Math.abs(target.y+31-a.y)*1.3)-(Math.abs(target.x-b.x-b.w/2)+Math.abs(target.y+31-b.y)*1.3));
    if(routes[0]){const p=routes[0],routeX=p.x+p.w/2;input.left=routeX-f.x<-15;input.right=routeX-f.x>15;
      input.jump=(f.x>p.x-65&&f.x<p.x+p.w+65)&&(f.onGround||(f.vy>=-1&&f.jumpsRemaining>0));}
  }
  return input;
}

export function chipBossGuard(state, f, attackerId) {
  if(f.npcType!=='commander'||!f.bossGuard||state.fighters[attackerId]?.isNpc)return false;
  f.bossGuard--;
  state.events.push({type:'classCue',id:f.id,text:f.bossGuard?'COMMANDER GUARD':'GUARD BROKEN',x:f.x,y:f.y});
  if(!f.bossGuard){f.staggerFrames=60;f.attackWindup=0;f.blocking=false;f.swingFrames=0;}
  return true;
}

export function advanceBossPhase(state,f) {
  if(f.npcType!=='commander'||f.bossPhase>=3)return;
  const threshold=f.maxHp*(1-f.bossPhase/3);
  if(f.hp>threshold)return;
  f.hp=Math.max(f.hp,threshold);f.bossPhase++;f.bossGuard=f.bossGuardMax;
  f.attackWindup=0;f.swingFrames=0;f.staggerFrames=45;
  state.survival.objective.phase=f.bossPhase;
  state.survival.pending.unshift('guard','trooper',...(humanFighters(state).length>3?['flanker','trooper']:[]));
  state.events.push({type:'classCue',id:f.id,text:`COMMANDER PHASE ${f.bossPhase}`,x:f.x,y:f.y});
}

function stepObjective(state) {
  const objective=state.survival.objective;
  if(!objective)return;
  const target=state.fighters[objective.targetId];
  if(objective.type==='reactor'){
    for(const f of Object.values(state.fighters))if(f.isNpc&&f.alive&&f.targetId==='reactor'&&f.swingFrames===9&&Math.hypot(f.x-objective.x,f.y-objective.y)<95){
      objective.hp=Math.max(0,objective.hp-ENEMIES[f.npcType].damage);
      state.events.push({type:'hit',x:objective.x,y:objective.y,cause:'reactor'});
    }
    if(objective.hp<=0)endRun(state,false,'REACTOR DESTROYED');
  }
  if((objective.type==='alarm'||objective.type==='captain')&&!objective.complete&&!objective.failed&&target){
    if(!target.alive){objective.complete=true;return;}
    if(objective.type==='captain'&&!target.spawnFrames)objective.timer--;
    if((objective.type==='alarm'&&objective.progress>=objective.limit)||(objective.type==='captain'&&objective.timer<=0)){
      objective.failed=true;
      state.survival.pending.unshift('guard','trooper','flanker','trooper',...Array(humanFighters(state).length-1).fill('flanker'));
      state.events.push({type:'classCue',text:'REINFORCEMENTS CALLED!',x:target.x,y:target.y});
    }
  }
}

export function finishSurvivalStep(state, resetFighter) {
  const humans = humanFighters(state), run = state.survival;
  if (!humans.some((f) => f.alive)) { endRun(state, false); return; }
  stepObjective(state);
  if(state.phase==='ended')return;
  if (run.pending.length || Object.values(state.fighters).some((f) => f.isNpc && f.alive)) return;
  run.cleared = run.wave;
  if (run.wave === SURVIVAL.waves) { endRun(state, true); return; }
  state.phase = 'intermission';run.breakTimer = SURVIVAL.intermission;
  state.projectiles = [];
  for (const f of humans) {
    resetFighter(f); f.team = 'players'; f.weaponId = 'katana';
  }
  placeHumans(state);
  for (const f of Object.values(state.fighters)) if (f.isNpc) delete state.fighters[f.id];
  state.events.push({ type: 'waveClear', wave: run.wave });
}

export function stepIntermission(state) {
  if (--state.survival.breakTimer > 0) return;
  state.survival.wave++;
  state.phase = 'countdown';state.countdownTimer = COUNTDOWN_FRAMES;
  prepareWave(state);
  state.events.push({ type: 'waveReady', wave: state.survival.wave });
}

function endRun(state, victory, reason = null) {
  state.survival.victory = victory;
  state.survival.failureReason = reason;
  state.phase = 'ended';state.endTimer = ENDED_LINGER_FRAMES;
  state.winnerId = victory ? 'players' : null;
  state.events.push({ type: 'matchEnd', winnerId: state.winnerId, victory });
}
