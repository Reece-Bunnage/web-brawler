// Message protocol (instructions §6). All messages are JSON: { type, ...payload }.
// Builders keep both sides honest about payload shapes without a type system.

export const MSG = {
  // Client → Server
  JOIN: 'JOIN',
  READY: 'READY',
  SET_MODE: 'SET_MODE',
  SET_SETTINGS: 'SET_SETTINGS',
  SELECT_COLOR: 'SELECT_COLOR',
  SELECT_CLASS: 'SELECT_CLASS',
  START_MATCH: 'START_MATCH',
  INPUT: 'INPUT',
  CHAT: 'CHAT',
  CHAT_HISTORY: 'CHAT_HISTORY',
  // Server → Client
  WELCOME: 'WELCOME',
  LOBBY_STATE: 'LOBBY_STATE',
  MATCH_START: 'MATCH_START',
  SNAPSHOT: 'SNAPSHOT',
  MATCH_END: 'MATCH_END',
  ERROR: 'ERROR',
};

// Client → Server
export const join = (name) => ({ type: MSG.JOIN, name });
export const ready = (isReady) => ({ type: MSG.READY, ready: isReady });
export const setMode = (modeId) => ({ type: MSG.SET_MODE, modeId }); // host only
export const setSettings = (settings) => ({ type: MSG.SET_SETTINGS, settings });
export const selectColor = (colorId) => ({ type: MSG.SELECT_COLOR, colorId });
export const selectClass = (classId) => ({ type: MSG.SELECT_CLASS, classId });
export const startMatch = () => ({ type: MSG.START_MATCH });
export const inputMsg = (seq, input) => ({ type: MSG.INPUT, seq, input });
export const chatMsg = (text) => ({ type: MSG.CHAT, text });

// Server → Client
// version identifies the server's running code, so a page loaded from an
// older run can tell it's stale (see net.js).
export const welcome = (yourId, version) => ({ type: MSG.WELCOME, yourId, version });
export const lobbyState = (players, hostId, modeId, settings) => ({ type: MSG.LOBBY_STATE, players, hostId, modeId, settings });
export const matchStart = (stageId, fighters, yourId, modeId) => ({ type: MSG.MATCH_START, stageId, fighters, yourId, modeId });
export const snapshot = (tick, phase, fighters, events, extra = {}) =>
  ({ type: MSG.SNAPSHOT, tick, phase, fighters, events, ...extra });
export const matchEnd = (winnerId, standings, modeId) => ({ type: MSG.MATCH_END, winnerId, standings, modeId });
export const errorMsg = (message) => ({ type: MSG.ERROR, message });

export function encode(msg) {
  return JSON.stringify(msg);
}

// Returns null on malformed input rather than throwing — a bad client packet
// must never take down the server loop.
export function decode(raw) {
  try {
    const msg = JSON.parse(raw);
    return msg && typeof msg.type === 'string' ? msg : null;
  } catch {
    return null;
  }
}
