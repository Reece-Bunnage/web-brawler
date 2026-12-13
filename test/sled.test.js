import assert from 'node:assert/strict';
import { SledMatch, SLED, cleanTrack, segmentsFor, newRider, stepRider, inkUsed, limitTrackInk } from '../shared/sled.js';
import { Room } from '../server/room.js';
import { SledServer } from '../server/sledServer.js';
import { eraseTrack, smoothStroke, snapEndpoint } from '../shared/sledDrawing.js';
const testTrack = () => [
  [[130, 320], [220, 320], [480, 470], [600, 480], [760, 400]],
  [[920, 660], [1400, 740], [2000, 740], [2600, 650], [3300, 650]],
];

const players = ['a', 'b', 'c'].map(id => ({ id, name: id, color: '#fff' }));
const advance = (match, count) => { for (let i = 0; i < count; i++) match.step(); };
const segment = segmentsFor(testTrack());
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
assert.ok(inkUsed(testTrack()) < SLED.ink, 'example fits the allowance');
const drawing = cleanTrack(many);
assert.ok(inkUsed(drawing.slice(1)) < inkUsed(drawing), 'erasing a stroke returns its ink');
assert.equal(inkUsed([[[0, 0], [50, 0], [100, 0]]]), inkUsed([[[0, 0], [100, 0]]]), 'ink measures length rather than point count');

// A blank editor never silently substitutes a prebuilt course.
const empty = new SledMatch(players);
assert.ok(Object.values(empty.drafts).every(t => t.length === 0));
assert.match(empty.action('a', { action: 'submit' }), /Land a jump/);
advance(empty, SLED.build);
assert.equal(empty.phase, 'ended');
assert.ok(empty.standings().every(p => !p.winner && p.mapScore === null));

const m = new SledMatch(players);
m.action('a', { action: 'track', track: testTrack() });
m.action('a', { action: 'test' }); advance(m, 300);
assert.ok(m.qualified.a, 'successful test qualifies the current layout');
assert.equal(m.saved.a, undefined, 'qualification is not automatic submission');
m.action('a', { action: 'submit', name: 'Snow & Flight' });
assert.ok(m.saved.a);
assert.equal(m.names.a, 'Snow & Flight');
assert.equal(m.tests.a, undefined);
assert.match(m.action('a', { action: 'track', track: [] }), /submitted/);
assert.deepEqual(m.saved.a, cleanTrack(testTrack()), 'submitted layout is locked');
m.action('a', { action: 'edit' });
assert.equal(m.saved.a, undefined);
assert.equal(m.qualified.a, undefined, 'reopening requires another successful test');
assert.match(m.action('a', { action: 'submit' }), /Land a jump/);
m.action('a', { action: 'test' }); advance(m, 300);
m.action('a', { action: 'edit' });
assert.ok(m.qualified.a, 'returning from a test without editing retains verification');
m.action('a', { action: 'track', track: [] });
assert.equal(m.qualified.a, undefined, 'changing geometry invalidates verification');
m.action('a', { action: 'track', track: testTrack() });
m.action('a', { action: 'test' }); advance(m, 300);
assert.ok(!Object.hasOwn(m.view('b').riders, 'a'), 'practice runs stay private');
m.action('a', { action: 'submit', name: 'Snow & Flight' });
m.remaining = 1; m.step();
assert.equal(m.phase, 'preview'); assert.equal(m.owner, 'a');
assert.equal(m.order.length, 1, 'unsubmitted maps are skipped');
assert.equal(m.trackName, 'Snow & Flight'); assert.equal(m.ownerName, 'a');
advance(m, SLED.preview);
assert.deepEqual(m.riders.a, m.riders.b, 'creator and visitors launch identically');
advance(m, 300);
const beforeRetry = m.players[0].trackBest;
assert.ok(beforeRetry > 0);
m.action('a', { action: 'restart' });
assert.equal(m.riders.a.age, 0); assert.equal(m.players[0].attempt, 2);
assert.equal(m.players[0].trackBest, beforeRetry, 'second attempt preserves best landed jump');
assert.equal(m.riders.b.age, 300, 'other riders are unaffected');
m.action('a', { action: 'restart' }); m.action('a', { action: 'restart' });
assert.equal(m.players[0].attempt, 2); assert.ok(m.players[0].finished, 'no third attempt');
m.riders.b.dead = true; advance(m, 91);
assert.equal(m.players[1].attempt, 2, 'second attempt auto-starts');
m.riders.b.dead = true; m.riders.c.dead = true; m.players[2].attempt = 2;
m.step(); assert.equal(m.phase, 'results', 'completed riders end the course early');
assert.equal(m.mapScore, Math.round(m.results.reduce((s, p) => s + p.best, 0) / 3 * 100 / 60));
advance(m, SLED.results); assert.equal(m.phase, 'ended');

