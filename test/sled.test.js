import assert from 'node:assert/strict';
import { SledMatch, SLED, cleanTrack, starterTrack, segmentsFor, newRider, stepRider, inkUsed, limitTrackInk } from '../shared/sled.js';
import { Room } from '../server/room.js';
import { SledServer } from '../server/sledServer.js';

const players = ['a', 'b', 'c'].map(id => ({ id, name: id, color: '#fff' }));
const advance = (match, count) => { for (let i = 0; i < count; i++) match.step(); };
const segment = segmentsFor(starterTrack());
const r = newRider();
let sawFlight = false, sawPending = false;
for (let i = 0; i < 360; i++) {
  stepRider(r, segment);
  if (r.air > 30) { sawFlight = true; assert.ok(r.best < r.air, 'airtime is not banked in flight'); }
  if (r.pending) { sawPending = true; assert.ok(r.stable < 30); }
}
assert.ok(sawFlight && sawPending && r.best >= 50, 'example produces a landed scored jump');
const falling = newRider(); falling.launched = true; falling.y = 1700; falling.vy = 1000;
for (let i = 0; i < 120; i++) stepRider(falling, []);
assert.ok(falling.dead); assert.equal(falling.best, 0, 'falling never scores');
const wrongWay = newRider(); wrongWay.x = 150; wrongWay.y = 270; wrongWay.vy = 400; wrongWay.angle = Math.PI;
for (let i = 0; i < 30 && !wrongWay.dead; i++) stepRider(wrongWay, segmentsFor([[[100, 320], [600, 320]]]));
assert.ok(wrongWay.dead, 'upside down hard landings crash');
const left = newRider(), right = newRider(); left.y = right.y = 100;
for (let i = 0; i < 20; i++) { stepRider(left, [], -1); stepRider(right, [], 1); }
assert.ok(left.angle < 0 && right.angle > 0);
assert.equal(left.x, right.x); assert.equal(left.y, right.y, 'lean gives no propulsion or jump');
assert.equal(cleanTrack([[[0, NaN], [1, 1]]]), null);
assert.equal(cleanTrack([[[0, 0], [SLED.width + 1, 1]]]), null);
assert.equal(cleanTrack('bad'), null);
assert.deepEqual(cleanTrack([]), []);
const many = Array.from({ length: 500 }, (_, i) => [[i, 800], [i + 100, 900]]);
assert.ok(inkUsed(cleanTrack(many)) <= SLED.ink + 1e-8, 'server clips over-budget drawings');
assert.deepEqual(limitTrackInk([[[0, 0], [3000, 0], [3000, 1500]]]), [[[0, 0], [3000, 0], [3000, 1000]]]);
assert.ok(inkUsed(starterTrack()) < SLED.ink, 'example fits the allowance');
const drawing = cleanTrack(many);
assert.ok(inkUsed(drawing.slice(1)) < inkUsed(drawing), 'erasing a stroke returns its ink');
assert.equal(inkUsed([[[0, 0], [50, 0], [100, 0]]]), inkUsed([[[0, 0], [100, 0]]]), 'ink measures length rather than point count');

const m = new SledMatch(players);
m.action('a', { action: 'test' }); advance(m, 300);
assert.ok(m.saved.a, 'successful test qualifies immutable layout');
const qualified = structuredClone(m.saved.a);
m.action('a', { action: 'track', track: [] });
assert.deepEqual(m.saved.a, qualified, 'untested edits keep the last qualified version');
assert.equal(m.tests.a, undefined, 'editing cancels active test');
assert.deepEqual(m.view('a').riders, {}, 'other private tests are not visible');
m.action('b', { action: 'track', track: [] });
m.action('b', { action: 'test' }); advance(m, 100);
assert.deepEqual(m.view('a').track, []);
assert.ok(!Object.hasOwn(m.view('a').riders, 'b'));
m.remaining = 1; m.step();
assert.equal(m.phase, 'preview'); assert.equal(m.owner, 'a');
assert.deepEqual(m.track, qualified); assert.equal(m.fallback, false);
m.action('a', { action: 'track', track: [] }); assert.deepEqual(m.track, qualified, 'tour tracks cannot be edited');
advance(m, SLED.preview); assert.equal(m.phase, 'ride');
assert.deepEqual(m.riders.a, m.riders.b, 'all riders launch with identical initial states');
advance(m, 300);
const beforeRetry = m.players[0].trackBest;
assert.ok(beforeRetry > 0);
m.action('a', { action: 'restart' }); assert.equal(m.riders.a.age, 0);
assert.equal(m.players[0].trackBest, beforeRetry, 'retry preserves banked map best');
assert.equal(m.riders.b.age, 300, 'one rider restarting does not reset others');
assert.equal(m.players[0].attempt, 2, 'early retry spends the second attempt');
// Freeze next tick physics so the placement calculation can be tested in isolation.
for (const rider of Object.values(m.riders)) { rider.best = 0; rider.dead = true; }
m.players[0].trackBest = 180; m.players[1].trackBest = 180; m.players[2].trackBest = 0;
m.remaining = 1; m.step();
assert.equal(m.phase, 'results');
assert.deepEqual(m.results.map(p => [p.id, p.award]), [['a', 2], ['b', 2], ['c', 0]], 'ties share placement and crashes earn zero');
advance(m, SLED.results); assert.equal(m.owner, 'b'); assert.equal(m.fallback, true);
assert.equal(m.riders.a.best, 0); assert.equal(m.players[0].trackBest, 0, 'map scores reset');
m.removePlayer('b'); assert.equal(m.players.length, 2);
assert.equal(m.order.length, 3, 'departed authors keep their already locked tour stop');
while (m.phase !== 'ended') { m.remaining = 1; m.step(); }
assert.equal(m.standings()[0].points, 2);
assert.equal(m.standings()[0].id, 'a');
assert.equal(m.standings().filter(p => p.winner).length, 1);
const tied = new SledMatch(players);
tied.players[0].points = tied.players[1].points = 4;
assert.equal(tied.standings().filter(p => p.winner).length, 2, 'equal championship points produce co-winners');

