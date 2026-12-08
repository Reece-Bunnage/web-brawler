// Real sockets verify host rules and color/side choices reach every screen.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { SABER_MAPS, colorFor } from '../shared/lobby.js';
import { LEVELS } from '../shared/levels.js';

const port = 3179, clients = [];
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function wait(check) {
  const end = Date.now() + 7000;
  while (!check()) { if(Date.now() > end) throw new Error('Timed out waiting for lobby/match state');await sleep(25); }
}
const send = (c, type, extra = {}) => c.ws.send(JSON.stringify({type, ...extra}));
async function connect(name) {
  const c = { ws: new WebSocket('ws://127.0.0.1:' + port), id: null, lobby: null, snap: null, errors: [], chat: [], history: [] };
  clients.push(c);
  c.ws.on('message', raw => {
    const m = JSON.parse(raw);
    if(m.type === 'WELCOME') c.id=m.yourId;
    if(m.type === 'LOBBY_STATE') c.lobby=m;
    if(m.type === 'SNAPSHOT') c.snap=m;
    if(m.type === 'ERROR') c.errors.push(m.message);
    if(m.type === 'CHAT') c.chat.push(m.message);
    if(m.type === 'CHAT_HISTORY') c.history=m.messages;
  });
  await new Promise((resolve,reject)=>{c.ws.once('open',resolve);c.ws.once('error',reject)});
  send(c,'JOIN',{name});await wait(()=>c.id&&c.lobby);return c;
}
try {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Server startup timed out')),7000);
    server.once('error',reject);
    server.stdout.on('data', data=>{if(String(data).includes('listening')){clearTimeout(timer);resolve()}});
    server.stderr.on('data',data=>process.stderr.write(data));
  });
  const alice=await connect('Alice'),bob=await connect('Bob');
  send(alice,'CHAT',{text:'Hello lobby!'});
  await wait(()=>bob.chat.length===1&&alice.chat.length===1);
  assert.equal(bob.chat[0].name,'Alice');assert.equal(bob.chat[0].text,'Hello lobby!');
  const casey=await connect('Casey');
  assert.equal(casey.history.at(-1).text,'Hello lobby!','late joiner receives lobby chat history');
  send(alice,'SET_MODE',{modeId:'saber'});await wait(()=>casey.lobby.modeId==='saber');
  send(bob,'SET_SETTINGS',{settings:{roundWins:10}});await sleep(80);
  assert.equal(bob.lobby.settings.roundWins,5,'guest cannot change settings');
  send(alice,'SET_SETTINGS',{settings:{roundWins:10,teams:'always',map:SABER_MAPS[2].id}});
  send(bob,'SELECT_COLOR',{colorId:'gold'});
  await wait(()=>clients.every(c=>c.lobby.settings.roundWins===10&&c.lobby.players.find(p=>p.id===bob.id)?.colorId==='gold'));
  send(casey,'SELECT_COLOR',{colorId:'gold'});await wait(()=>casey.errors.length);
  assert.equal(casey.lobby.players.find(p=>p.id===casey.id).colorId,'green','taken color stays unique');
  for(const c of clients)send(c,'READY',{ready:true});
  await wait(()=>alice.lobby.players.every(p=>p.ready));
  send(alice,'START_MATCH');await wait(()=>clients.every(c=>c.snap));
  for(const c of clients) {
    assert.equal(c.snap.settings.teams,'always');assert.equal(c.snap.settings.roundWins,10);
    assert.equal(LEVELS[c.snap.levelIndex].id,SABER_MAPS[2].id);
    assert.equal(c.snap.teamRound,true);
    const bobView=c.snap.fighters.find(f=>f.id===bob.id);
    assert.equal(bobView.color,colorFor('gold').color);assert.equal(bobView.team,'dark');
    assert.ok(bobView.isMaster);assert.equal(bobView.hp,200);assert.equal(bobView.throwsLeft,8);
    assert.ok(c.snap.fighters.filter(f=>f.id!==bob.id).every(f=>f.team==='light'));
  }
  send(bob,'CHAT',{text:'Hello match!'});
  await wait(()=>clients.every(c=>c.chat.at(-1)?.text==='Hello match!'));
  assert.ok(clients.every(c=>c.chat.at(-1).color===colorFor('gold').color),'chat follows selected color');
  console.log('Online lobby: all clients received chosen rules, fixed arena, unique colors and persistent sides.');
} finally { for(const c of clients)c.ws.close();server.kill(); }
