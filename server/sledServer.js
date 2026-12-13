import { SledMatch } from '../shared/sled.js';
import { colorFor } from '../shared/lobby.js';

export class SledServer {
  constructor(room, players) {
    this.room = room;
    this.state = new SledMatch(players.map(p => ({ ...p, color: colorFor(p.colorId)?.color ?? '#70ddff' })));
    this.lastViews = {};
    for (const p of players) room.sendTo(p.id, { type: 'MATCH_START', modeId: 'sled' });
  }
  start() {
    this.lastTime = performance.now(); this.accumulator = 0;
    this.timer = setInterval(() => this.pump(), 4);
    this.broadcast();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  pump() {
    const now = performance.now();
    this.accumulator = Math.min(250, this.accumulator + now - this.lastTime); this.lastTime = now;
    while (this.accumulator >= 1000 / 60) {
      this.accumulator -= 1000 / 60; this.state.step();
      if (this.state.tick % 3 === 0) this.broadcast();
      if (this.state.phase === 'ended') {
        this.stop();
        const standings = this.state.standings();
        this.room.broadcast({ type: 'MATCH_END', modeId: 'sled', standings,
          winnerId: standings.filter(p => p.winner).length === 1 ? standings[0].id : null });
        this.room.onMatchOver(); return;
      }
    }
  }
  broadcast() {
    for (const p of this.state.players) {
      const key = this.state.phase === 'build' ? this.state.drafts[p.id] : this.state.track;
      const include = this.lastViews[p.id] !== key;
      this.room.sendTo(p.id, this.state.view(p.id, include)); this.lastViews[p.id] = key;
    }
  }
  receiveAction(id, msg) {
    const error = this.state.action(id, msg);
    if (error) {
      this.room.sendTo(id, { type: 'ERROR', message: error });
      delete this.lastViews[id];
    }
  }
  receiveInput() {} // Combat packets have no effect on sleds.
  removePlayer(id) { this.state.removePlayer(id); }
}