const attempts = new SledMatch(players.slice(0, 2));
attempts.beginPreview(); advance(attempts, SLED.preview);
attempts.action('a', { action: 'restart' });
assert.equal(attempts.players[0].attempt, 2);
attempts.riders.a.best = 60;
attempts.action('a', { action: 'restart' });
assert.ok(attempts.players[0].finished);
attempts.action('a', { action: 'restart' });
assert.equal(attempts.players[0].attempt, 2, 'no third attempt, even with repeated packets');
assert.equal(attempts.players[0].trackBest, 60, 'ending an attempt preserves banked score');
attempts.step(); assert.equal(attempts.phase, 'ride', 'finished players wait for remaining riders');
attempts.riders.b.dead = true; advance(attempts, 91);
assert.equal(attempts.players[1].attempt, 2, 'second attempt auto-starts after first crash');
assert.equal(attempts.riders.b.age, 0);
attempts.riders.b.dead = true; attempts.step();
assert.equal(attempts.phase, 'results', 'track ends early once both attempts are complete for everyone');
attempts.remaining = 1; attempts.step();
assert.ok(attempts.players.every(p => p.attempt === 1 && !p.finished), 'new course resets attempts');
const timedOut = new SledMatch([players[0]]); timedOut.beginPreview(); advance(timedOut, SLED.preview);
for (let i = 0; i < SLED.ride && timedOut.phase === 'ride'; i++) timedOut.step();
assert.equal(timedOut.phase, 'results', 'idle players automatically complete both attempts without blocking the tour');

const solo = new SledMatch([players[0]]);
solo.action('a', { action: 'input', lean: 1 }); solo.action('a', { action: 'test' });
const released = new SledMatch([players[0]]);
released.action('a', { action: 'input', lean: 1 }); released.action('a', { action: 'test' });
advance(solo, 100); advance(released, 14);
released.action('a', { action: 'input', lean: 0 }); advance(released, 86);
assert.deepEqual(solo.tests.a.rider, released.tests.a.rider, 'stale lean neutralizes like an explicit release');
const quiet = new SledMatch([players[0]]); advance(quiet, SLED.build - 1);
assert.equal(quiet.phase, 'build'); quiet.step(); assert.equal(quiet.phase, 'preview', 'build lasts exactly two minutes');

const socket = () => ({ OPEN: 1, readyState: 1, messages: [], send(raw) { this.messages.push(JSON.parse(raw)); }, close() {} });
const room = new Room(), a = socket(), b = socket();
room.handleJoin(a, { name: 'Alice' }); room.handleJoin(b, { name: 'Bob' });
const send = (s, type, extra = {}) => room.handleMessage(s, JSON.stringify({ type, ...extra }));
send(a, 'SET_MODE', { modeId: 'sled' }); send(a, 'READY', { ready: true }); send(b, 'READY', { ready: true });
send(a, 'START_MATCH');
try {
  assert.ok(room.game instanceof SledServer);
  assert.equal(a.messages.findLast(p => p.type === 'MATCH_START').modeId, 'sled');
  send(a, 'SLED_ACTION', { action: 'track', track: [] });
  room.game.broadcast();
  assert.deepEqual(a.messages.findLast(p => p.type === 'SLED_STATE').track, []);
  assert.ok(b.messages.filter(p => p.type === 'SLED_STATE').every(p => p.track === undefined || p.track.length === 2), 'drawings stay private');
  room.handleDisconnect(b); assert.equal(room.game.state.players.length, 1, 'tour continues solo after departure');
} finally { room.game?.stop(); }
const oneRoom = new Room(), s = socket(); oneRoom.handleJoin(s, { name: 'Solo' });
oneRoom.handleMessage(s, JSON.stringify({ type: 'SET_MODE', modeId: 'sled' }));
oneRoom.handleMessage(s, JSON.stringify({ type: 'READY', ready: true }));
oneRoom.handleMessage(s, JSON.stringify({ type: 'START_MATCH' }));
assert.ok(oneRoom.game instanceof SledServer, 'online solo testing is supported'); oneRoom.game.stop();
console.log('Sketch Sled: physics, ink budget, landed scoring, two attempts, qualification, privacy, timers, ties, tours and lobby routing passed.');
