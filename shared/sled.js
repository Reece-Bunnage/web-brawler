// Drawn-track physics and match rules. Shared by local practice and the server.
export const SLED = Object.freeze({ width: 3600, height: 1800, build: 120 * 60,
  preview: 4 * 60, ride: 65 * 60, results: 5 * 60, radius: 10, ink: 4000, attempts: 2 });
export function inkUsed(track) {
  let length = 0;
  for (const stroke of track) for (let i = 1; i < stroke.length; i++) {
    length += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
  }
  return length;
}
// Clip the final line at the budget, so running out of ink never discards a stroke.
export function limitTrackInk(track, budget = SLED.ink) {
  const result = [];
  for (const stroke of track) {
    const points = [stroke[0]];
    for (let i = 1; i < stroke.length; i++) {
      const a = stroke[i - 1], b = stroke[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length > budget) {
        if (budget > 0.001) points.push([a[0] + (b[0] - a[0]) * budget / length, a[1] + (b[1] - a[1]) * budget / length]);
        if (points.length > 1) result.push(points);
        return result;
      }
      points.push(b); budget -= length;
    }
    if (points.length > 1) result.push(points);
  }
  return result;
}
export const starterTrack = () => [
  [[130, 320], [220, 320], [480, 470], [600, 480], [760, 400]],
  [[920, 660], [1400, 740], [2000, 740], [2600, 650], [3300, 650]],
];
export function cleanTrack(value) {
  if (!Array.isArray(value) || value.length > 3000) return null;
  let count = 0;
  const track = [];
  for (const stroke of value) {
    if (!Array.isArray(stroke) || stroke.length < 2 || (count += stroke.length) > 50000) return null;
    const points = [];
    for (const p of stroke) {
      if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)
        || p[0] < 0 || p[0] > SLED.width || p[1] < 0 || p[1] > SLED.height) return null;
      points.push(p.map(n => Math.round(n * 10) / 10));
    }
    track.push(points);
  }
  return limitTrackInk(track);
}
export function segmentsFor(track) {
  const segments = [];
  segments.columns = new Map();
  for (const stroke of track) for (let i = 1; i < stroke.length; i++) {
    let [a, b] = [stroke[i - 1], stroke[i]];
    if (a[0] > b[0]) [a, b] = [b, a];
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    if (length < 1) continue;
    const segment = { x: a[0], y: a[1], tx: dx / length, ty: dy / length,
      nx: dy / length, ny: -dx / length, length,
      minX: a[0] - 14, maxX: b[0] + 14,
      minY: Math.min(a[1], b[1]) - 14, maxY: Math.max(a[1], b[1]) + 14 };
    segments.push(segment);
    for (let col = Math.floor(segment.minX / 128); col <= Math.floor(segment.maxX / 128); col++) {
      if (!segments.columns.has(col)) segments.columns.set(col, []);
      segments.columns.get(col).push(segment);
    }
  }
  return segments;
}
export const newRider = () => ({ x: 165, y: 309.9, vx: 180, vy: 0, angle: 0,
  spin: 0, air: 0, pending: 0, best: 0, stable: 0, grounded: false,
  launched: false, dead: false, age: 0, bankFlash: 0 });
