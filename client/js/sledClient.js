import { SledMatch, SLED, starterTrack, inkUsed, limitTrackInk } from '/shared/sled.js';

const seconds = frames => (frames / 60).toFixed(2);
const node = (tag, cls, text) => {
  const n = document.createElement(tag); n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export class SledClient {
  constructor({ net = null, onExit, onEnd }) {
    this.net = net; this.id = net?.yourId ?? 'practice'; this.onExit = onExit; this.onEnd = onEnd;
    this.track = starterTrack(); this.undo = []; this.redo = []; this.keys = new Set();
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
    this.toolbar.append(this.button('Undo', () => this.history(false)), this.button('Redo', () => this.history(true)),
      this.button('Clear', () => this.changeTrack([])), this.button('Example', () => this.changeTrack(starterTrack())),
      this.ink);
    const playbar = node('div', 'sled-playbar');
    this.testButton = this.button('▶ Test ride', () => this.test());
    this.editButton = this.button('✎ Back to drawing', () => this.send({ action: 'edit' }));
    this.restartButton = this.button('↻ Retry · R', () => this.retry());
    this.fitButton = this.button('Fit track · F', () => this.fit());
    playbar.append(this.testButton, this.editButton, this.restartButton, this.fitButton);
    if (this.local) {
      this.tourButton = this.button('Start tour now', () => { if (this.state.phase === 'build') this.local.remaining = 1; });
      playbar.append(this.tourButton);
    }
    this.status = node('span', 'sled-status'); playbar.append(this.status);
    this.viewport = node('div', 'sled-viewport'); this.canvas = node('canvas', 'sled-canvas');
    this.canvas.tabIndex = 0; this.canvas.setAttribute('aria-label', 'Draw a sled track. Mouse draws, wheel zooms, middle drag pans. A and D lean during rides.');
    this.ctx = this.canvas.getContext('2d');
    this.score = node('div', 'sled-live-score'); this.board = node('div', 'sled-board');
    this.viewport.append(this.canvas, this.score, this.board);
    this.help = node('footer', 'sled-help');
    this.root.append(head, this.toolbar, playbar, this.viewport, this.help); document.body.append(this.root);
    this.updateTools();
    this.listen(this.canvas, 'pointerdown', e => this.pointerDown(e));
    this.listen(this.canvas, 'pointermove', e => this.pointerMove(e));
    this.listen(this.canvas, 'pointerup', e => this.pointerUp(e));
    this.listen(this.canvas, 'pointercancel', () => { this.stroke = null; this.drag = null; });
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
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.release(); });
    if (this.net) this.net.onSledState = s => this.accept(s);
    else this.accept(this.local.view(this.id));
    this.fit(); this.lastTime = performance.now(); this.acc = 0; this.lastSend = 0;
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
    if (this.local) { this.local.action(this.id, msg); this.accept(this.local.view(this.id, msg.action === 'track')); }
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
    if (previous?.testing && !state.testing) this.fit();
    const build = state.phase === 'build';
    this.toolbar.hidden = !build || state.testing;
    this.testButton.hidden = !build || state.testing;
    this.editButton.hidden = !build || !state.testing;
    this.restartButton.hidden = !state.testing && state.phase !== 'ride';
    const player = state.players.find(p => p.id === this.id);
    if (state.phase === 'ride') {
      this.restartButton.hidden = player?.finished;
      this.restartButton.textContent = player?.attempt === 1 ? 'Use second attempt · R' : 'End final attempt · R';
    } else this.restartButton.textContent = 'Retry · R';
    this.fitButton.hidden = Boolean(state.testing) || state.phase === 'ride';
    if (this.tourButton) this.tourButton.hidden = !build;
    const owner = state.players.find(p => p.id === state.owner)?.name ?? 'Departed player';
    this.phaseLabel.textContent = build ? 'BUILD & TEST' : `${state.index + 1}/${state.total} · ${owner}'s track · ${state.phase === 'preview' ? 'GET READY' : state.phase === 'results' ? 'TRACK RESULTS' : 'RIDE'}`;
    const time = Math.max(0, Math.ceil(state.remaining / 60));
    this.clock.textContent = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    this.clock.classList.toggle('urgent', time <= 10);
    this.status.textContent = build ? (state.qualified ? '✓ A landed test is saved for the tour. Land again to save edits.' : 'Land a test jump to qualify your track. Example used if none qualifies.')
      : (state.fallback ? 'Example course · no qualified layout was saved' : 'Locked course · longest landed jump wins');
    this.help.textContent = build && !state.testing
      ? 'Draw with your mouse · Wheel to zoom · Middle-drag or Pan to move · Ctrl+Z / Ctrl+Y · Space to test · F to fit · Fixed start flag'
      : build ? 'A / D or ← / → to lean · R to retry · Unlimited practice tests · Land steadily for 0.5s to bank airtime'
      : 'Two attempts per map · A/D or arrows to lean · R ends the current attempt · Second run starts automatically · Best landed jump counts';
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
  editing() { return this.state?.phase === 'build' && !this.state.testing; }
  following() { return this.state?.testing || this.state?.phase === 'ride'; }
  test() { if (this.state?.phase === 'build') this.send({ action: 'test' }); }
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
    if (this.tool === 'erase') { this.erase(p); return; }
    this.stroke = [p, p];
  }
  pointerMove(e) {
    if (this.drag) {
      this.camera.x = this.drag.cx - (e.clientX - this.drag.x) / this.camera.zoom;
      this.camera.y = this.drag.cy - (e.clientY - this.drag.y) / this.camera.zoom; return;
    }
    if (!this.stroke) return;
    const p = this.bounded(this.world(e));
    const remaining = Math.max(0, SLED.ink - inkUsed(this.track));
    if (this.tool === 'line') this.stroke = limitTrackInk([[this.stroke[0], p]], remaining)[0] ?? [this.stroke[0], this.stroke[0]];
    else if (Math.hypot(p[0] - this.stroke.at(-1)[0], p[1] - this.stroke.at(-1)[1]) > 4 / this.camera.zoom) {
      this.stroke = limitTrackInk([[...this.stroke, p]], remaining)[0] ?? this.stroke;
    }
  }
  pointerUp(e) {
    if (this.stroke && this.editing()) {
      this.pointerMove(e);
      const stroke = this.stroke.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1);
      if (stroke.length >= 2) this.changeTrack([...this.track, stroke]);
    }
    this.stroke = null; this.drag = null;
  }
  erase(p) {
    let closest = -1, distance = 14 / this.camera.zoom;
    this.track.forEach((stroke, index) => {
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1], b = stroke[i], dx = b[0] - a[0], dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        if (d < distance) { closest = index; distance = d; }
      }
    });
    if (closest >= 0) this.changeTrack(this.track.filter((_, i) => i !== closest));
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
    const self = state.riders[this.id];
    const selfPose = this.pose(this.id);
    if (this.following() && self) {
      this.camera.zoom = Math.min(1.25, Math.max(0.55, w / 1400));
      this.camera.x += (selfPose.x + 220 - this.camera.x) * 0.13;
      this.camera.y += (selfPose.y - 60 - this.camera.y) * 0.13;
    }
    const c = this.camera;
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
    for (const stroke of this.track) drawStroke(stroke, '#254955');
    if (this.stroke) drawStroke(this.stroke, '#e7823e');
    ctx.strokeStyle = '#e47c3c'; ctx.lineWidth = 3 / c.zoom;
    ctx.beginPath(); ctx.moveTo(165, 310); ctx.lineTo(165, 220); ctx.stroke();
    ctx.fillStyle = '#e47c3c'; ctx.beginPath(); ctx.moveTo(165, 220); ctx.lineTo(230, 240); ctx.lineTo(165, 260); ctx.fill();
    ctx.font = `${13 / c.zoom}px system-ui`; ctx.fillText('START', 165, 205);
    ctx.fillStyle = '#bd6473'; ctx.fillText('FALL LIMIT — landing required to score', 40, SLED.height - 25);
    for (const p of state.players.filter(p => p.id !== this.id)) if (state.riders[p.id]) this.drawRider(this.pose(p.id), p.color, false, p.name);
    if (self) this.drawRider(selfPose, state.players.find(p => p.id === this.id)?.color ?? '#24a8cf', true, 'YOU');
    ctx.restore();
    if (self && this.following()) {
      const player = state.players.find(p => p.id === this.id);
      const best = player?.trackBest ?? self.best;
      const prefix = state.phase === 'ride' ? `Attempt ${player.attempt}/${SLED.attempts} · ` : '';
      this.score.textContent = prefix + (player?.finished ? `DONE · Best ${seconds(best)}s · Waiting for other riders`
        : self.dead ? (state.testing ? `CRASH · R to retry | Best ${seconds(self.best)}s` : `Second attempt in ${Math.ceil(player.nextAttemptIn / 60)}s · R to start now`)
        : self.bankFlash ? `BANKED ${seconds(self.best)}s!`
        : self.pending ? `${seconds(self.pending)}s · hold the landing…`
        : self.air >= 12 ? `${seconds(self.air)}s AIRTIME · land it!`
        : `Best ${seconds(Math.max(best, self.best))}s · A/D to lean`);
    } else this.score.textContent = state.phase === 'preview' ? 'Study the track. Everyone launches together.'
      : state.phase === 'build' ? 'DRAW SOMETHING WORTH LANDING.' : 'TRACK COMPLETE';
    const boardKey = JSON.stringify([state.phase, state.results, state.players.map(p => [p.id, p.points, p.trackBest, p.attempt, p.finished])]);
    if (boardKey !== this.boardKey) {
      this.boardKey = boardKey; this.board.replaceChildren(node('strong', '', state.phase === 'results' ? 'THIS TRACK' : 'TOUR STANDINGS'));
      const players = [...state.players].sort((a, b) => state.phase === 'results' ? b.trackBest - a.trackBest : b.points - a.points);
      for (const p of players) {
        const award = state.results.find(r => r.id === p.id)?.award ?? 0;
        const label = node('div', '', `${p.id === this.id ? '● ' : ''}${p.name} · ${p.points} pts${state.phase !== 'build' ? ` · ${seconds(p.trackBest)}s` : ''}${state.phase === 'ride' ? p.finished ? ' · Done' : ` · Run ${p.attempt}/2` : ''}${state.phase === 'results' ? ` (+${award})` : ''}`);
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
