import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import WebSocket from 'ws';
import {LEVELS} from '../shared/levels.js';
const port=3183,clients=[];
const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),GAME_SEED:'7'},windowsHide:true,stdio:['ignore','pipe','pipe']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){const end=Date.now()+8000;while(!fn()){if(Date.now()>end)throw new Error('High Noon online timed out');await sleep(20)}}
const send=(c,type,rest={})=>c.ws.send(JSON.stringify({type,...rest}));
async function connect(name){
  const c={ws:new WebSocket('ws://127.0.0.1:'+port),id:null,lobby:null,snaps:[],seq:0};clients.push(c);
  c.ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='WELCOME')c.id=m.yourId;if(m.type==='LOBBY_STATE')c.lobby=m;if(m.type==='SNAPSHOT')c.snaps.push(m)});
  await new Promise((r,j)=>{c.ws.once('open',r);c.ws.once('error',j)});send(c,'JOIN',{name});await wait(()=>c.lobby);return c;
}
try{
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('Startup timed out')),7000);server.once('error',reject);server.stdout.on('data',d=>{if(String(d).includes('listening')){clearTimeout(t);resolve()}});server.stderr.on('data',d=>process.stderr.write(d));});
  for(let i=0;i<8;i++)await connect('Cowboy '+i);
  send(clients[0],'SET_MODE',{modeId:'quickdraw'});await wait(()=>clients.every(c=>c.lobby.modeId==='quickdraw'));
  for(const c of clients)send(c,'READY',{ready:true});await wait(()=>clients[0].lobby.players.every(p=>p.ready));
  send(clients[0],'START_MATCH');await wait(()=>clients.every(c=>c.snaps.length));
  const first=clients[0].snaps[0];assert.equal(first.phase,'countdown');assert.equal(LEVELS[first.levelIndex].tag,'western');
  for(const c of clients){assert.deepEqual(c.snaps[0].fighters.map(f=>[f.id,f.x,f.y]),first.fighters.map(f=>[f.id,f.x,f.y]));assert.deepEqual(c.snaps[0].quickdraw,first.quickdraw);assert.ok(c.snaps[0].fighters.every(f=>f.hatOff===false),'authoritative cosmetic hat state is broadcast');}
  await wait(()=>clients.every(c=>c.snaps.at(-1).phase==='playing'));
  const a=clients[0],b=clients[1];
  send(a,'INPUT',{seq:a.seq++,input:{shoot:true,aimY:-1}});
  send(b,'INPUT',{seq:b.seq++,input:{block:true,aimX:1}});
  await wait(()=>clients.every(c=>c.snaps.some(s=>s.fighters.find(f=>f.id===a.id).ammo===5)));
  assert.ok(clients.every(c=>c.snaps.some(s=>s.events.some(e=>e.type==='shot'&&e.weaponId==='revolver'))),'shot seen on all screens');
  assert.ok(clients.every(c=>c.snaps.some(s=>s.fighters.find(f=>f.id===b.id).hatFrames>0)),'hat window seen on all screens');
  send(a,'INPUT',{seq:a.seq++,input:{force:true}});
  await wait(()=>clients.every(c=>c.snaps.some(s=>s.fighters.find(f=>f.id===a.id).reloadFrames>0)));
  send(b,'INPUT',{seq:b.seq++,input:{crouch:true}});
  await wait(()=>clients.every(c=>c.snaps.some(s=>s.fighters.find(f=>f.id===b.id).crouching)));
  send(b,'INPUT',{seq:b.seq++,input:{dash:true,right:true}});
  await wait(()=>clients.every(c=>c.snaps.some(s=>s.fighters.find(f=>f.id===b.id).rollFrames>0)));
  console.log('High Noon online: eight clients share random spawns, blackout timing, DRAW, ammo, shots, hats, reloads, crouching and rolls.');
}finally{for(const c of clients)c.ws.close();server.kill()}
