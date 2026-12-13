// Procedural sound effects (Web Audio). No asset files — every sound is
// synthesized from oscillators and filtered noise. Layered wind, foley-style
// impacts and smooth cinematic pulses keep movement and flow out of chiptune
// territory without downloading samples.
//
// It consumes the SAME event stream the renderer does (addEvent), plus a
// per-frame update(state) for continuous/stateful sounds (the sniper charge
// whine and the countdown beeps). Audio is client-only, so nothing here can
// affect the sim or desync online.

import { WEAPONS } from '/shared/weapons.js';
import { TICK_RATE } from '/shared/constants.js';
import { getMode } from '/shared/modes.js';

const SNIPER_CHARGE = WEAPONS.sniper.chargeFrames;
const STORE_KEY = 'brawler.audio';

export class AudioManager {
  constructor() {
    this.ctx = null;          // created lazily on first user gesture
    this.master = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.volume = 0.5;
    this._lastPlay = new Map(); // throttle key → ctx time
    this._whine = null;         // active sniper-charge oscillator
    this._lastCountSec = null;  // last countdown second beeped
    this._piano = null;
    this._westernBootStep = null;
    this._modeId = 'classic';
    this._lastMatchSec = null;

    // Restore saved preferences.
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (typeof saved.muted === 'boolean') this.muted = saved.muted;
      if (typeof saved.volume === 'number') this.volume = saved.volume;
    } catch { /* ignore */ }
  }

  // Browsers block audio until a user gesture; call this from the first
  // keydown/pointerdown. Idempotent — also resumes a suspended context.
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      // Eight simultaneous swings can stack sharply: a limiter preserves the
      // identity of each cue without letting crowded exchanges clip.
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.knee.value = 12;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.12;
      this.master.connect(limiter).connect(this.ctx.destination);
      this.noiseBuffer = this._makeNoise();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted) this._stopPiano();
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
    this._persist();
  }

  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.value = this.volume;
    this._persist();
  }

  _persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ muted: this.muted, volume: this.volume })); }
    catch { /* ignore */ }
  }

  // --- Event → sound ---------------------------------------------------------

  addEvent(ev) {
    if (!this.ctx || this.muted) return;
    switch (ev.type) {
      case 'sledBank':
        this._noise({ duration: 0.18, type: 'lowpass', freq: 1800, freqEnd: 500, gain: 0.15 });
        this._tone({ freq: 523, type: 'sine', decay: 0.18, gain: 0.14 });
        this._tone({ freq: 784, type: 'triangle', decay: 0.26, gain: 0.12, t: 0.08 });
        break;
      case 'shot': this._shot(ev); break;
      case 'punch': this._punch(); break;
      case 'hit': ev.cause === 'saber' || ev.cause === 'saberThrow' ? this._saberHit() : this._hit(); break;
      case 'explosion': this._explosion(ev); break;
      case 'death': this._death(); break;
      case 'jump': this._jump(ev); break;
      case 'wallJump': this._jump({ ...ev, air: true });break;
      case 'land': this._land(ev);break;
      case 'dash': this._dash(); break;
      case 'combatRoll': this._dash();this._boot(0.8);break;
      case 'bounce': this._bounce(); break;
      case 'pickup': this._pickup(ev); break;
      case 'ladderUp': this._pickup(); break;
      case 'respawn': this._respawn(); break;
      case 'bombArm': this._bombPass(); break;
      case 'bombPass': this._bombPass(); break;
      case 'bombExplode': this._explosion({ radius: 90 }); break;
      case 'saberSwing': ev.weaponId === 'katana' ? this._steelSwing() : this._saberSwing(); break;
      case 'saberClash': ev.weaponId === 'katana' ? this._steelClash() : this._saberClash(); break;
      case 'crystalBreak': this._saberClash(); break;
      case 'saberBlock': ev.parry ? this._saberParry() : ev.weaponId === 'katana' ? this._steelClash() : this._saberBlock(); break;
      case 'guardBreak': this._guardBreak(); break;
      case 'saberThrow': this._saberThrow(); break;
      case 'saberCatch': this._saberCatch(); break;
      case 'classCue': this._saberParry(); break;
      case 'forceWindup':
        this._tone({ freq: 160, freqEnd: 500, type: 'sine', decay: 0.18, gain: 0.12 });break;
      case 'forceCast':
        this._noise({ duration: 0.24, type: 'bandpass', freq: ev.power === 'pull' ? 2200 : 350, freqEnd: ev.power === 'pull' ? 350 : 2200, gain: 0.24 });
        this._tone({ freq: 100, freqEnd: 45, type: 'sine', decay: 0.2, gain: 0.22 });break;
      case 'enemySpawn': if (this._throttle('enemySpawn', 0.2)) this._tone({ freq: 180, freqEnd: 100, type: 'triangle', decay: 0.16, gain: 0.14 }); break;
      case 'waveClear': this._roundEnd(); break;
      case 'roundStart':
        this._stopPiano();
        if (ev.quickdraw) this._westernDrawRound = ev.round;
        if(ev.quickdraw){this._tone({freq:220,freqEnd:110,type:'triangle',decay:0.4,gain:0.25});this._noise({duration:0.07,type:'highpass',freq:3000,gain:0.2});}
        else this._go();break;
      case 'hatFlick': this._noise({duration:0.09,type:'bandpass',freq:700,freqEnd:1800,gain:0.24});break;
      case 'hatNearMiss':
        this._noise({ duration: 0.12, type: 'bandpass', freq: 2400, freqEnd: 700, gain: 0.12 });break;
      case 'weaponSwap': this._tone({freq:350,freqEnd:550,type:'triangle',decay:0.06,gain:0.08});break;
      case 'bulletDeflect': this._steelClash();break;
      case 'reload': this._mechanism(false);break;
      case 'reloadDone': this._mechanism(true);break;
      case 'dryFire': if(this._throttle('dryFire',0.15))this._noise({duration:0.025,type:'highpass',freq:2500,gain:0.12});break;
      case 'roundEnd': this._roundEnd(); break;
      case 'matchEnd': this._matchEnd(); break;
    }
  }

  // Continuous / stateful sounds, driven each rendered frame.
  update(state) {
    if (state) this._modeId = state.modeId;
    if (!state) { this._westernDrawRound = null;this._lastCountSec = null;this._westernBootStep = null;this._lastMatchSec = null; }
    if (!this.ctx || this.muted || !state) { this._stopWhine(); this._stopPiano(); return; }
    this._updateWesternMusic(state);
    this._updateWhine(state);
    this._updateCountdown(state);
    this._updateMatchClock(state);
  }

  // --- Combat ----------------------------------------------------------------

  _shot(ev) {
    switch (ev.weaponId) {
      case 'survivalBlaster':
      case 'blaster':
        this._tone({freq:1100,freqEnd:180,type:'sawtooth',decay:0.12,gain:0.14});break;
      case 'revolver':
        this._noise({duration:0.12,type:'highpass',freq:2000,gain:0.3});
        this._tone({freq:180,freqEnd:55,type:'triangle',decay:0.18,gain:0.3});break;
      case 'pistol':
        this._tone({ freq: 240, freqEnd: 90, type: 'square', decay: 0.09, gain: 0.28 });
        this._noise({ duration: 0.05, type: 'highpass', freq: 1800, gain: 0.18 });
        break;
      case 'uzi':
        if (!this._throttle('uzi', 0.045)) return;
        this._tone({ freq: 330, freqEnd: 160, type: 'square', decay: 0.05, gain: 0.16 });
        break;
      case 'shotgun':
        this._noise({ duration: 0.18, type: 'lowpass', freq: 2200, freqEnd: 400, gain: 0.4 });
        this._tone({ freq: 110, freqEnd: 50, type: 'sine', decay: 0.16, gain: 0.35 });
        break;
      case 'bazooka':
        this._noise({ duration: 0.28, type: 'bandpass', freq: 500, freqEnd: 1600, q: 1.2, gain: 0.3 });
        this._tone({ freq: 160, freqEnd: 70, type: 'sawtooth', decay: 0.25, gain: 0.22 });
        break;
      case 'grenade':
        this._tone({ freq: 520, freqEnd: 300, type: 'triangle', decay: 0.12, gain: 0.2 });
        break;
      case 'sniper':
        this._stopWhine();
        // Sharp crack; a full charge cracks harder and lower.
        this._noise({ duration: ev.charged ? 0.22 : 0.12, type: 'highpass', freq: 2600, gain: ev.charged ? 0.5 : 0.32 });
        this._tone({ freq: ev.charged ? 900 : 700, freqEnd: 120, type: 'square', decay: ev.charged ? 0.22 : 0.12, gain: ev.charged ? 0.4 : 0.28 });
        if (ev.charged) this._tone({ freq: 70, freqEnd: 40, type: 'sine', decay: 0.3, gain: 0.35 });
        break;
      default:
        this._tone({ freq: 220, freqEnd: 110, type: 'square', decay: 0.08, gain: 0.22 });
    }
  }

  _punch() {
    this._noise({ duration: 0.06, type: 'lowpass', freq: 900, gain: 0.22 });
    this._tone({ freq: 180, freqEnd: 90, type: 'triangle', decay: 0.07, gain: 0.18 });
  }

  _hit() {
    if (!this._throttle('hit', 0.03)) return;
    this._tone({ freq: 620, freqEnd: 300, type: 'square', decay: 0.045, gain: 0.2 });
    this._noise({ duration: 0.03, type: 'highpass', freq: 2000, gain: 0.14 });
  }

  _explosion(ev) {
    const power = Math.min(1.4, (ev.radius ?? 75) / 75);
    this._noise({ duration: 0.42, type: 'lowpass', freq: 1600, freqEnd: 200, gain: 0.5 * power });
    this._tone({ freq: 90, freqEnd: 38, type: 'sine', decay: 0.4, gain: 0.45 * power });
    this._tone({ freq: 150, freqEnd: 60, type: 'sawtooth', decay: 0.25, gain: 0.2 * power });
  }

  _death() {
    // Downward "wah" splat.
    this._tone({ freq: 400, freqEnd: 70, type: 'sawtooth', decay: 0.4, gain: 0.3 });
    this._noise({ duration: 0.22, type: 'lowpass', freq: 1200, freqEnd: 300, gain: 0.3 });
  }

  // --- Movement --------------------------------------------------------------

  _jump(ev) {
    const pitch = 0.94 + Math.random() * 0.12;
    const sciFi = getMode(this._modeId).saberThrow;
    this._noise({duration:ev.air?0.23:0.15,attack:0.025,type:'bandpass',freq:(ev.air?850:550)*pitch,
      freqEnd:ev.air?2600:1500,q:0.65,gain:ev.air?0.32:0.28});
    if (!ev.air) this._boot(0.85);
    if (sciFi || ev.air) this._tone({freq:ev.air?150:110,freqEnd:ev.air?310:180,
      type:'sine',attack:0.025,decay:0.16,gain:0.14});
  }

  _dash() {
    const pitch = 0.94 + Math.random() * 0.12;
    this._noise({ duration:0.22,attack:0.025,type:'bandpass',freq:400*pitch,freqEnd:2600*pitch,q:0.7,gain:0.32 });
    this._tone({freq:140*pitch,freqEnd:45,type:'sine',attack:0.015,decay:0.2,gain:0.16});
    if(this._modeId==='quickdraw')this._noise({duration:0.14,type:'highpass',freq:1600,gain:0.12});
  }

  _boot(strength = 1) {
    const western = this._modeId === 'quickdraw';
    const pitch = 0.93 + Math.random() * 0.14;
    this._noise({duration:0.09,type:'lowpass',freq:(western?900:1400)*pitch,gain:0.26*strength});
    this._tone({freq:95*pitch,freqEnd:45,type:'sine',decay:0.09,gain:0.2*strength});
    if(western)this._tone({freq:1850*pitch,freqEnd:1400,type:'sine',decay:0.08,gain:0.055*strength});
  }

  _land(ev) {
    this._boot(0.7 + Math.max(0, Math.min(1, ev.impact ?? 0.4)) * 0.9);
    if((ev.impact??0)>0.65)this._noise({duration:0.18,type:'lowpass',freq:500,freqEnd:180,gain:0.22});
  }

  _bounce() {
    this._noise({duration:0.2,type:'bandpass',freq:350,freqEnd:2300,q:0.7,gain:0.32});
    this._tone({freq:90,freqEnd:380,type:'sine',attack:0.02,decay:0.22,gain:0.24});
  }

  // --- Pickups & flow -------------------------------------------------------

  _pickup(ev = {}) {
    this._mechanism(false);
    if (ev.weaponId === 'blaster' || getMode(this._modeId).saberThrow) {
      this._tone({freq:160,freqEnd:700,type:'sine',attack:0.02,decay:0.22,gain:0.16,t:0.07});
    } else this._tone({freq:420,freqEnd:630,type:'sine',attack:0.01,decay:0.14,gain:0.18,t:0.07});
  }

  _mechanism(ready) {
    this._noise({duration:0.045,type:'highpass',freq:1800,gain:0.24});
    this._noise({duration:0.07,type:'bandpass',freq:900,freqEnd:450,q:1.4,gain:0.22,t:0.075});
    this._tone({freq:ready?190:135,freqEnd:65,type:'sine',decay:0.07,gain:0.14,t:0.075});
    if(ready && getMode(this._modeId).saberThrow)this._tone({freq:260,freqEnd:520,type:'sine',decay:0.12,gain:0.1,t:0.1});
  }

  _respawn() {
    // Rising shimmer: back in the fight.
    this._tone({ freq: 392, freqEnd: 784, type: 'triangle', decay: 0.16, gain: 0.2 });
  }

  _bombPass() {
    // Ominous low blip — the bomb changed hands (or just armed).
    this._tone({ freq: 220, freqEnd: 140, type: 'sawtooth', decay: 0.12, gain: 0.24 });
    this._tone({ freq: 660, type: 'square', decay: 0.05, gain: 0.14 });
  }

  _saberSwing() {
    // Electric Doppler sweep: bass buzz, rising edge, then a falling tail.
    // Each swing gets its own cue, including simultaneous multiplayer swings.
    const pitch = 0.94 + Math.random() * 0.12;
    this._noise({ duration: 0.2, type: 'bandpass', freq: 400, freqEnd: 2200, q: 2, gain: 0.32 });
    this._tone({ freq: 85 * pitch, freqEnd: 240 * pitch, type: 'sawtooth', attack: 0.025, decay: 0.13, gain: 0.17 });
    this._tone({ freq: 360 * pitch, freqEnd: 95 * pitch, type: 'triangle', decay: 0.2, gain: 0.15, t: 0.055 });
  }

  _steelSwing() {
    if (!this._throttle('steelSwing', 0.035)) return;
    this._noise({ duration: 0.12, type: 'bandpass', freq: 1000, freqEnd: 3200, q: 0.8, gain: 0.3 });
  }

  _steelClash() {
    if (!this._throttle('steelClash', 0.05)) return;
    this._tone({ freq: 1200, freqEnd: 1100, type: 'triangle', decay: 0.2, gain: 0.2 });
    this._tone({ freq: 1730, type: 'sine', decay: 0.15, gain: 0.14 });
    this._noise({ duration: 0.035, type: 'highpass', freq: 3600, gain: 0.2 });
  }

  _saberClash() {
    if (!this._throttle('clash', 0.06)) return;
    // Electric crack: bright zap, sizzle, and a low body thump.
    this._tone({ freq: 1400, freqEnd: 200, type: 'sawtooth', decay: 0.22, gain: 0.32 });
    this._noise({ duration: 0.18, type: 'highpass', freq: 2800, gain: 0.3 });
    this._tone({ freq: 95, freqEnd: 50, type: 'sine', decay: 0.25, gain: 0.3 });
  }

  _saberBlock() {
    if (!this._throttle('block', 0.045)) return;
    this._tone({ freq: 680, freqEnd: 360, type: 'triangle', decay: 0.07, gain: 0.22 });
    this._noise({ duration: 0.045, type: 'bandpass', freq: 1800, q: 3, gain: 0.15 });
  }

  _saberParry() {
    if (!this._throttle('parry', 0.07)) return;
    this._tone({ freq: 1047, type: 'sine', decay: 0.14, gain: 0.3 });
    this._tone({ freq: 1568, type: 'triangle', decay: 0.19, gain: 0.22, t: 0.045 });
    this._noise({ duration: 0.055, type: 'highpass', freq: 4000, gain: 0.12 });
    this._tone({freq:1047,type:'sine',decay:0.18,gain:0.075,t:0.13});
    this._tone({freq:1568,type:'sine',decay:0.15,gain:0.035,t:0.23});
  }

  _guardBreak() {
    if (!this._throttle('guardBreak', 0.08)) return;
    this._tone({ freq: 200, freqEnd: 48, type: 'sawtooth', decay: 0.28, gain: 0.28 });
    this._noise({ duration: 0.16, type: 'lowpass', freq: 1000, freqEnd: 200, gain: 0.23 });
    this._tone({ freq: 85, type: 'square', decay: 0.09, gain: 0.14, t: 0.16 });
  }

  _saberHit() {
    if (!this._throttle('saberHit', 0.035)) return;
    this._noise({ duration: 0.1, type: 'bandpass', freq: 2400, freqEnd: 500, gain: 0.25 });
    this._tone({ freq: 180, freqEnd: 55, type: 'triangle', decay: 0.15, gain: 0.3 });
  }

  _saberThrow() {
    // A launch sweep followed by three rotor pulses makes throws distinct
    // from melee. Finite voices avoid a stuck loop after a round or disconnect.
    this._noise({ duration: 0.24, type: 'bandpass', freq: 350, freqEnd: 2400, q: 2, gain: 0.3 });
    this._tone({ freq: 90, freqEnd: 380, type: 'sawtooth', decay: 0.24, gain: 0.18 });
    for (let i = 0; i < 3; i++) {
      const t = 0.12 + i * 0.12;
      this._noise({ duration: 0.11, type: 'bandpass', freq: 1600 - i * 200, freqEnd: 420, q: 3, gain: 0.18 - i * 0.025, t });
      this._tone({ freq: 230 - i * 25, freqEnd: 100, type: 'triangle', decay: 0.1, gain: 0.12, t });
    }
  }

  _saberCatch() {
    if (!this._throttle('saberCatch', 0.05)) return;
    this._tone({ freq: 880, freqEnd: 440, type: 'sine', decay: 0.08, gain: 0.2 });
    this._tone({ freq: 220, type: 'triangle', decay: 0.06, gain: 0.12 });
  }

  _go() {
    this._lastCountSec = null;
    const sciFi = getMode(this._modeId).saberThrow;
    this._tone({freq:125,freqEnd:45,type:'sine',attack:0.01,decay:0.4,gain:0.38});
    this._noise({duration:0.24,attack:0.015,type:'bandpass',freq:sciFi?650:1800,freqEnd:sciFi?3200:350,q:0.8,gain:0.3});
    if(sciFi)this._tone({freq:210,freqEnd:650,type:'sine',attack:0.02,decay:0.25,gain:0.2});
    else this._tone({freq:760,freqEnd:520,type:'sine',decay:0.2,gain:0.18});
  }

  _roundEnd() {
    [262, 330, 392].forEach((f, i) => this._tone({ freq: f, type: 'sine', attack:0.015, decay: 0.3, gain: 0.22, t: i * 0.1 }));
  }

  _matchEnd() {
    [262, 330, 392, 523].forEach((f, i) => this._tone({ freq: f, type: 'sine', attack:0.015, decay: 0.4, gain: 0.24, t: i * 0.12 }));
  }

  // --- Continuous ------------------------------------------------------------

  _updateWesternMusic(state) {
    if (state.modeId !== 'quickdraw' || state.phase !== 'countdown') {
      this._stopPiano();this._westernBootStep = null;return;
    }
    // Online events can arrive before the interpolated view reaches DRAW.
    if (this._westernDrawRound === state.roundNumber) { this._stopPiano();return; }
    const key = `${state.roundNumber}:${state.quickdraw?.total}`;
    if (this._piano?.key !== key) {
      this._stopPiano();
      const bus = this.ctx.createGain();bus.gain.value = 0.45;bus.connect(this.master);
      this._piano = { key, bus, voices: new Set(), step: 0, next: this.ctx.currentTime };
    }
    const piano = this._piano, now = this.ctx.currentTime;
    if (now >= piano.next) {
      // Original honky-tonk phrase, alternating stride bass and jaunty chords.
      const phrase = [[130.81,261.63,329.63],[392,523.25],[164.81,329.63,392],[440,523.25],
        [174.61,349.23,440],[523.25,587.33],[196,392,493.88],[493.88,587.33]];
      for (const freq of phrase[piano.step++ % phrase.length]) this._pianoNote(piano, freq);
      piano.next = now + 0.185; // Never queue notes across the unpredictable DRAW boundary.
    }
    const elapsed = (state.quickdraw?.total ?? state.countdownTimer) - state.countdownTimer;
    if (elapsed < 60) {
      const boot = Math.floor(elapsed / 16);
      if (boot !== this._westernBootStep) {
        this._westernBootStep = boot;
        this._noise({ duration: 0.09, type: 'lowpass', freq: 650, gain: 0.13 });
        this._tone({ freq: 95, freqEnd: 50, type: 'sine', decay: 0.06, gain: 0.1 });
      }
    }
  }

  _pianoNote(piano, freq) {
    const now = this.ctx.currentTime;
    for (const [ratio, level] of [[1, 0.11], [2.003, 0.035]]) {
      const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
      osc.type = 'triangle';osc.frequency.value = freq * ratio;
      gain.gain.setValueAtTime(level, now);gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      osc.connect(gain).connect(piano.bus);piano.voices.add(osc);
      osc.onended = () => { piano.voices.delete(osc);osc.disconnect();gain.disconnect(); };
      osc.start();osc.stop(now + 0.32);
    }
  }

  _stopPiano() {
    if (!this._piano) return;
    const piano = this._piano;
    piano.bus.gain.cancelScheduledValues(this.ctx.currentTime);
    piano.bus.gain.setValueAtTime(0, this.ctx.currentTime);
    for (const osc of piano.voices) osc.stop();
    piano.bus.disconnect();this._piano = null;
  }

  _updateWhine(state) {
    let maxCharge = 0;
    for (const f of Object.values(state.fighters ?? {})) {
      if (f.weaponId === 'sniper') maxCharge = Math.max(maxCharge, f.chargeFrames ?? 0);
    }
    if (maxCharge > 0) {
      const ratio = Math.min(1, maxCharge / SNIPER_CHARGE);
      const freq = 300 + ratio * 700;
      const now = this.ctx.currentTime;
      if (!this._whine) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        g.gain.value = 0.0001;
        osc.connect(g).connect(this.master);
        osc.start();
        g.gain.exponentialRampToValueAtTime(0.1, now + 0.05);
        this._whine = { osc, g };
      }
      this._whine.osc.frequency.setTargetAtTime(freq, now, 0.02);
    } else {
      this._stopWhine();
    }
  }

  _stopWhine() {
    if (!this._whine) return;
    const now = this.ctx.currentTime;
    const { osc, g } = this._whine;
    g.gain.setTargetAtTime(0.0001, now, 0.03);
    osc.stop(now + 0.12);
    this._whine = null;
  }

  _updateCountdown(state) {
    if(state.modeId==='quickdraw') {
      if(state.phase==='countdown' && this._lastCountSec!==-state.roundNumber){
        this._lastCountSec=-state.roundNumber;
        this._noise({duration:1,type:'bandpass',freq:400,freqEnd:900,q:0.5,gain:0.09});
        this._noise({duration:0.06,type:'highpass',freq:1800,gain:0.18,t:0.25});
        this._tone({freq:350,freqEnd:170,type:'triangle',decay:0.07,gain:0.12,t:0.35});
        this._noise({duration:0.045,type:'highpass',freq:2300,gain:0.12,t:0.64});
        this._tone({freq:480,freqEnd:210,type:'triangle',decay:0.055,gain:0.09,t:0.72});
      }
      if(state.phase!=='countdown')this._lastCountSec=null;
      return;
    }
    if (state.phase === 'countdown') {
      const sec = Math.ceil((state.countdownTimer ?? 0) / TICK_RATE);
      if (sec !== this._lastCountSec && sec > 0) {
        this._lastCountSec = sec;
        const build = Math.max(0, Math.min(2, 3 - sec));
        const sciFi = getMode(state.modeId).saberThrow;
        this._tone({freq:85+build*18,freqEnd:50+build*10,type:'sine',attack:0.012,decay:0.35,gain:0.26+build*0.035});
        this._noise({duration:0.12,type:'lowpass',freq:sciFi?800:1300,gain:0.18});
        if(sciFi)this._tone({freq:340+build*70,type:'sine',attack:0.02,decay:0.28,gain:0.13});
      }
    } else {
      this._lastCountSec = null;
    }
  }

  _updateMatchClock(state) {
    if (!getMode(state.modeId).saberDeathmatch || state.phase !== 'playing') {
      this._lastMatchSec = null;return;
    }
    const sec = Math.ceil((state.matchTimer ?? 0) / TICK_RATE);
    if(sec === this._lastMatchSec)return;
    const previous = this._lastMatchSec;this._lastMatchSec = sec;
    if(sec>0 && sec<=30 && ((previous == null || previous>30) || sec===20 || sec<=10)) {
      this._tone({freq:sec<=10?160:110,freqEnd:65,type:'sine',attack:0.01,decay:0.22,gain:0.24});
      this._tone({freq:sec<=10?650:440,type:'sine',decay:0.12,gain:0.12});
    }
  }

  // --- Synthesis primitives --------------------------------------------------

  _tone({ freq, freqEnd, type = 'square', attack = 0.005, decay = 0.1, gain = 0.3, t = 0 }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + t;
    const end = t0 + attack + decay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), end);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(end + 0.02);
  }

  _noise({ duration = 0.15, attack = 0.005, type = 'lowpass', freq = 1000, freqEnd, q = 1, gain = 0.3, t = 0 }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + t;
    const end = t0 + duration;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), end);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0, Math.random() * Math.max(0, this.noiseBuffer.duration - duration - 0.02));
    src.stop(end + 0.02);
  }

  _makeNoise() {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _throttle(key, gapSec) {
    const now = this.ctx.currentTime;
    const last = this._lastPlay.get(key) ?? -1;
    if (now - last < gapSec) return false;
    this._lastPlay.set(key, now);
    return true;
  }
}
