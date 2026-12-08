import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { CHAT_LIMIT, CHAT_HISTORY_LIMIT } from '../shared/chat.js';
import { colorFor } from '../shared/lobby.js';

const room = new Room();
const socket = () => ({ OPEN: 1, readyState: 1, messages: [], send(raw) { this.messages.push(JSON.parse(raw)); }, close() {} });
const a = socket(), b = socket(), outsider = socket();
const send = (s, text, extra = {}) => room.handleMessage(s, JSON.stringify({ type: 'CHAT', text, ...extra }));
send(outsider, 'not joined');assert.equal(room.chatHistory.length, 0);
room.handleJoin(a, { name: 'Alice' });room.handleJoin(b, { name: 'Bob' });
const alice = [...room.players.values()][0];
send(a, '  hello\n friends  ', { name: 'Spoof', color: '#ffffff', playerId: 'other' });
assert.equal(room.chatHistory[0].text, 'hello friends');
assert.equal(room.chatHistory[0].name, 'Alice');
assert.equal(room.chatHistory[0].color, colorFor(alice.colorId).color);
assert.deepEqual(a.messages.at(-1), b.messages.at(-1), 'sender and observer receive same authoritative message');
send(a, 'spam');assert.equal(room.chatHistory.length, 1, 'cooldown enforced');
alice.lastChatAt = -Infinity;
for (const bad of [null, {}, 17, '', ' \n\t ']) send(a, bad);
assert.equal(room.chatHistory.length, 1, 'empty/malformed messages rejected');
send(a, 'x'.repeat(1000));assert.equal(room.chatHistory.at(-1).text.length, CHAT_LIMIT);
for (let i = 0; i < CHAT_HISTORY_LIMIT + 3; i++) {
  alice.lastChatAt = -Infinity;send(a, 'message ' + i);
}
assert.equal(room.chatHistory.length, CHAT_HISTORY_LIMIT);
assert.equal(new Set(room.chatHistory.map(m => m.id)).size, CHAT_HISTORY_LIMIT);
const c = socket();room.handleJoin(c, { name: 'Casey' });
assert.deepEqual(c.messages.find(m => m.type === 'CHAT_HISTORY').messages, room.chatHistory, 'new joiner gets bounded history');
room.game = {};alice.lastChatAt = -Infinity;
send(a, 'during a match');assert.equal(b.messages.at(-1).message.text, 'during a match');
assert.equal(new Room().chatHistory.length, 0, 'history stays in room memory');
console.log('Chat identity, broadcast, validation, cooldown, history and in-match delivery passed.');
