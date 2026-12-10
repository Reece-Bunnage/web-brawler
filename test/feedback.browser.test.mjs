// Optional real Canvas/Web Audio check; no npm dependencies. Set CHROME_BIN if
// Chrome is elsewhere. Run with: node test/feedback.browser.test.mjs
import http from 'node:http';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const scratch = await mkdtemp(join(tmpdir(), 'brawler-feedback-'));
const root = fileURLToPath(new URL('../', import.meta.url));
const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0c101a;color:white;font:18px sans-serif">
<script type="module">
import { Renderer, interpolateSnapshots } from '/client/js/renderer.js';
import { AudioManager } from '/client/js/audio.js';
import { InputManager } from '/client/js/input.js';
import { ChatPanel } from '/client/js/chat.js';
import { createInitialState, stepGame } from '/shared/simulation.js';
import { roundHighlightsFor } from '/shared/feedback.js';
import { LEVELS } from '/shared/levels.js';
import { PLAYER_COLORS, SABER_MAPS } from '/shared/lobby.js';
import { MASTER_CLASSES } from '/shared/masterClasses.js';
import { QUICKDRAW } from '/shared/quickdraw.js';
try {
  const check=(value,label)=>{if(!value)throw new Error(label)};
  const state=createInitialState(Array.from({length:8},(_,i)=>({id:'p'+i,name:['Alice','Bob','Casey','Devin','Emery','Frankie','Gabriel','Harper'][i]})),1,LEVELS.findIndex(l=>l.id==='outpost'),'saber');
  state.phase='playing';state.tick=150;state.teamRound=true;
  Object.values(state.fighters).forEach((f,i)=>{f.x=130+i*165;f.team=i<4?'light':'dark';f.onGround=true;f.roundStats.kills=i===2?3:0;f.roundStats.parries=i===0||i===2?2:0;f.roundStats.clashes=i===5?4:0;});
  state.fighters.p2.blocking=true;state.fighters.p2.blockFrames=68;
  state.fighters.p5.blockCooldown=30;state.fighters.p5.blockNeedsRelease=true;
  state.killFeed=[{tick:30,killerName:'Casey',killerId:'p2',victimName:'Harper',victimId:'p7',cause:'saber'},
    {tick:60,killerName:null,killerId:null,victimName:'Frankie',victimId:'p5',cause:'lava'},
    {tick:90,killerName:'Alice',killerId:'p0',victimName:'Gabriel',victimId:'p6',cause:'saberThrow'},
    {tick:130,killerName:null,killerId:null,victimName:'Devin',victimId:'p3',cause:'disconnect'}];
  for(const phase of ['playing','roundEnd']){
    const heading=document.createElement('div');heading.textContent=phase==='playing'?'Eight-player team combat':'Round highlights (including a tie)';document.body.append(heading);
    const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;document.body.append(canvas);
    const renderer=new Renderer(canvas);renderer.playerLabels={p2:'YOU'};
    state.phase=phase;
    if(phase==='playing'){
      renderer.addEvent({type:'saberBlock',parry:true,x:state.fighters.p2.x,y:state.fighters.p2.y});
      renderer.addEvent({type:'guardBreak',x:state.fighters.p5.x,y:state.fighters.p5.y});
    }else{state.roundWinnerTeam='light';state.roundWinnerId='p2';state.roundHighlights=roundHighlightsFor(state.fighters);}
    renderer.draw(state);
    const snap={...state,fighters:Object.values(state.fighters)};
    const rendered=interpolateSnapshots(snap,snap,0.5);
    check(rendered.killFeed.length===4 && rendered.roundHighlights.length===state.roundHighlights.length,'Snapshot feedback lost');
  }
  // Exercise complete elimination effects, including slow-motion floor
  // collision, the one-time bounce, cleanup, and respawn cancellation.
  for(const cause of ['saber','saberThrow','combat']){
    const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
    const r=new Renderer(canvas), level={solids:[{x:0,y:500,w:1280,h:100}]};
    r.addEvent({type:'death',id:'victim',attackerId:'p0',x:600,y:440,vx:4,vy:2,color:'#5cc8ff',cause});
    const body=r.ragdolls.get('victim');
    const saber=cause!=='combat';
    check(r.effects.some(e=>e.type==='saberDeath')===saber,'Death effect must match cause');
    r.timeScale=0.3;
    for(let i=0;i<200;i++){r.stepAndDrawRagdolls(level);r.drawEffects();}
    check(Number.isFinite(body.x)&&Number.isFinite(body.angle),'Invalid ragdoll pose');
    check(body.y<=476,'Corpse tunneled through floor in slow motion');
    check(body.bounced===saber,'Saber death must bounce exactly once');
    for(let i=0;i<400;i++){r.stepAndDrawRagdolls(level);r.drawEffects();}
    check(r.ragdolls.size===0&&r.effects.length===0,'Death effects did not expire');
    r.addEvent({type:'death',id:'victim',x:600,y:440,cause});
    r.addEvent({type:'respawn',id:'victim',x:600,y:440});
    check(!r.ragdolls.has('victim'),'Respawn left a duplicate corpse');
  }
  const deathCanvas=document.createElement('canvas');deathCanvas.width=1280;deathCanvas.height=720;document.body.append(deathCanvas);
  const deathRenderer=new Renderer(deathCanvas);
  state.phase='playing';state.fighters.p7.alive=false;
  deathRenderer.draw(state);
  deathRenderer.addEvent({type:'death',id:'p7',attackerId:'p2',cause:'saberThrow',x:state.fighters.p7.x,y:state.fighters.p7.y,vx:-5,vy:-2,color:state.fighters.p7.color});
  for(let i=0;i<8;i++)deathRenderer.draw(state);
  state.fighters.p7.alive=true;
  const emoteCanvas=document.createElement('canvas');emoteCanvas.width=1280;emoteCanvas.height=720;document.body.append(emoteCanvas);
  const emoteRenderer=new Renderer(emoteCanvas);
  Object.values(state.fighters).forEach((f,i)=>{f.emoteFrames=72-i*3;f.blocking=false;f.swingFrames=0;});
  state.tick=160;emoteRenderer.draw(state);
  // Sample the same fighter through a full squat: verify the pose changes
  // while its world position and planted feet remain fixed.
  const dancer=state.fighters.p0, poses=[];
  const moveTo=emoteRenderer.ctx.moveTo.bind(emoteRenderer.ctx);
  const heads=[], feet=[];
  const arc=emoteRenderer.ctx.arc.bind(emoteRenderer.ctx);
  const lineTo=emoteRenderer.ctx.lineTo.bind(emoteRenderer.ctx);
  // Keep the emote timer fixed to reproduce repeated prediction resets.
  for(const tick of [0,6,12,18]){
    const points=[];
    emoteRenderer.ctx.moveTo=(x,y)=>{points.push([x,y]);moveTo(x,y)};
    emoteRenderer.ctx.arc=(x,y,r,...args)=>{if(r===8)heads.push(y);arc(x,y,r,...args)};
    emoteRenderer.ctx.lineTo=(x,y)=>{if(y===31)feet.push([x,y]);lineTo(x,y)};
    emoteRenderer.drawFighter({...dancer,emoteFrames:72},tick,null);
    poses.push(JSON.stringify(points));
  }
  emoteRenderer.ctx.moveTo=moveTo;
  emoteRenderer.ctx.arc=arc;emoteRenderer.ctx.lineTo=lineTo;
  check(new Set(poses).size>=3,'Emote appears static across its animation cycle');
  check(Math.max(...heads)-Math.min(...heads)>=28,'Crouch does not visibly lower the head');
  check(feet.length===8&&feet.every(([x,y])=>Math.abs(x)===10&&y===31),'Crouch feet must stay planted');
  const keys=new InputManager();
  keys._onKey(new KeyboardEvent('keydown',{code:'Tab'}));check(!keys.getInput(0).swap,'Tab captured outside Blaster Mayem');
  keys.swapEnabled=true;keys._onKey(new KeyboardEvent('keydown',{code:'Tab'}));
  check(keys.getInput(0).swap&&keys.getMouseAimInput(0,0).swap,'Tab missing from local or online input');
  keys._onKey(new KeyboardEvent('keydown',{code:'Numpad2'}));check(keys.getInput(1).swap,'P2 swap missing');
  keys.reset();check(!keys.getInput(0).swap&&!keys.getInput(1).swap,'Reset left swap held');
  keys._onKey(new KeyboardEvent('keydown',{code:'KeyC'}));keys._onKey(new KeyboardEvent('keydown',{code:'Numpad3'}));
  check(keys.getInput(0).crouch&&keys.getMouseAimInput(0,0).crouch&&keys.getInput(1).crouch,'Crouch bindings missing');keys.reset();
  keys.suspended=true;keys._onKey(new KeyboardEvent('keydown',{code:'Tab'}));check(!keys.getInput(0).swap,'Tab swaps while typing');keys.suspended=false;
  keys._onKey(new KeyboardEvent('keydown',{code:'Digit1'}));
  check(keys.getInput(0).emote&&keys.getMouseAimInput(0,0).emote,'Emote missing from local or online input');
  keys._onKey(new KeyboardEvent('keyup',{code:'Digit1'}));
  check(!keys.getInput(0).emote,'Emote key did not release');
  keys._onKey(new KeyboardEvent('keydown',{code:'Numpad1'}));
  check(keys.getInput(1).emote&&!keys.getInput(0).emote,'P2 emote binding leaked to P1');
  keys.reset();check(!keys.getInput(1).emote,'Blur reset left emote held');
  keys._onKey(new KeyboardEvent('keydown',{code:'KeyR'}));
  check(keys.getMouseAimInput(0,0).force&&keys.getInput(0).force,'Force power missing from P1 input');
  keys._onKey(new KeyboardEvent('keydown',{code:'Numpad0'}));check(keys.getInput(1).force,'P2 Force binding missing');keys.reset();
  Object.values(state.fighters).forEach(f=>f.emoteFrames=0);
  const classGrid=document.createElement('div');classGrid.style.cssText='display:flex;flex-wrap:wrap';document.body.append(classGrid);
  for(const id of Object.keys(MASTER_CLASSES)){
    const s=createInitialState([{id:'a',classId:id},{id:'b',classId:id}],7,null,'master');
    s.phase='playing';s.tick=16;
    Object.values(s.fighters).forEach((f,i)=>{f.x=340+i*300;f.y=400;f.onGround=true;});
    s.fighters.a.blocking=id!=='twinblade';s.fighters.a.blockFrames=20;
    s.fighters.b.forceFrames=3;s.fighters.b.forceCooldown=240;s.fighters.b.forceAimX=-1;s.fighters.b.forceAimY=0;
    if(id==='twinblade'){s.fighters.a.splitSaberOut=true;s.fighters.a.saberOut=true;}
    const c=document.createElement('canvas');c.width=1280;c.height=720;c.style.cssText='width:640px;height:360px';classGrid.append(c);
    const r=new Renderer(c);r.playerLabels={a:'YOU'};
    r.addEvent({type:'forceCast',power:MASTER_CLASSES[id].force.id,x:340,y:400,aimX:1,aimY:0,radius:MASTER_CLASSES[id].force.range??80});
    r.draw(s);
    const snap={...s,fighters:Object.values(s.fighters)};
    check(interpolateSnapshots(snap,snap,0.5).fighters.a.masterClassId===id,'Class disappeared in interpolation');
  }
  const blasterCanvas=document.createElement('canvas');blasterCanvas.id='blaster-preview';blasterCanvas.width=1280;blasterCanvas.height=720;document.body.append(blasterCanvas);
  const blasterState=createInitialState(Array.from({length:8},(_,i)=>({id:'b'+i,name:'Blaster '+(i+1)})),7,null,'blaster',{map:'outpost'});
  blasterState.phase='playing';blasterState.tick=90;
  Object.values(blasterState.fighters).forEach((f,i)=>{f.blasterAmmo=i?12:0;f.hasSaber=i!==0;if(i!==0&&i%2===0)f.weaponId='saber';});
  blasterState.fighters.b2.blocking=true;blasterState.fighters.b2.blockFrames=3;
  blasterState.drops=[{id:50,weaponId:'saber',x:550,y:220,landed:false},{id:51,weaponId:'saber',x:850,y:420,landed:true}];
  blasterState.projectiles=[{id:52,weaponId:'blaster',ownerId:'b1',x:650,y:500,vx:12,vy:0},{id:53,weaponId:'blaster',ownerId:'b2',x:750,y:460,vx:-12,vy:-3,deflections:1}];
  const br=new Renderer(blasterCanvas);br.playerLabels={b0:'YOU'};br.addEvent({type:'returnToSender',x:720,y:400});br.draw(blasterState);
  const blasterSnap={...blasterState,fighters:Object.values(blasterState.fighters)};
  check(interpolateSnapshots(blasterSnap,blasterSnap,0.5).fighters.b1.blasterAmmo===12,'Rifle ammo lost in interpolation');
  check(br.ctx.shadowBlur===0,'Bolt glow leaked into other drawing');
  const juggernautGrid=document.createElement('div');juggernautGrid.id='juggernaut-preview';juggernautGrid.style.cssText='display:grid;grid-template-columns:640px 640px';document.body.append(juggernautGrid);
  for (const phase of ['countdown','playing','squadWin','jediWin']) {
    const j=createInitialState(Array.from({length:8},(_,i)=>({id:'j'+i,name:'Player '+(i+1)})),7,null,'juggernaut',{map:'reactor'});
    const c=document.createElement('canvas');c.width=1280;c.height=720;c.style.cssText='width:640px;height:360px';juggernautGrid.append(c);
    const r=new Renderer(c), jedi=Object.values(j.fighters).find(f=>f.isJedi), squad=Object.values(j.fighters).filter(f=>!f.isJedi);
    jedi.masterClassId=phase==='playing'?'twinblade':phase==='countdown'?'duelist':'sentinel';
    r.playerLabels={[jedi.id]:'YOU'};
    if(phase!=='countdown'){j.phase='playing';j.tick=100;jedi.blocking=true;jedi.blockFrames=3;squad[0].reloadFrames=60;}
    if(phase==='squadWin'||phase==='jediWin'){j.phase='roundEnd';j.roundWinnerTeam=phase==='squadWin'?'light':'dark';j.roundWinnerId=phase==='squadWin'?squad[0].id:jedi.id;}
    const jugText=[],jugFill=r.ctx.fillText.bind(r.ctx);r.ctx.fillText=(text,...args)=>{jugText.push(text);jugFill(text,...args)};
    r.draw(j);
    check(jugText.some(text=>text.includes(MASTER_CLASSES[jedi.masterClassId].name)),'Jedi class missing from HUD');
    check(jugText.some(text=>text.includes(MASTER_CLASSES[jedi.masterClassId].force.name.replace('Force ',''))),'Jedi Force power missing from HUD');
    const snap={...j,fighters:Object.values(j.fighters)};
    check(interpolateSnapshots(snap,snap,0.5).fighters[jedi.id].isJedi,'Jedi role lost in interpolation');
  }
  const deathmatchCanvas=document.createElement('canvas');deathmatchCanvas.id='deathmatch-preview';deathmatchCanvas.width=1280;deathmatchCanvas.height=720;document.body.append(deathmatchCanvas);
  const dm=createInitialState(Array.from({length:8},(_,i)=>({id:'dm'+i,name:'Duelist '+(i+1)})),7,null,'deathmatch',{map:'outpost'});
  dm.phase='playing';dm.tick=300;dm.matchTimer=25*60;
  dm.fighters.dm2.kills=4;dm.fighters.dm3.kills=4;dm.fighters.dm2.deaths=1;dm.fighters.dm3.deaths=1;
  dm.fighters.dm1.invulnFrames=45;dm.fighters.dm7.alive=false;dm.fighters.dm7.respawnTimer=60;
  const dr=new Renderer(deathmatchCanvas),dmText=[],dmFill=dr.ctx.fillText.bind(dr.ctx);dr.playerLabels={dm0:'YOU'};
  dr.ctx.fillText=(text,...args)=>{dmText.push(text);dmFill(text,...args)};dr.draw(dm);
  check(dmText.includes('FINAL 25 SECONDS'),'Final countdown not visible');
  check(dmText.filter(text=>text.includes('★ LEADER')).length===2,'Tied leader markers missing');
  check(dmText.some(text=>text.includes('LEADERS:')),'Leader status missing');
  const trainCanvas=document.createElement('canvas');trainCanvas.id='train-preview';trainCanvas.width=1280;trainCanvas.height=720;document.body.append(trainCanvas);
  const trainState=createInitialState(Array.from({length:8},(_,i)=>({id:'t'+i,name:'Rider '+(i+1)})),7,LEVELS.findIndex(l=>l.id==='frontier-express'),'quickdraw');
  trainState.phase='playing';trainState.tick=240;trainState.quickdraw.drawTick=0;
  Object.assign(trainState.fighters.t0,{x:245,y:709,onGround:true,crouching:true});
  Object.assign(trainState.fighters.t1,{x:1000,y:709,onGround:true,rollFrames:12,rollCooldown:60,dashDir:1});
  const tr=new Renderer(trainCanvas);tr.playerLabels={t0:'YOU'};tr.draw(trainState);
  const trainSnap={...trainState,fighters:Object.values(trainState.fighters)};
  const trainView=interpolateSnapshots(trainSnap,trainSnap,0.5);
  check(trainView.fighters.t0.crouching&&trainView.fighters.t1.rollFrames===12,'Online low poses missing');
  const poseProbe=new Renderer(document.createElement('canvas')),headYs=[],poseArc=poseProbe.ctx.arc.bind(poseProbe.ctx);
  poseProbe.ctx.arc=(x,y,r,...args)=>{if(r===8)headYs.push(y);poseArc(x,y,r,...args)};
  poseProbe.drawFighter(trainState.fighters.t0,240,null);check(headYs.includes(7),'Crouch head did not visibly lower');
  const westernGrid=document.createElement('div');westernGrid.id='western-preview';westernGrid.style.cssText='display:grid;grid-template-columns:640px 640px';document.body.append(westernGrid);
  for(const phase of ['blind','reveal','playing','finish']){
    const s=createInitialState(Array.from({length:8},(_,i)=>({id:'cow'+i,name:'Cowboy '+(i+1)})),7,null,'quickdraw');
    const c=document.createElement('canvas');c.width=1280;c.height=720;c.style.cssText='width:640px;height:360px';westernGrid.append(c);
    const r=new Renderer(c);r.playerLabels={cow0:'YOU'};
    if(phase==='reveal')s.countdownTimer=s.quickdraw.revealAt-QUICKDRAW.revealFrames;
    s.fighters.cow0.roundWins=2;s.fighters.cow1.roundWins=1;
    if(phase==='playing'||phase==='finish'){s.phase='playing';s.tick=1000;s.quickdraw.drawTick=0;s.fighters.cow0.hatFrames=5;s.fighters.cow1.reloadFrames=60;
      s.fighters.cow2.hatOff=true;
      r.addEvent({type:'hatNearMiss',id:'cow2',x:s.fighters.cow2.x,y:s.fighters.cow2.y-35,color:s.fighters.cow2.color,dir:1});
      s.projectiles=[{id:1,ownerId:'cow0',weaponId:'revolver',x:800,y:560,vx:8,vy:0},{id:2,ownerId:'cow1',weaponId:'revolver',x:1180,y:660,vx:-8,vy:0,deflections:1}];}
    r.draw(s);
    if(phase==='blind'){const pixel=r.ctx.getImageData(20,20,1,1).data;check(pixel[0]<10&&pixel[1]<10&&pixel[2]<10,'Blackout leaked world or HUD');}
    if(phase==='finish'){
      const f=s.fighters.cow2;f.alive=false;
      r.addEvent({type:'death',id:f.id,x:f.x,y:f.y,color:f.color,vx:8,vy:-4});r.addEvent({type:'roundEnd'});r.draw(s);
      check(r.inSlowmo,'Western final elimination missing slow motion');
    }
    const snap={...s,fighters:Object.values(s.fighters)};
    check(interpolateSnapshots(snap,snap,0.5).quickdraw.total===s.quickdraw.total,'Online blackout metadata lost');
    if(phase==='playing'){
      check(interpolateSnapshots(snap,snap,0.5).fighters.cow2.hatOff,'Lost hat missing online');
      check(r.effects.some(e=>e.type==='flyingHat'),'Near miss did not animate');
      const probe=new Renderer(document.createElement('canvas'));
      probe.addEvent({type:'hatNearMiss',x:600,y:400,dir:1,color:'#ffcc00'});
      for(let i=0;i<80;i++)probe.drawEffects();
      check(!probe.effects.some(e=>e.type==='flyingHat'),'Flying hat did not expire');
    }
  }
  const objectiveGrid=document.createElement('div');objectiveGrid.id='survival-objectives-preview';objectiveGrid.style.cssText='display:grid;grid-template-columns:640px 640px';document.body.append(objectiveGrid);
  for(const wave of [2,3,4,5]){
    let s=createInitialState(Array.from({length:4},(_,i)=>({id:'obj'+i,name:'Ally '+(i+1)})),7,null,'survival');
    while(s.survival.wave<wave){s.phase='intermission';s.survival.breakTimer=1;s=stepGame(s,{},1/60);}
    s.phase='playing';s=stepGame(s,{},1/60);s.survival.pending=['trooper','guard','flanker'];s.survival.spawnTimer=0;s=stepGame(s,{},1/60);
    if(wave===3)s.survival.objective.progress=90;
    if(wave===4)s.survival.objective.timer=420;
    if(wave===5){const boss=s.fighters[s.survival.objective.targetId];Object.assign(boss,{x:900,y:569,spawnFrames:0,bossPhase:2,bossGuard:2,attackWindup:24});}
    const c=document.createElement('canvas');c.width=1280;c.height=720;c.style.cssText='width:640px;height:360px';objectiveGrid.append(c);
    const r=new Renderer(c);r.playerLabels={obj0:'YOU'};r.draw(s);
    const snap={...s,fighters:Object.values(s.fighters)},view=interpolateSnapshots(snap,snap,0.5);
    check(view.survival.objective.type===s.survival.objective.type,'Objective metadata lost online');
    if(wave===5)check(view.fighters[s.survival.objective.targetId].bossGuard===2,'Boss guard missing from online display');
  }
  const survivalGrid=document.createElement('div');
  survivalGrid.style.cssText='display:grid;grid-template-columns:640px 640px';document.body.append(survivalGrid);
  for(const [count,phase] of [[1,'playing'],[8,'playing'],[2,'intermission'],[8,'ended']]){
    let s=createInitialState(Array.from({length:count},(_,i)=>({id:'ally'+i,name:'Ally '+(i+1)})),1,null,'survival');
    s.phase='playing';s.survival.wave=5;
    s.survival.pending=Array.from({length:14},(_,i)=>['swordsman','flanker','guard','elite'][i%4]);
    Object.values(s.fighters).forEach(f=>f.invulnFrames=100000);
    for(let i=0;i<600;i++)s=stepGame(s,{},1/60);
    Object.values(s.fighters).forEach(f=>f.invulnFrames=0);
    const npc=Object.values(s.fighters).find(f=>f.isNpc);npc.attackWindup=20;
    s.phase=phase;
    if(phase==='intermission'){s.survival.cleared=4;s.survival.breakTimer=150;}
    if(phase==='ended'){s.survival.cleared=5;s.survival.victory=true;s.winnerId='players';}
    const box=document.createElement('div');survivalGrid.append(box);box.append('Sword Survival / '+count+' players / '+phase);
    const c=document.createElement('canvas');c.width=1280;c.height=720;c.style.cssText='width:640px;height:360px';box.append(c);
    const r=new Renderer(c);r.playerLabels={ally0:'YOU'};
    const labels=[], original=r.ctx.fillText.bind(r.ctx);
    r.ctx.fillText=(text,...args)=>{labels.push(text);original(text,...args)};
    r.drawHUD(s);check(!labels.some(text=>/Swordsman|Flanker|Armored Guard|Elite Captain/.test(text)),'NPC leaked into player HUD');
    r.draw(s);
    const snapshot={...s,fighters:Object.values(s.fighters)};
    check(interpolateSnapshots(snapshot,snapshot,0.5).survival.wave===5,'Survival state lost in interpolation');
  }
  const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:720px';frame.src='/play?seed=1';document.body.append(frame);
  await new Promise(resolve=>frame.onload=resolve);
  const doc=frame.contentDocument;
  const wait=async(check)=>{for(let i=0;i<100&&!check();i++)await new Promise(r=>setTimeout(r,25));check()||(()=>{throw new Error('Local menu did not load')})()};
  await wait(()=>Array.from(doc.querySelectorAll('button')).some(b=>b.textContent.startsWith('Local')));
  Array.from(doc.querySelectorAll('button')).find(b=>b.textContent.startsWith('Local')).click();
  const card=Array.from(doc.querySelectorAll('button')).find(b=>b.textContent.startsWith('Sword Survival'));
  check(card,'Sword Survival missing from mode menu');
  const bounds=doc.querySelector('.panel').getBoundingClientRect();check(bounds.top>=0&&bounds.bottom<=722,'Mode menu overflows viewport');
  card.click();await wait(()=>frame.contentWindow.__game?.state.modeId==='survival');
  check(Object.keys(frame.contentWindow.__game.state.fighters).length===2,'Local co-op does not start with two humans');
  frame.contentWindow.__game.stop();
  const lobbyUI=await frame.contentWindow.eval("import('/js/ui.js')");
  let localPicks;
  lobbyUI.showMasterClassSelect({onStart:picks=>localPicks=picks,onBack(){}});
  doc.querySelector('[aria-label="Player 1 class"]').value='duelist';
  doc.querySelector('[aria-label="Player 2 class"]').value='twinblade';
  Array.from(doc.querySelectorAll('button')).find(b=>b.textContent==='Start Duel').click();
  check(localPicks.join(',')==='duelist,twinblade','Local class selections not passed to match');
  const lobbyPlayers=PLAYER_COLORS.map((c,i)=>({id:'p'+i,name:'Player '+(i+1),colorId:c.id,ready:i%2===0}));
  let pickedColor, pickedSettings;
  const lobbyArgs={players:lobbyPlayers,hostId:'p0',yourId:'p0',modeId:'saber',
    settings:{roundWins:10,teams:'always',map:SABER_MAPS[0].id},onReady(){},onStart(){},onModeChange(){},
    onColorChange(id){pickedColor=id},onSettingsChange(value){pickedSettings=value}};
  let pickedClass;
  lobbyUI.showLobby({...lobbyArgs,modeId:'master',yourId:'p1',players:lobbyPlayers.slice(0,2),onClassChange:id=>pickedClass=id});
  const classSelect=doc.querySelector('[aria-label="Your class"]');
  check(classSelect.options.length===3&&!classSelect.disabled,'Guest cannot choose a class');
  classSelect.value='twinblade';classSelect.dispatchEvent(new Event('change'));
  check(pickedClass==='twinblade','Online class picker lost class ID');
  lobbyUI.showLobby({...lobbyArgs,players:lobbyPlayers.slice(0,2)});
  check(doc.querySelectorAll('.color-group').length===2,'Missing side groups');
  check(doc.querySelector('.color-group legend').textContent.includes('Light Side'),'Missing Light Side heading');
  check(doc.querySelector('[aria-label="Yellow, Dark Side"]') && doc.querySelector('[aria-label="Purple, Light Side"]'), 'Incorrect Yellow/Purple sides');
  const green=doc.querySelector('[aria-label="Green, Light Side"]');green.click();
  check(pickedColor==='green','Color selection does not send selected ID');
  check(doc.querySelector('[aria-label^="Red, Dark Side"]').disabled,'Taken color not disabled');
  const target=doc.querySelector('[aria-label="Match length"]');target.value='5';target.dispatchEvent(new Event('change'));
  check(pickedSettings.roundWins===5&&pickedSettings.teams==='always','Host settings lost fields');
  lobbyUI.showLobby({...lobbyArgs,yourId:'p1'});
  check(Array.from(doc.querySelectorAll('.setting-row select')).every(s=>s.disabled),'Guest can edit host settings');
  lobbyUI.showLobby(lobbyArgs);
  let lobbyPanel=doc.querySelector('.lobby-panel');
  const readyControl=doc.querySelector('[data-lobby-control="ready"]');
  readyControl.focus({preventScroll:true});
  lobbyPanel.scrollTop=180;
  const savedScroll=lobbyPanel.scrollTop;
  check(savedScroll>0,'Lobby scroll regression requires overflowing content');
  lobbyUI.showLobby({...lobbyArgs,players:lobbyPlayers.map(p=>p.id==='p1'?{...p,ready:!p.ready}:p)});
  lobbyPanel=doc.querySelector('.lobby-panel');
  check(Math.abs(lobbyPanel.scrollTop-savedScroll)<2,'Ready update jumped lobby to the top');
  check(doc.activeElement?.dataset.lobbyControl==='ready','Ready update lost keyboard focus');
  lobbyUI.showLobby({...lobbyArgs,players:lobbyPlayers.map(p=>p.id==='p1'?{...p,colorId:'orange'}:p)});
  check(Math.abs(doc.querySelector('.lobby-panel').scrollTop-savedScroll)<2,'Color update jumped lobby to the top');
  frame.style.width='390px';
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  check(doc.querySelector('.panel').getBoundingClientRect().width<=390,'Lobby overflows narrow screen');
  frame.style.width='1280px';
  // Keep the full eight-player lobby in the visual preview.
  const sent=[];
  keys.attach(emoteCanvas);
  const chat=new ChatPanel({onSend:text=>sent.push(text),onTyping:typing=>{keys.suspended=typing;keys.reset()}});
  chat.setEnabled(true);chat.setInMatch(true);
  window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyD',bubbles:true}));
  check(keys.getInput(0).right,'Input fixture did not hold movement');
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true}));
  check(chat.isOpen&&document.activeElement===chat.input,'Enter did not focus chat');
  check(!keys.getInput(0).right,'Opening chat left held movement active');
  for(const code of ['KeyW','KeyF','Digit1','KeyQ','KeyE','KeyR','ShiftLeft']) chat.input.dispatchEvent(new KeyboardEvent('keydown',{code,bubbles:true}));
  emoteCanvas.dispatchEvent(new MouseEvent('mousedown',{button:0,bubbles:true}));
  check(!Object.values(keys.getInput(0)).some(Boolean),'Typing or clicking chat leaked into game controls');
  chat.input.value='Hello friends';chat.form.requestSubmit();
  check(sent[0]==='Hello friends'&&!chat.isOpen&&!keys.suspended,'Send did not release chat focus');
  chat.open();chat.input.value='cancel me';
  chat.input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));
  check(!chat.isOpen&&chat.input.value===''&&sent.length===1,'Escape sent a message or failed to cancel');
  chat.addMessage({name:'<img src=x>',text:'<script>bad<'+'/script>',color:'#4da6ff'});
  check(!chat.log.querySelector('img,script')&&chat.log.textContent.includes('<script>'),'Chat rendered HTML');
  chat.open();
  chat.addMessage({name:'Bob',text:'Still here after ready changes',color:'#ff4040'});
  chat.input.value='unfinished draft';lobbyUI.showLobby(lobbyArgs);
  check(chat.input.value==='unfinished draft'&&chat.log.children.length===2,'Lobby update erased chat');
  for(let i=0;i<50;i++)chat.addMessage({name:'Bob',text:'message '+i,color:'#ff4040'});
  check(chat.log.children.length===40,'Client history grew beyond its cap');
  chat.setEnabled(false);check(chat.element.hidden&&!keys.suspended&&chat.log.children.length===0,'Disconnect did not clear chat');
  chat.element.remove();
  const {ChatPanel:FrameChat}=await frame.contentWindow.eval("import('/js/chat.js')");
  const previewChat=new FrameChat({onSend(){},onTyping(){}});
  previewChat.setEnabled(true);
  previewChat.addMessage({name:'Alice',text:'Ready for another duel?',color:'#4da6ff'});
  previewChat.addMessage({name:'Bob',text:'That last parry was ridiculous 😂',color:'#ffe16a'});
  previewChat.open();
  frame.style.width='390px';
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const chatBounds=previewChat.element.getBoundingClientRect();
  check(chatBounds.left>=0&&chatBounds.right<=390,'Chat overflows narrow screen');
  frame.style.width='1280px';
  const NativeContext=window.AudioContext;
  window.AudioContext=class extends OfflineAudioContext {constructor(){super(1,44100,44100)}resume(){return Promise.resolve()}};
  const cues=[{type:'saberBlock',parry:false},{type:'saberBlock',parry:true},{type:'saberClash'},
    {type:'guardBreak'},{type:'hit',cause:'saber'},{type:'saberSwing'},{type:'saberThrow'},{type:'saberCatch'},
    {type:'forceWindup'},{type:'forceCast',power:'pull'},{type:'forceCast',power:'push'},
    {type:'shot',weaponId:'blaster'},{type:'shot',weaponId:'survivalBlaster'},{type:'weaponSwap'},
    {type:'shot',weaponId:'revolver'},{type:'hatFlick'},{type:'hatNearMiss'},{type:'bulletDeflect'},{type:'reload'},{type:'reloadDone'},
    {type:'saberSwing',weaponId:'katana'},{type:'saberClash',weaponId:'katana'},
    {type:'saberBlock',weaponId:'katana',parry:false}];
  const samples=[];
  const movementCues=[{type:'jump',air:false},{type:'jump',air:true},{type:'wallJump'},
    {type:'land',impact:0.2},{type:'land',impact:1},{type:'dash'},{type:'combatRoll'},{type:'bounce'},
    {type:'pickup',weaponId:'blaster'},{type:'roundStart'},{type:'roundEnd'},{type:'matchEnd'}];
  const isWestern=cue=>cue.weaponId==='revolver'||['hatFlick','hatNearMiss','bulletDeflect','reload','reloadDone'].includes(cue.type);
  for(const cue of [...cues,...movementCues,
    ...['saber','classic','quickdraw'].map(modeId=>({type:'movementPalette',modeId})),
    {type:'countdown',modeId:'saber'},{type:'countdown',modeId:'classic'},
    {type:'deathmatchWarning'},{type:'movementCrowd'},{type:'muted'},{type:'crowd'},{type:'westernCrowd'},{type:'westernAtmosphere'}]){
    const audio=new AudioManager();audio.muted=false;audio.volume=0.5;audio.unlock();
    if(cue.modeId)audio.update({modeId:cue.modeId,phase:'playing',fighters:{}});
    if(cue.type==='muted'){audio.setMuted(true);audio.addEvent(cues[1]);}
    else if(cue.type==='deathmatchWarning'){
      let notes=0;const tone=audio._tone.bind(audio);audio._tone=args=>{notes++;tone(args)};
      const state={modeId:'deathmatch',phase:'playing',matchTimer:30*60,fighters:{}};
      audio.update(state);const first=notes;audio.update(state);check(notes===first&&first>0,'Countdown warning repeated or silent');
      audio.update({...state,matchTimer:29*60});check(notes===first,'Warning beeps every frame');
      audio.update({...state,matchTimer:10*60});check(notes>first,'Final seconds not audible');
    }
    else if(cue.type==='countdown')audio.update({modeId:cue.modeId,phase:'countdown',countdownTimer:180,fighters:{}});
    else if(cue.type==='movementPalette'){for(const event of movementCues)audio.addEvent(event);}
    else if(cue.type==='movementCrowd'){audio.update({modeId:'saber',phase:'playing',fighters:{}});for(let i=0;i<8;i++)for(const event of [{type:'jump',air:true},{type:'dash'},{type:'land',impact:1},{type:'saberBlock',parry:true}])audio.addEvent(event);}
    else if(cue.type==='crowd'){for(let i=0;i<8;i++){audio.addEvent({type:'saberSwing'});for(const event of cues.filter(c=>!isWestern(c)))audio.addEvent(event);}}
    else if(cue.type==='westernCrowd'){for(let i=0;i<8;i++)for(const event of cues.filter(isWestern))audio.addEvent(event);}
    else if(cue.type==='westernAtmosphere')audio.update(createInitialState([{id:'a'},{id:'b'}],7,null,'quickdraw'));
    else audio.addEvent(cue);
    const buffer=await audio.ctx.startRendering(), data=buffer.getChannelData(0);
    let energy=0,peak=0;for(const value of data){check(Number.isFinite(value),'Nonfinite audio');energy+=value*value;peak=Math.max(peak,Math.abs(value));}
    check(cue.type==='muted'?energy<1e-10:energy>(['hatFlick','hatNearMiss'].includes(cue.type)?0.003:0.01),'Cue must sound, mute must silence: '+JSON.stringify(cue)+' energy='+energy);
    check(peak<1,'Audio clipping: '+cue.type+' '+peak);
    samples.push({cue:cue.type,parry:cue.parry,energy:Math.round(energy*1000)/1000,peak:Math.round(peak*1000)/1000});
    audio.setMuted(false); // restore user preference after the mute check
  }
  // Render across the exact cutoff and verify the piano has no audible tail.
  const pianoAudio=new AudioManager();pianoAudio.muted=false;pianoAudio.unlock();
  const pianoState=createInitialState([{id:'a'},{id:'b'}],7,null,'quickdraw');
  pianoAudio._updateWesternMusic(pianoState);
  check(pianoAudio._piano.voices.size>0,'Piano never started');
  const paused=pianoAudio.ctx.suspend(0.2), renderedPiano=pianoAudio.ctx.startRendering();
  await paused;pianoAudio._updateWesternMusic({...pianoState,phase:'playing'});
  check(pianoAudio._piano===null,'Piano survived DRAW');
  await OfflineAudioContext.prototype.resume.call(pianoAudio.ctx);
  const pianoBuffer=await renderedPiano, pianoData=pianoBuffer.getChannelData(0);
  check(pianoData.slice(0,8000).some(v=>Math.abs(v)>0.001),'Piano is silent');
  check(pianoData.slice(14000).every(v=>Math.abs(v)<1e-8),'Piano rings after DRAW');
  pianoAudio._updateWesternMusic(pianoState);pianoAudio.setMuted(true);
  check(pianoAudio._piano===null,'Muting leaves piano active');
  pianoAudio.setMuted(false);
  pianoAudio.addEvent({type:'roundStart',quickdraw:true,round:pianoState.roundNumber});
  pianoAudio._updateWesternMusic(pianoState);
  check(pianoAudio._piano===null,'Stale online countdown restarted piano after DRAW');
  pianoAudio.update(null);pianoAudio._updateWesternMusic(pianoState);
  check(pianoAudio._piano!==null,'New match could not restart piano');pianoAudio.update(null);
  window.AudioContext=NativeContext;
  const result=document.createElement('pre');result.style.whiteSpace='pre-wrap';result.textContent='Canvas, snapshot, and offline audio checks passed. '+JSON.stringify(samples);document.body.append(result);
  document.body.dataset.result='passed';
}catch(error){document.body.dataset.result='failed';document.body.append(String(error.stack));}
</script></body>`;
const server=http.createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(page);return;}
  const path=new URL(req.url,'http://localhost').pathname;
  const file=path==='/play'?'client/index.html':path.startsWith('/js/')||path.startsWith('/css/')?'client'+path:path;
  try{res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript'})[extname(file)]??'text/plain');res.end(await readFile(join(root,file)));}
  catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const chrome=process.env.CHROME_BIN ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let browser, socket;
try {
  browser=spawn(chrome,['--headless','--disable-gpu','--no-first-run', '--force-device-scale-factor=1',
    '--window-size=1280,1620','--hide-scrollbars','--remote-debugging-port=0',
    '--user-data-dir='+join(scratch,'profile'), 'about:blank'],
  {windowsHide:true,stdio:['ignore','pipe','pipe']});
  let launchError;browser.on('error',e=>launchError=e);
  browser.stdout.resume();browser.stderr.resume();
  let port;
  const deadline=Date.now()+10000;
  while(!port){
    if(launchError)throw launchError;
    if(Date.now()>deadline)throw new Error('Chrome did not expose its debugging port');
    try{port=(await readFile(join(scratch,'profile','DevToolsActivePort'),'utf8')).split('\n')[0];}
    catch{await new Promise(r=>setTimeout(r,50));}
  }
  const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const tab=tabs.find(t=>t.type==='page');
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r,reject)=>{socket.addEventListener('open',r,{once:true});socket.addEventListener('error',reject,{once:true})});
  let seq=0;const pending=new Map();
  socket.addEventListener('message',({data})=>{const m=JSON.parse(data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}});
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timed out: '+method))},30000);
    pending.set(id,m=>{clearTimeout(timer);m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result)});
    socket.send(JSON.stringify({id,method,params}));
  });
  await call('Page.enable');
  await call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
  let evaluated;
  for(let attempt=0;attempt<3;attempt++){
    try{evaluated=await call('Runtime.evaluate',{expression:"new Promise(resolve=>{const poll=()=>{const status=document.body?.dataset.result;if(status)resolve({status,text:document.body.innerText});else setTimeout(poll,25)};poll()})",awaitPromise:true,returnByValue:true});break;}
    catch(error){if(attempt===2||!error.message.includes('context was destroyed'))throw error;}
  }
  const outcome=evaluated.result.value;
  if(outcome?.status!=='passed')throw new Error(outcome?.text??JSON.stringify(evaluated));
  const metrics=await call('Page.getLayoutMetrics');
  const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
    clip:{x:0,y:0,width:1280,height:Math.ceil(metrics.cssContentSize.height),scale:1}});
  await writeFile(join(scratch,'feedback.png'),Buffer.from(screenshot.data,'base64'));
  const frameBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('iframe').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const chatShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:frameBounds.result.value});
  await writeFile(join(scratch,'chat.png'),Buffer.from(chatShot.data,'base64'));
  const westernBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#western-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const westernShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:westernBounds.result.value});
  await writeFile(join(scratch,'western.png'),Buffer.from(westernShot.data,'base64'));
  const blasterBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#blaster-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const blasterShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:blasterBounds.result.value});
  await writeFile(join(scratch,'blaster.png'),Buffer.from(blasterShot.data,'base64'));
  const juggernautBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#juggernaut-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const juggernautShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:juggernautBounds.result.value});
  await writeFile(join(scratch,'juggernaut.png'),Buffer.from(juggernautShot.data,'base64'));
  const trainBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#train-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const trainShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:trainBounds.result.value});
  await writeFile(join(scratch,'train.png'),Buffer.from(trainShot.data,'base64'));
  const deathmatchBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#deathmatch-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const deathmatchShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:deathmatchBounds.result.value});
  await writeFile(join(scratch,'deathmatch.png'),Buffer.from(deathmatchShot.data,'base64'));
  const objectivesBounds=await call('Runtime.evaluate',{expression:"(()=>{const r=document.querySelector('#survival-objectives-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:1280,height:720,scale:1}})()",returnByValue:true});
  const objectivesShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:objectivesBounds.result.value});
  await writeFile(join(scratch,'survival-objectives.png'),Buffer.from(objectivesShot.data,'base64'));
  console.log('Feedback Canvas and Web Audio checks passed. Screenshot: '+join(scratch,'feedback.png'));
  console.log(outcome.text.split('Canvas, snapshot, and offline audio checks passed. ')[1]??'');
} finally {socket?.close();browser?.kill();server.close();}
