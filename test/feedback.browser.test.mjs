// Optional real Canvas/Web Audio check; no npm dependencies. Set CHROME_BIN if
// Chrome is elsewhere. Run with: node test/feedback.browser.test.mjs
import http from 'node:http';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const scratch = await mkdtemp(join(tmpdir(), 'brawler-feedback-'));
const root = fileURLToPath(new URL('../', import.meta.url));
const page = `<!doctype html><body style="margin:0;background:#0c101a;color:white;font:18px sans-serif">
<script type="module">
import { Renderer, interpolateSnapshots } from '/client/js/renderer.js';
import { AudioManager } from '/client/js/audio.js';
import { createInitialState } from '/shared/simulation.js';
import { roundHighlightsFor } from '/shared/feedback.js';
import { LEVELS } from '/shared/levels.js';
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
  const NativeContext=window.AudioContext;
  window.AudioContext=class extends OfflineAudioContext {constructor(){super(1,44100,44100)}resume(){return Promise.resolve()}};
  const cues=[{type:'saberBlock',parry:false},{type:'saberBlock',parry:true},{type:'saberClash'},
    {type:'guardBreak'},{type:'hit',cause:'saber'},{type:'saberThrow'},{type:'saberCatch'}];
  const samples=[];
  for(const cue of [...cues,{type:'muted'},{type:'crowd'}]){
    const audio=new AudioManager();audio.muted=false;audio.volume=0.5;audio.unlock();
    if(cue.type==='muted'){audio.setMuted(true);audio.addEvent(cues[1]);}
    else if(cue.type==='crowd'){for(let i=0;i<8;i++){audio.addEvent({type:'saberSwing'});for(const event of cues)audio.addEvent(event);}}
    else audio.addEvent(cue);
    const buffer=await audio.ctx.startRendering(), data=buffer.getChannelData(0);
    let energy=0,peak=0;for(const value of data){check(Number.isFinite(value),'Nonfinite audio');energy+=value*value;peak=Math.max(peak,Math.abs(value));}
    check(cue.type==='muted'?energy<1e-10:energy>0.01,'Cue must sound, mute must silence');
    check(peak<1,'Audio clipping: '+cue.type+' '+peak);
    samples.push({cue:cue.type,parry:cue.parry,energy:Math.round(energy*1000)/1000,peak:Math.round(peak*1000)/1000});
    audio.setMuted(false); // restore user preference after the mute check
  }
  window.AudioContext=NativeContext;
  const result=document.createElement('pre');result.style.whiteSpace='pre-wrap';result.textContent='Canvas, snapshot, and offline audio checks passed. '+JSON.stringify(samples);document.body.append(result);
  document.body.dataset.result='passed';
}catch(error){document.body.dataset.result='failed';document.body.append(String(error.stack));}
</script></body>`;
const server=http.createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(page);return;}
  try{res.setHeader('Content-Type','text/javascript');res.end(await readFile(join(root,req.url)));}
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
  const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
  await writeFile(join(scratch,'feedback.png'),Buffer.from(screenshot.data,'base64'));
  console.log('Feedback Canvas and Web Audio checks passed. Screenshot: '+join(scratch,'feedback.png'));
  console.log(outcome.text.split('Canvas, snapshot, and offline audio checks passed. ')[1]??'');
} finally {socket?.close();browser?.kill();server.close();}