const angleDiff = a => Math.atan2(Math.sin(a), Math.cos(a));
export function stepRider(r, segments, lean = 0) {
  if (r.dead) return r;
  lean = Math.max(-1, Math.min(1, Number(lean) || 0));
  r.age++; r.bankFlash = Math.max(0, r.bankFlash - 1);
  const steps = Math.max(2, Math.ceil(Math.hypot(r.vx, r.vy) / 300));
  const dt = 1 / (60 * steps);
  let contact = false;
  for (let sub = 0; sub < steps; sub++) {
    r.spin = (r.spin + lean * 5 * dt) * (1 - 0.55 * dt);
    r.angle = angleDiff(r.angle + r.spin * dt);
    r.vy = Math.min(1100, r.vy + 720 * dt);
    const px = r.x, py = r.y;
    r.x += r.vx * dt; r.y += r.vy * dt;
    contact = false;
    const nearby = segments.columns ? (segments.columns.get(Math.floor(r.x / 128)) ?? []) : segments;
    for (const s of nearby) {
      if (r.x < s.minX || r.x > s.maxX || r.y < s.minY || r.y > s.maxY) continue;
      const dx = r.x - s.x, dy = r.y - s.y;
      const along = dx * s.tx + dy * s.ty;
      const distance = dx * s.nx + dy * s.ny;
      const before = (px - s.x) * s.nx + (py - s.y) * s.ny;
      const impact = r.vx * s.nx + r.vy * s.ny;
      if (along < -1 || along > s.length + 1 || distance > SLED.radius
        || before < -2 || impact > 0.5) continue;
      const surface = Math.atan2(s.ty, s.tx);
      if (Math.abs(angleDiff(r.angle - surface)) > 1.15 && -impact > 65) {
        r.dead = true; r.pending = 0; return r;
      }
      r.x += s.nx * (SLED.radius - distance);
      r.y += s.ny * (SLED.radius - distance);
      r.vx -= impact * s.nx; r.vy -= impact * s.ny;
      // Lean changes attitude only: gravity supplies all forward motion.
      r.angle += angleDiff(surface + lean * 0.22 - r.angle) * Math.min(1, 16 * dt);
      r.spin *= Math.max(0, 1 - 12 * dt);
      contact = true;
    }
    const speed = Math.hypot(r.vx, r.vy);
    if (speed > 1100) { r.vx *= 1100 / speed; r.vy *= 1100 / speed; }
  }
  if (contact) {
    if (r.air >= 12) r.pending = Math.max(r.pending, r.air);
    r.air = 0; r.launched = true; r.stable++;
    if (r.stable >= 30 && r.pending) {
      r.best = Math.max(r.best, r.pending); r.pending = 0; r.bankFlash = 90;
    }
  } else {
    r.stable = 0;
    if (r.launched) r.air++;
  }
  r.grounded = contact;
  if (r.y > SLED.height + 60 || r.x < -100 || r.x > SLED.width + 100 || r.age > 30 * 60) {
    r.dead = true; r.pending = 0;
  }
  return r;
}

