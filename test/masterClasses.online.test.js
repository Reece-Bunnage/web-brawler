import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
const port=3181, clients=[];
const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),GAME_SEED:'7'},windowsHide:true,stdio:['ignore','pipe','pipe']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){const end=Date.now()+7000;while(!fn()){if(Date.now()>end)throw new Error('Master online timed out');await sleep(20)}}
const send=(c,type,rest={})=>c.ws.send(JSON.stringify({type,...rest}));
async function connect(name){
  const c={ws:new WebSocket('ws://127.0.0.1:'+port),id:null,lobby:null,snapshots:[],seq:0};clients.push(c);
  c.ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='WELCOME')c.id=m.yourId;if(m.type==='LOBBY_STATE')c.lobby=m;if(m.type==='SNAPSHOT')c.snapshots.push(m)});
  await new Promise((r,j)=>{c.ws.once('open',r);c.ws.once('error',j)});send(c,'JOIN',{name});await wait(()=>c.lobby);return c;
}
try {
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out')),7000);server.once('error',reject);server.stdout.on('data',data=>{if(String(data).includes('listening')){clearTimeout(timer);resolve()}});server.stderr.on('data',data=>process.stderr.write(data));});
  const a=await connect('Twin'),b=await connect('Staff');
  send(a,'SET_MODE',{modeId:'master'});await wait(()=>b.lobby.modeId==='master');
  send(a,'SELECT_CLASS',{classId:'twinblade'});send(b,'SELECT_CLASS',{classId:'sentinel'});
  await wait(()=>clients.every(c=>c.lobby.players.find(p=>p.id===a.id).classId==='twinblade'));
  for(const c of clients)send(c,'READY',{ready:true});await wait(()=>a.lobby.players.every(p=>p.ready));
  send(a,'START_MATCH');await wait(()=>clients.every(c=>c.snapshots.at(-1)?.phase==='playing'));
  const before=b.snapshots.length;
  for(const c of clients)send(c,'INPUT',{seq:c.seq++,input:{ability:true,aimX:c===a?1:-1}});
  await wait(()=>clients.every(c=>c.snapshots.some(s=>s.fighters.find(f=>f.id===a.id)?.splitSaberOut)));
  for(const c of clients){
    const snapshot=c.snapshots.findLast(s=>s.fighters.find(f=>f.id===a.id)?.splitSaberOut);
    const twin=snapshot.fighters.find(f=>f.id===a.id),staff=snapshot.fighters.find(f=>f.id===b.id);
    assert.equal(twin.masterClassId,'twinblade');assert.equal(twin.weaponId,'saber');assert.equal(twin.throwsLeft,8);assert.ok(twin.abilityCooldown>0);
    assert.equal(staff.masterClassId,'sentinel');assert.ok(staff.abilityFrames>0);
    assert.ok(snapshot.projectiles.some(p=>p.ownerId===a.id&&!p.doubleBlade));
  }
  assert.ok(b.snapshots.length>before,'observer continues receiving snapshots');
  for(const c of clients)send(c,'INPUT',{seq:c.seq++,input:{}});
  await wait(()=>b.snapshots.at(-1)?.fighters.find(f=>f.id===a.id)?.saberOut===false);
  console.log('Master online: class picks, split ownership, spin, cooldowns and return visible on both clients.');
} finally {for(const c of clients)c.ws.close();server.kill()}
