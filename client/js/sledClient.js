import { SledMatch, SLED, inkUsed, limitTrackInk } from '/shared/sled.js';
import { smoothStroke, snapEndpoint, eraseTrack } from '/shared/sledDrawing.js';

const seconds = frames => (frames / 60).toFixed(2);
const node = (tag, cls, text) => {
  const n = document.createElement(tag); n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export class SledClient {
  constructor({ net = null, audio = null, onExit, onEnd }) {
    this.audio = audio;
    this.net = net; this.id = net?.yourId ?? 'practice'; this.onExit = onExit; this.onEnd = onEnd;
    this.track = []; this.undo = []; this.redo = []; this.keys = new Set();
    this.trail = []; this.previousTrail = []; this.particles = []; this.lastBank = 0;
    this.tool = 'draw'; this.camera = { x: 1800, y: 900, zoom: 0.3 };
    this.local = net ? null : new SledMatch([{ id: this.id, name: 'You', color: '#60d6ff' }]);
    this.abort = new AbortController();
  }
  listen(target, event, fn, options = {}) {
    target.addEventListener(event, fn, { ...options, signal: this.abort.signal });
  }
  start() {
    this.root = node('section', 'sled-app');
    const head = node('header', 'sled-header');
    const brand = node('div', 'sled-brand'); brand.append(node('strong', '', 'SKETCH SLED'), node('small', '', this.net ? 'THE TRACK TOUR' : 'SOLO PRACTICE'));
    this.phaseLabel = node('div', 'sled-phase'); this.clock = node('strong', 'sled-clock');
    const exit = this.button('Leave', () => this.onExit());
    head.append(brand, this.phaseLabel, this.clock, exit);
    this.toolbar = node('nav', 'sled-tools'); this.toolbar.setAttribute('aria-label', 'Track editor');
    this.toolButtons = {};
    for (const [tool, label] of [['draw', '✎ Draw'], ['line', '╱ Line'], ['erase', 'Eraser'], ['pan', 'Pan']]) {
      const b = this.button(label, () => { this.tool = tool; this.updateTools(); });
      this.toolButtons[tool] = b; this.toolbar.append(b);
    }
    this.ink = node('label', 'sled-ink');
    this.inkLabel = node('span', ''); this.inkMeter = node('meter', '');
    this.inkMeter.min = 0; this.inkMeter.max = SLED.ink;
    this.ink.append(this.inkLabel, this.inkMeter);
    const snap = node('label', 'sled-snap'); this.snap = node('input', ''); this.snap.type = 'checkbox';
    this.snap.checked = true; snap.append(this.snap, document.createTextNode('Snap endpoints'));
    this.toolbar.append(this.button('Undo', () => this.history(false)), this.button('Redo', () => this.history(true)),
      this.button('Clear', () => this.changeTrack([])), snap, this.ink);
    const playbar = node('div', 'sled-playbar');
    this.testButton = this.button('2. Test ride', () => this.test());
    this.editButton = this.button('1. Draw', () => this.send({ action: 'edit' }));
    this.submitButton = this.button('3. Submit track', () => this.send({ action: 'submit', name: this.nameInput.value }));
    this.submitButton.classList.add('sled-primary');
    this.nameInput = node('input', 'sled-name'); this.nameInput.maxLength = 40;
    this.nameInput.placeholder = 'Name your track'; this.nameInput.setAttribute('aria-label', 'Track name');
    this.restartButton = this.button('↻ Retry · R', () => this.retry());
    this.fitButton = this.button('Fit track · F', () => this.fit());
    playbar.append(this.editButton, this.testButton, this.submitButton, this.nameInput, this.restartButton, this.fitButton);
    if (this.local) {
      this.tourButton = this.button('Start tour now', () => { if (this.state.phase === 'build') this.local.remaining = 1; });
      playbar.append(this.tourButton);
    }
    this.status = node('span', 'sled-status'); playbar.append(this.status);
    this.viewport = node('div', 'sled-viewport'); this.canvas = node('canvas', 'sled-canvas');
    this.canvas.tabIndex = 0; this.canvas.setAttribute('aria-label', 'Draw a sled track. Mouse draws, wheel zooms, middle drag pans. A and D lean during rides.');
    this.ctx = this.canvas.getContext('2d');
    this.score = node('div', 'sled-live-score'); this.board = node('div', 'sled-board');
    this.cursorInk = node('div', 'sled-cursor-ink'); this.cursorInk.hidden = true;
    this.intro = node('div', 'sled-intro');
    this.introEyebrow = node('small', ''); this.introTitle = node('h2', ''); this.introCreator = node('p', ''); this.introCount = node('strong', '');
    this.intro.append(this.introEyebrow, this.introTitle, this.introCreator, this.introCount); this.intro.hidden = true;
    this.submissionCard = node('div', 'sled-submission');
    this.thumbnail = node('canvas', ''); this.thumbnail.width = 220; this.thumbnail.height = 110;
    this.submissionCaption = node('p', ''); this.submissionCard.append(this.thumbnail, this.submissionCaption);
    this.viewport.append(this.canvas, this.score, this.board, this.cursorInk, this.intro, this.submissionCard);
    this.help = node('footer', 'sled-help');
    this.root.append(head, this.toolbar, playbar, this.viewport, this.help); document.body.append(this.root);
    this.updateTools();
    this.listen(this.canvas, 'pointerdown', e => this.pointerDown(e));
    this.listen(this.canvas, 'pointermove', e => this.pointerMove(e));
    this.listen(this.canvas, 'pointerup', e => this.pointerUp(e));
    this.listen(this.canvas, 'pointercancel', () => { this.stroke = null; this.drag = null; this.endErase(); });
    this.listen(this.canvas, 'pointerleave', () => { this.cursorInk.hidden = true; });
    this.listen(this.canvas, 'contextmenu', e => e.preventDefault());
    this.listen(this.canvas, 'wheel', e => {
      e.preventDefault(); if (this.following()) return;
      const before = this.world(e), rect = this.canvas.getBoundingClientRect();
      this.camera.zoom = Math.max(0.12, Math.min(2.5, this.camera.zoom * Math.exp(-e.deltaY * 0.001)));
      this.camera.x = before[0] - (e.clientX - rect.left - rect.width / 2) / this.camera.zoom;
      this.camera.y = before[1] - (e.clientY - rect.top - rect.height / 2) / this.camera.zoom;
    }, { passive: false });
    this.listen(window, 'keydown', e => this.key(e, true));
    this.listen(window, 'keyup', e => this.key(e, false));
    this.listen(window, 'blur', () => this.release());
    this.listen(this.nameInput, 'focus', () => this.release());
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.release(); });
    if (this.net) this.net.onSledState = s => this.accept(s);
    else this.accept(this.local.view(this.id));
    const size = this.canvas.getBoundingClientRect();
    this.camera = { x: 800, y: 500, zoom: Math.min(size.width / 1700, size.height / 1000) };
    this.lastTime = performance.now(); this.acc = 0; this.lastSend = 0;
    const frame = now => {
      const elapsed = Math.min(250, now - this.lastTime); this.lastTime = now;
      const lean = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0)
        - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      if (this.local) {
        this.acc += elapsed;
        while (this.acc >= 1000 / 60) {
          this.acc -= 1000 / 60; this.local.action(this.id, { action: 'input', lean }); this.local.step();
        }
        this.accept(this.local.view(this.id));
        if (this.local.phase === 'ended') { this.onEnd(this.local.standings()); return; }
      } else if (now - this.lastSend > 33) {
        this.lastSend = now; this.send({ action: 'input', lean });
      }
      this.draw(); this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }
  button(label, fn) { const b = node('button', 'sled-button', label); b.type = 'button'; b.onclick = fn; return b; }
  send(msg) {
    if (this.local) {
      const error = this.local.action(this.id, msg);
      if (error) this.status.textContent = error;
      else this.accept(this.local.view(this.id, msg.action === 'track'));
    }
    else this.net.send({ type: 'SLED_ACTION', ...msg });
  }
  accept(state) {
    const previous = this.state;
    this.previousState = previous; this.receivedAt = performance.now();
    this.state = state;
    if (state.track) this.track = state.track;
    if (previous && previous.phase !== state.phase) {
      this.stroke = null; this.drag = null;
      if (state.phase === 'preview') this.fit();
    }
    if (previous?.testing && !state.testing && state.phase === 'build') {
      this.previousTrail = this.trail; this.trail = [];
      if (this.editorCamera) this.camera = { ...this.editorCamera };
    }
    const build = state.phase === 'build';
    this.board.hidden = build;
    this.toolbar.hidden = !build || state.testing || state.submitted;
    this.testButton.hidden = !build || state.testing;
    this.testButton.disabled = state.submitted || !this.track.length;
    this.editButton.hidden = !build;
    this.editButton.disabled = !state.testing && !state.submitted;
    this.editButton.textContent = state.submitted ? 'Edit submission' : '1. Draw / edit';
    this.submitButton.hidden = !build;
    this.submitButton.disabled = !state.qualified || state.submitted;
    this.submitButton.textContent = state.submitted ? '✓ Submitted' : '3. Submit track';
    this.nameInput.hidden = !build; this.nameInput.disabled = state.submitted;
    this.submissionCard.hidden = !build || Boolean(state.testing);
    this.submissionCaption.textContent = state.submitted ? '✓ This exact layout is submitted. Edit submission to make changes.'
      : state.qualified ? 'Landing verified. Name your track and choose Submit.' : 'Your track preview · Test and land a jump before submitting.';
    this.drawThumbnail();
    this.restartButton.hidden = !state.testing && state.phase !== 'ride';
    const player = state.players.find(p => p.id === this.id);
    if (state.phase === 'ride') {
      this.restartButton.hidden = player?.finished;
      this.restartButton.textContent = player?.attempt === 1 ? 'Use second attempt · R' : 'End final attempt · R';
    } else this.restartButton.textContent = 'Retry · R';
    this.fitButton.hidden = Boolean(state.testing) || state.phase === 'ride';
    if (this.tourButton) { this.tourButton.hidden = !build; this.tourButton.disabled = !state.submitted; }
    this.phaseLabel.textContent = build ? `${state.submitted ? 'SUBMITTED' : state.testing ? 'TEST YOUR LANDING' : 'DRAW YOUR TRACK'} · ${state.submittedCount}/${state.players.length} ready`
      : `${state.index + 1}/${state.total} · ${state.trackName} · ${state.phase === 'preview' ? 'GET READY' : state.phase === 'results' ? 'MAP RESULTS' : 'RIDE'}`;
    const time = Math.max(0, Math.ceil(state.remaining / 60));
    this.clock.textContent = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    this.clock.classList.toggle('urgent', time <= 10);
    this.status.textContent = build ? state.submitted ? 'Track locked for the tour. You can reopen it until time runs out.'
      : state.qualified ? '✓ Landing verified! Submit this layout to enter the tour.'
      : 'Draw → Test a successful landing → Submit. Unsubmitted tracks do not enter the tour.'
      : state.phase === 'results' ? `MAP AVERAGE ${(state.mapScore / 100).toFixed(2)}s · includes the creator`
      : 'Everyone’s best landed jump contributes to this creator’s map average.';
    this.help.textContent = build && !state.testing
      ? 'Draw with your mouse · Wheel to zoom · Middle-drag or Pan to move · Ctrl+Z / Ctrl+Y · Space to test · F to fit · Fixed start flag'
      : build ? 'A / D or ← / → to lean · R to retry · Unlimited practice tests · Land steadily for 0.5s to bank airtime'
      : 'Two attempts per map · A/D or arrows to lean · R ends the current attempt · Second run starts automatically · Best landed jump counts';
    this.intro.hidden = state.phase !== 'preview';
    if (state.phase === 'preview') {
      this.introEyebrow.textContent = `TRACK ${state.index + 1} OF ${state.total}`;
      this.introTitle.textContent = state.trackName;
      this.introCreator.textContent = `Drawn by ${state.ownerName} · Everyone rides, including the creator`;
      this.introCount.textContent = state.remaining > 180 ? 'Take a look around…' : `Launching in ${Math.ceil(state.remaining / 60)}`;
    }
    const rider = state.riders[this.id];
    if (rider && (state.testing || state.phase === 'ride')) {
      const runKey = `${state.phase}:${state.index}:${state.testing}:${state.players.find(p => p.id === this.id)?.attempt}`;
      if (this.runKey !== runKey || rider.age < (this.lastAge ?? 0)) {
        if (state.testing && this.trail.length) this.previousTrail = this.trail;
        this.trail = []; this.lastBank = 0;
      }
      this.runKey = runKey; this.lastAge = rider.age;
      if (state.testing && this.trail.at(-1)?.age !== rider.age) {
        this.trail.push({ x: rider.x, y: rider.y, age: rider.age });
        if (this.trail.length > 900) this.trail.shift();
      }
      if (rider.bankCount > this.lastBank) {
        this.audio?.addEvent({ type: 'sledBank' });
        this.score.classList.remove('sled-landed'); void this.score.offsetWidth; this.score.classList.add('sled-landed');
        for (let i = 0; i < 32; i++) this.particles.push({ x: rider.x, y: rider.y + 8,
          vx: (Math.random() - 0.5) * 7, vy: -Math.random() * 6, life: 1 });
      }
      this.lastBank = rider.bankCount;
    }
  }
  updateTools() {
    for (const [tool, b] of Object.entries(this.toolButtons)) b.setAttribute('aria-pressed', String(tool === this.tool));
    this.canvas.style.cursor = this.tool === 'pan' ? 'grab' : 'crosshair';
  }
  release() { this.keys.clear(); this.send({ action: 'input', lean: 0 }); }
  key(e, down) {
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (!['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'KeyR', 'Space', 'KeyF', 'KeyZ', 'KeyY'].includes(e.code)) return;
    e.preventDefault(); if (down) this.keys.add(e.code); else this.keys.delete(e.code);
    if (!down || e.repeat) return;
    if (e.code === 'KeyR') this.retry();
    if (e.code === 'Space' && this.state?.phase === 'build') this.state.testing ? this.send({ action: 'edit' }) : this.test();
    if (e.code === 'KeyF') this.fit();
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') this.history(e.shiftKey);
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') this.history(true);
  }
  editing() { return this.state?.phase === 'build' && !this.state.testing && !this.state.submitted; }
  following() { return this.state?.testing || this.state?.phase === 'ride'; }
  test() {
    if (this.state?.phase !== 'build' || this.state.submitted || !this.track.length) return;
    if (!this.state.testing) this.editorCamera = { ...this.camera };
    this.send({ action: 'test' });
  }
  retry() {
    if (this.state?.testing) this.test();
    else if (this.state?.phase === 'ride') this.send({ action: 'restart' });
  }
  changeTrack(track, remember = true) {
    if (!this.editing()) return;
    if (remember) { this.undo.push(this.track); this.redo = []; }
    this.track = limitTrackInk(track); this.send({ action: 'track', track: this.track });
  }
  history(forward) {
    if (!this.editing()) return;
    const source = forward ? this.redo : this.undo, target = forward ? this.undo : this.redo;
    if (!source.length) return;
    target.push(this.track); this.changeTrack(source.pop(), false);
  }
  fit() {
    const rect = this.canvas.getBoundingClientRect();
    this.camera = { x: SLED.width / 2, y: SLED.height / 2, zoom: Math.min((rect.width - 50) / SLED.width, (rect.height - 50) / SLED.height) };
  }
  world(e) {
    const rect = this.canvas.getBoundingClientRect(), c = this.camera;
    return [(e.clientX - rect.left - rect.width / 2) / c.zoom + c.x,
      (e.clientY - rect.top - rect.height / 2) / c.zoom + c.y];
  }
  bounded(p) { return [Math.max(0, Math.min(SLED.width, p[0])), Math.max(0, Math.min(SLED.height, p[1]))]; }
  pointerDown(e) {
    if (this.following()) return;
    this.canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || this.tool === 'pan') {
      this.drag = { x: e.clientX, y: e.clientY, cx: this.camera.x, cy: this.camera.y }; return;
    }
    if (!this.editing() || e.button !== 0) return;
    const p = this.bounded(this.world(e));
    if (this.tool === 'erase') { this.eraseOriginal = this.track; this.erase(p); this.lastErasePoint = p; return; }
    const start = this.snap.checked ? snapEndpoint(p, this.track, Math.min(25, 12 / this.camera.zoom)) : p;
    this.stroke = [start, start];
  }
  pointerMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    this.cursorPoint = this.bounded(this.world(e));
    this.cursorInk.style.left = `${Math.min(rect.width - 110, e.clientX - rect.left + 18)}px`;
    this.cursorInk.style.top = `${Math.max(0, Math.min(rect.height - 40, e.clientY - rect.top - 35))}px`;
    this.cursorInk.hidden = !this.editing() || this.tool === 'pan';
    if (this.drag) {
      this.camera.x = this.drag.cx - (e.clientX - this.drag.x) / this.camera.zoom;
      this.camera.y = this.drag.cy - (e.clientY - this.drag.y) / this.camera.zoom; return;
    }
    if (this.eraseOriginal && this.editing()) { this.erase(this.cursorPoint); this.lastErasePoint = this.cursorPoint; return; }
    if (!this.stroke) return;
    const p = this.snap.checked ? snapEndpoint(this.cursorPoint, this.track, Math.min(25, 12 / this.camera.zoom)) : this.cursorPoint;
    const remaining = Math.max(0, SLED.ink - inkUsed(this.track));
    if (this.tool === 'line') this.stroke = limitTrackInk([[this.stroke[0], p]], remaining)[0] ?? [this.stroke[0], this.stroke[0]];
    else if (Math.hypot(p[0] - this.stroke.at(-1)[0], p[1] - this.stroke.at(-1)[1]) > 4 / this.camera.zoom) {
      this.stroke = limitTrackInk([[...this.stroke, p]], remaining)[0] ?? this.stroke;
    }
  }
  pointerUp(e) {
    if (this.stroke && this.editing()) {
      this.pointerMove(e);
      let stroke = this.stroke.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1);
      if (this.tool === 'draw') stroke = smoothStroke(stroke);
      if (this.snap.checked && stroke.length > 1) stroke[stroke.length - 1] = snapEndpoint(stroke.at(-1), this.track, Math.min(25, 12 / this.camera.zoom));
      if (stroke.length >= 2) this.changeTrack([...this.track, stroke]);
    }
    this.stroke = null; this.drag = null; this.endErase();
  }
  erase(p) {
    const radius = 14 / this.camera.zoom, from = this.lastErasePoint ?? p;
    const steps = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / (radius / 2)));
    let track = this.track;
    for (let i = 1; i <= steps; i++) track = eraseTrack(track, [from[0] + (p[0] - from[0]) * i / steps, from[1] + (p[1] - from[1]) * i / steps], radius);
    if (inkUsed(this.track) - inkUsed(track) > 0.001) this.changeTrack(track, false);
  }
  endErase() {
    if (this.eraseOriginal && this.eraseOriginal !== this.track) { this.undo.push(this.eraseOriginal); this.redo = []; }
    this.eraseOriginal = null; this.lastErasePoint = null;
  }
  drawThumbnail() {
    if (this.thumbnailTrack === this.track) return;
    this.thumbnailTrack = this.track;
    const ctx = this.thumbnail.getContext('2d');
    ctx.fillStyle = '#edf6ee'; ctx.fillRect(0, 0, 220, 110);
    ctx.strokeStyle = '#254955'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    for (const stroke of this.track) {
      ctx.beginPath(); stroke.forEach((p, i) => i ? ctx.lineTo(p[0] / SLED.width * 210 + 5, p[1] / SLED.height * 100 + 5)
        : ctx.moveTo(p[0] / SLED.width * 210 + 5, p[1] / SLED.height * 100 + 5)); ctx.stroke();
    }
    ctx.fillStyle = '#de8046'; ctx.beginPath(); ctx.arc(165 / SLED.width * 210 + 5, 310 / SLED.height * 100 + 5, 3, 0, Math.PI * 2); ctx.fill();
  }
  draw() {
    const rect = this.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(rect.width * dpr) || this.canvas.height !== Math.round(rect.height * dpr)) {
      this.canvas.width = Math.round(rect.width * dpr); this.canvas.height = Math.round(rect.height * dpr);
    }
    const w = rect.width, h = rect.height, ctx = this.ctx, state = this.state;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = ctx.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#cde7ee'); sky.addColorStop(1, '#f5f4e9');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#abc9d1';
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w + 100; x += 100) ctx.lineTo(x, h * (0.65 + Math.sin(x * 0.019) * 0.13));
    ctx.lineTo(w, h); ctx.fill();
    if (!state) return;
    const inkLeft = Math.max(0, SLED.ink - inkUsed(this.track) - (this.stroke ? inkUsed([this.stroke]) : 0));
    this.inkLabel.textContent = `Ink ${Math.floor(inkLeft)} / ${SLED.ink}`;
    this.inkMeter.value = inkLeft;
    this.cursorInk.textContent = inkLeft < 1 ? 'Out of ink · erase to refill' : `${Math.floor(inkLeft)} ink left`;
    this.cursorInk.classList.toggle('empty', inkLeft < 1);
    if (!this.editing()) this.cursorInk.hidden = true;
    const self = state.riders[this.id];
    const selfPose = this.pose(this.id);
    if (this.following() && self) {
      this.camera.zoom = Math.min(1.25, Math.max(0.55, w / 1400));
      this.camera.x += (selfPose.x + 220 - this.camera.x) * 0.13;
      this.camera.y += (selfPose.y - 60 - this.camera.y) * 0.13;
    }
    const c = this.camera;
    if (state.phase === 'preview') {
      const points = this.track.flat(), xs = points.map(p => p[0]);
      const min = Math.min(165, ...xs), max = Math.max(500, ...xs);
      const progress = 1 - state.remaining / SLED.preview;
      const zoom = Math.min((w - 100) / Math.max(1200, max - min), (h - 80) / 1100);
      c.zoom += (zoom - c.zoom) * 0.07;
      c.x += (min + (max - min) * (0.3 + Math.min(1, progress * 1.6) * 0.4) - c.x) * 0.05;
      c.y += (700 - c.y) * 0.05;
    }
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(c.zoom, c.zoom); ctx.translate(-c.x, -c.y);
    ctx.fillStyle = '#eff7f4'; ctx.fillRect(0, 0, SLED.width, SLED.height);
    ctx.strokeStyle = '#bacfd1'; ctx.lineWidth = 1 / c.zoom; ctx.setLineDash([5 / c.zoom, 7 / c.zoom]);
    ctx.strokeRect(0, 0, SLED.width, SLED.height); ctx.setLineDash([]);
    ctx.fillStyle = '#c6d9d8';
    for (let x = 0; x <= SLED.width; x += 100) for (let y = 0; y <= SLED.height; y += 100) ctx.fillRect(x, y, 2 / c.zoom, 2 / c.zoom);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const drawStroke = (stroke, color) => {
      ctx.strokeStyle = color; ctx.lineWidth = Math.max(3, 2.5 / c.zoom);
      ctx.beginPath(); stroke.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.stroke();
    };
    if (this.editing() && this.previousTrail.length > 1) {
      ctx.setLineDash([8 / c.zoom, 8 / c.zoom]); ctx.strokeStyle = '#df9a68'; ctx.lineWidth = 1.5 / c.zoom;
      ctx.beginPath(); this.previousTrail.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const stroke of this.track) drawStroke(stroke, '#254955');
    if (this.stroke) { ctx.globalAlpha = inkLeft < 1 ? 0.45 : 1; drawStroke(this.stroke, inkLeft < 1 ? '#c45751' : '#e7823e'); ctx.globalAlpha = 1; }
    if (this.editing() && this.tool === 'erase' && this.cursorPoint) {
      ctx.strokeStyle = '#bd6473'; ctx.lineWidth = 1 / c.zoom; ctx.beginPath(); ctx.arc(...this.cursorPoint, 14 / c.zoom, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = '#e47c3c'; ctx.lineWidth = 3 / c.zoom;
    ctx.beginPath(); ctx.moveTo(165, 310); ctx.lineTo(165, 220); ctx.stroke();
    ctx.fillStyle = '#e47c3c'; ctx.beginPath(); ctx.moveTo(165, 220); ctx.lineTo(230, 240); ctx.lineTo(165, 260); ctx.fill();
    ctx.font = `${13 / c.zoom}px system-ui`; ctx.fillText('START', 165, 205);
    if (state.phase === 'build' && !state.testing) {
      this.drawRider({ x: 165, y: 309.9, angle: 0 }, '#de8046', true, 'DRAW UNDER THE SLED →');
      ctx.strokeStyle = '#de8046'; ctx.setLineDash([5 / c.zoom, 5 / c.zoom]); ctx.lineWidth = 1 / c.zoom;
      ctx.beginPath(); ctx.moveTo(145, 320); ctx.lineTo(260, 320); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = '#bd6473'; ctx.fillText('FALL LIMIT — landing required to score', 40, SLED.height - 25);
    for (const p of state.players.filter(p => p.id !== this.id)) if (state.riders[p.id]) this.drawRider(this.pose(p.id), p.color, false, p.name);
    if (self) this.drawRider(selfPose, state.players.find(p => p.id === this.id)?.color ?? '#24a8cf', true, 'YOU');
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.13; p.life -= 0.025;
      ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    if (self && this.following()) {
      this.score.classList.toggle('sled-airborne', self.air >= 12 && !self.dead);
      const player = state.players.find(p => p.id === this.id);
      const best = player?.trackBest ?? self.best;
      const prefix = state.phase === 'ride' ? `Attempt ${player.attempt}/${SLED.attempts} · ` : '';
      this.score.textContent = prefix + (player?.finished ? `DONE · Best ${seconds(best)}s · Waiting for other riders`
        : self.dead ? `${self.failure ?? 'Run finished.'} ${state.testing ? 'R to retry.' : `Next run in ${Math.ceil(player.nextAttemptIn / 60)}s.`}`
        : self.bankFlash ? `LANDED — ${seconds(self.lastBank)}s!`
        : self.pending ? `${seconds(self.pending)}s · hold the landing…`
        : self.air >= 12 ? `${seconds(self.air)}s AIRTIME · land it!`
        : `Best ${seconds(Math.max(best, self.best))}s · A/D to lean`);
    } else { this.score.classList.remove('sled-airborne'); this.score.textContent = state.phase === 'preview' ? 'Study the track. Everyone launches together.'
      : state.phase === 'build' ? state.submitted ? 'YOUR TRACK IS IN THE TOUR ✓' : 'Draw your launch. Leave a gap. Catch the landing.'
      : `MAP AVERAGE ${(state.mapScore / 100).toFixed(2)}s`; }
    const boardKey = JSON.stringify([state.phase, state.results, state.mapResults, state.players.map(p => [p.id, p.trackBest, p.attempt, p.finished])]);
    if (boardKey !== this.boardKey) {
      this.boardKey = boardKey; this.board.replaceChildren(node('strong', '', state.phase === 'results' ? 'LANDED JUMPS · BEST OF TWO' : 'MAP LEADERBOARD'));
      for (const map of [...state.mapResults].sort((a, b) => b.score - a.score)) this.board.append(node('div', '', `${map.ownerName} · ${(map.score / 100).toFixed(2)}s average`));
      if (!state.mapResults.length) this.board.append(node('div', '', 'Highest map average wins.'));
      const players = [...state.players].sort((a, b) => b.trackBest - a.trackBest);
      for (const p of players) {
        const award = state.results.find(r => r.id === p.id)?.winner;
        const label = node('div', '', `${p.id === this.id ? '● ' : ''}${p.name}${state.phase !== 'build' ? ` · ${seconds(p.trackBest)}s` : ''}${state.phase === 'ride' ? p.finished ? ' · Done' : ` · Run ${p.attempt}/2` : ''}${state.phase === 'results' && award ? ' · Best rider ★' : ''}`);
        this.board.append(label);
      }
    }
  }
  pose(id) {
    const current = this.state.riders[id], prior = this.previousState?.riders[id];
    if (!this.net || !prior || this.state.phase !== this.previousState.phase
      || this.state.index !== this.previousState.index || current.age < prior.age
      || Math.hypot(current.x - prior.x, current.y - prior.y) > 200) return current;
    const t = Math.min(1, (performance.now() - this.receivedAt) / 50);
    const angle = Math.atan2(Math.sin(current.angle - prior.angle), Math.cos(current.angle - prior.angle));
    return { ...current, x: prior.x + (current.x - prior.x) * t,
      y: prior.y + (current.y - prior.y) * t, angle: prior.angle + angle * t };
  }
  drawRider(r, color, own, name) {
    const ctx = this.ctx;
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.angle); ctx.globalAlpha = own ? 1 : 0.38;
    ctx.strokeStyle = r.dead ? '#cc5062' : '#193e50'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-19, 7); ctx.lineTo(17, 7); ctx.quadraticCurveTo(25, 7, 26, 0); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-7, 1); ctx.lineTo(5, -5); ctx.lineTo(-5, -20); ctx.lineTo(11, -11); ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(-7, -29, 7, 0, Math.PI * 2); ctx.fill();
    if (r.dead) { ctx.strokeStyle = '#cc5062'; ctx.beginPath(); ctx.moveTo(-20, -40); ctx.lineTo(20, 0); ctx.moveTo(20, -40); ctx.lineTo(-20, 0); ctx.stroke(); }
    ctx.restore(); ctx.save(); ctx.globalAlpha = own ? 1 : 0.65;
    ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#193e50'; ctx.fillText(name, r.x, r.y - 53); ctx.restore();
  }
  stop() {
    cancelAnimationFrame(this.raf); this.abort.abort();
    if (this.net) this.net.onSledState = null;
    this.root?.remove();
  }
}