export class SledMatch {
  constructor(players) {
    this.players = players.map(p => ({ ...p, points: 0, best: 0, trackBest: 0 }));
    this.drafts = {}; this.saved = {}; this.tests = {}; this.riders = {};
    this.inputs = {}; this.lastInput = {}; this.tick = 0;
    for (const p of players) this.drafts[p.id] = starterTrack();
    this.order = players.map(p => p.id); this.index = 0;
    this.phase = 'build'; this.remaining = SLED.build; this.results = [];
  }
  action(id, msg) {
    if (!this.players.some(p => p.id === id)) return;
    if (msg.action === 'input') {
      this.inputs[id] = Math.max(-1, Math.min(1, Number(msg.lean) || 0));
      this.lastInput[id] = this.tick; return;
    }
    if (this.phase === 'build') {
      if (msg.action === 'track') {
        const clean = cleanTrack(msg.track);
        if (!clean) return 'This drawing could not be accepted. Undo the last change or simplify overlapping strokes.';
        this.drafts[id] = clean; delete this.tests[id];
      }
      if (msg.action === 'test') {
        const track = structuredClone(this.drafts[id]);
        this.tests[id] = { track, segments: segmentsFor(track), rider: newRider() };
      }
      if (msg.action === 'edit') delete this.tests[id];
    }
    if (this.phase === 'ride' && msg.action === 'restart') this.nextAttempt(id);
  }
  restart(id) { this.riders[id] = newRider(); }
  nextAttempt(id) {
    const p = this.players.find(p => p.id === id);
    if (!p || p.finished) return;
    const r = this.riders[id];
    p.trackBest = Math.max(p.trackBest, r.best); p.best = Math.max(p.best, r.best);
    p.nextAttemptIn = 0;
    if (p.attempt < SLED.attempts) { p.attempt++; this.restart(id); }
    else { p.finished = true; r.dead = true; r.pending = 0; }
  }
  beginPreview() {
    this.phase = 'preview'; this.remaining = SLED.preview;
    this.owner = this.order[this.index];
    this.track = this.saved[this.owner] ?? starterTrack();
    this.fallback = !this.saved[this.owner];
    this.segments = segmentsFor(this.track);
    for (const p of this.players) {
      p.trackBest = 0; p.attempt = 1; p.finished = false; p.nextAttemptIn = 0; this.restart(p.id);
    }
  }
  step() {
    if (this.phase === 'ended') return;
    this.tick++; this.remaining--;
    for (const p of this.players) {
      const lean = this.tick - (this.lastInput[p.id] ?? -100) < 15 ? this.inputs[p.id] : 0;
      if (this.phase === 'build' && this.tests[p.id]) {
        const test = this.tests[p.id];
        stepRider(test.rider, test.segments, lean);
        if (test.rider.best > 0) this.saved[p.id] = test.track;
      }
      if (this.phase === 'ride') {
        if (p.finished) continue;
        const r = this.riders[p.id]; stepRider(r, this.segments, lean);
        p.trackBest = Math.max(p.trackBest, r.best); p.best = Math.max(p.best, r.best);
        if (r.dead) {
          if (p.attempt === SLED.attempts) p.finished = true;
          else if (p.nextAttemptIn > 0) {
            if (--p.nextAttemptIn === 0) this.nextAttempt(p.id);
          } else p.nextAttemptIn = 90;
        }
      }
    }
    if (this.phase === 'ride' && this.players.every(p => p.finished)) this.remaining = 0;
    if (this.remaining > 0) return;
    if (this.phase === 'build') this.beginPreview();
    else if (this.phase === 'preview') { this.phase = 'ride'; this.remaining = SLED.ride; }
    else if (this.phase === 'ride') {
      for (const p of this.players) { p.finished = true; this.riders[p.id].dead = true; this.riders[p.id].pending = 0; }
      this.results = this.players.map(p => ({ id: p.id, name: p.name, best: p.trackBest,
        award: p.trackBest ? this.players.filter(q => q.trackBest < p.trackBest).length + 1 : 0 }))
        .sort((a, b) => b.best - a.best);
      for (const result of this.results) this.players.find(p => p.id === result.id).points += result.award;
      this.phase = 'results'; this.remaining = SLED.results;
    } else if (this.phase === 'results') {
      this.index++;
      if (this.index === this.order.length) this.phase = 'ended';
      else this.beginPreview();
    }
  }
  view(id, includeTrack = true) {
    const build = this.phase === 'build';
    const test = this.tests[id];
    return { type: 'SLED_STATE', tick: this.tick, phase: this.phase, remaining: this.remaining,
      players: this.players, owner: this.owner, index: this.index, total: this.order.length,
      fallback: this.fallback, qualified: Boolean(this.saved[id]), testing: build && Boolean(test),
      track: includeTrack ? (build ? this.drafts[id] : this.track) : undefined,
      riders: build ? (test ? { [id]: test.rider } : {}) : this.riders, results: this.results };
  }
  standings() {
    const top = Math.max(0, ...this.players.map(p => p.points));
    return [...this.players].sort((a, b) => b.points - a.points).map(p => ({
      ...p, winner: p.points === top, roundWins: p.points, kills: 0, deaths: 0,
    }));
  }
  removePlayer(id) {
    this.players = this.players.filter(p => p.id !== id);
    delete this.riders[id]; delete this.tests[id]; delete this.inputs[id];
    // Locked courses stay in the tour even when their author disconnects.
  }
}