// Championship is strictly the average of everyone's better landed attempt.
const five = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, name: id }));
const competition = new SledMatch(five);
competition.saved.a = testTrack(); competition.saved.b = testTrack();
competition.names.a = 'Big Air'; competition.names.b = 'Snow Garden';
competition.remaining = 1; competition.step(); advance(competition, SLED.preview);
function finishWithScores(match, scores) {
  for (let i = 0; i < match.players.length; i++) {
    const p = match.players[i]; p.trackBest = scores[i]; p.attempt = 2;
    match.riders[p.id].dead = true;
  }
  match.step();
}
finishWithScores(competition, [132, 133, 133, 132, 133]);
assert.equal(competition.mapScore, 221, '2.21 seconds includes the creator in the average');
advance(competition, SLED.results); advance(competition, SLED.preview);
assert.ok(competition.players.every(p => p.attempt === 1 && !p.finished));
finishWithScores(competition, [113, 113, 114, 113, 114]);
assert.equal(competition.mapScore, 189);
competition.creators[1].riderWins = 999;
advance(competition, SLED.results);
assert.equal(competition.standings()[0].id, 'a', '2.21 wins over 1.89 regardless of rider awards');
assert.equal(competition.standings()[0].mapScore, 221);
assert.equal(competition.standings().filter(p => p.winner).length, 1);
competition.creators[1].mapScore = 221;
assert.equal(competition.standings().filter(p => p.winner).length, 2, 'equal displayed averages tie');

const zeros = new SledMatch(players);
zeros.saved.a = testTrack(); zeros.remaining = 1; zeros.step(); advance(zeros, SLED.preview);
finishWithScores(zeros, [120, 180, 0]);
assert.equal(zeros.mapScore, 167, 'failed landings count as zero, not omitted from average');
assert.ok(zeros.results.find(p => p.id === 'b').winner, 'best rider is recognized separately');
const departure = new SledMatch(players);
departure.saved.a = testTrack(); departure.remaining = 1; departure.step(); advance(departure, SLED.preview);
departure.players[0].trackBest = 120; departure.removePlayer('a');
finishWithScores(departure, [180, 0]);
assert.equal(departure.mapScore, 167, 'departures retain the score and denominator for this course');
assert.equal(departure.standings()[0].id, 'a', 'departed creators retain their scored maps');

const solo = new SledMatch([players[0]]);
solo.saved.a = testTrack(); solo.remaining = 1; solo.step(); advance(solo, SLED.preview);
for (let i = 0; i < SLED.ride && solo.phase === 'ride'; i++) solo.step();
assert.equal(solo.phase, 'results', 'idle riders complete both attempts automatically');

const brush = eraseTrack([[[0, 0], [100, 0]]], [50, 0], 10);
assert.deepEqual(brush, [[[0, 0], [40, 0]], [[60, 0], [100, 0]]], 'brush splits a stroke without deleting its untouched sections');
assert.equal(inkUsed(brush), 80);
assert.deepEqual(eraseTrack([[[0, 0], [100, 0]]], [50, 100], 10), [[[0, 0], [100, 0]]]);
assert.deepEqual(snapEndpoint([99, 3], [[[0, 0], [100, 0]]], 8), [100, 0]);
assert.deepEqual(snapEndpoint([90, 10], [[[0, 0], [100, 0]]], 8), [90, 10]);
assert.deepEqual(smoothStroke([[0, 0], [10, 8], [20, 0]]), [[0, 0], [10, 4], [20, 0]]);
assert.match(falling.failure, /bounds/); assert.match(wrongWay.failure, /angle/);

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
  assert.ok(b.messages.filter(p => p.type === 'SLED_STATE').every(p => p.track === undefined || p.track.length === 0), 'drawings stay private');
  room.handleDisconnect(b); assert.equal(room.game.state.players.length, 1, 'tour continues solo after departure');
} finally { room.game?.stop(); }
const oneRoom = new Room(), s = socket(); oneRoom.handleJoin(s, { name: 'Solo' });
oneRoom.handleMessage(s, JSON.stringify({ type: 'SET_MODE', modeId: 'sled' }));
oneRoom.handleMessage(s, JSON.stringify({ type: 'READY', ready: true }));
oneRoom.handleMessage(s, JSON.stringify({ type: 'START_MATCH' }));
assert.ok(oneRoom.game instanceof SledServer, 'online solo testing is supported'); oneRoom.game.stop();
console.log('Sketch Sled: blank canvas, explicit submission, ink, drawing aids, two attempts, creator averages, failures, ties, departures and lobby routing passed.');
