// Lobby/session state (instructions §10 Phase 9). One room per server for v1;
// all state is instance-scoped so multiple rooms could be constructed later.

import { MSG, decode, encode, welcome, lobbyState, errorMsg } from '../shared/protocol.js';
import { MODE_IDS, getMode } from '../shared/modes.js';
import { GameServer } from './gameServer.js';
import { SledServer } from './sledServer.js';
import { MAX_PLAYERS } from '../shared/constants.js';
import { PLAYER_COLORS, canFormTeams, colorFor, normalizeSettings } from '../shared/lobby.js';
import { cleanChatText, CHAT_COOLDOWN_MS, CHAT_HISTORY_LIMIT } from '../shared/chat.js';
import { MASTER_CLASSES } from '../shared/masterClasses.js';

export class Room {
  constructor({ version = null } = {}) {
    this.version = version;     // sent in WELCOME so stale pages can reload
    this.players = new Map();   // playerId → { id, name, characterId, ready, socket }
    this.bySocket = new Map();  // socket → playerId
    this.hostId = null;
    this.nextPlayerNum = 1;
    this.modeId = 'saber';      // host-selected game mode for the next match
    this.settings = normalizeSettings();
    this.game = null;           // GameServer while a match is running
    this.chatHistory = [];
    this.nextChatId = 1;
  }

  addConnection(socket) {
    socket.on('message', (raw) => this.handleMessage(socket, raw));
    socket.on('close', () => this.handleDisconnect(socket));
    socket.on('error', () => socket.close());
  }

  handleMessage(socket, raw) {
    const msg = decode(raw);
    if (!msg) return;

    if (msg.type === MSG.JOIN) {
      this.handleJoin(socket, msg);
      return;
    }

    const player = this.players.get(this.bySocket.get(socket));
    if (!player) return; // must JOIN first

    switch (msg.type) {
      case MSG.CHAT: {
        const text = cleanChatText(msg.text);
        const now = performance.now();
        if (!text || now - (player.lastChatAt ?? -Infinity) < CHAT_COOLDOWN_MS) break;
        player.lastChatAt = now;
        const message = { id: this.nextChatId++, playerId: player.id, name: player.name,
          color: colorFor(player.colorId).color, text };
        this.chatHistory.push(message);
        if (this.chatHistory.length > CHAT_HISTORY_LIMIT) this.chatHistory.shift();
        this.broadcast({ type: MSG.CHAT, message });
        break;
      }
      case MSG.READY:
        if (!this.game) {
          player.ready = Boolean(msg.ready);
          this.broadcastLobby();
        }
        break;
      case MSG.SET_MODE:
        if (player.id === this.hostId && !this.game && MODE_IDS.includes(msg.modeId) && msg.modeId !== this.modeId) {
          this.modeId = msg.modeId;
          for (const p of this.players.values()) p.ready = false;
          this.broadcastLobby();
        }
        break;
      case MSG.SET_SETTINGS:
        if (player.id === this.hostId && !this.game && getMode(this.modeId).saberThrow) {
          const settings = normalizeSettings({ ...this.settings, ...msg.settings });
          if (JSON.stringify(settings) === JSON.stringify(this.settings)) break;
          this.settings = settings;
          for (const p of this.players.values()) p.ready = false;
          this.broadcastLobby();
        }
        break;
      case MSG.SELECT_COLOR:
        if (!this.game && colorFor(msg.colorId)) {
          if (player.colorId === msg.colorId) break;
          if ([...this.players.values()].some(p => p.id !== player.id && p.colorId === msg.colorId)) {
            this.sendTo(player.id, errorMsg('That color is already taken.'));
            break;
          }
          player.colorId = msg.colorId;
          player.ready = false;
          this.broadcastLobby();
        }
        break;
      case MSG.SELECT_CLASS:
        if (!this.game && this.modeId === 'master' && typeof msg.classId === 'string' && MASTER_CLASSES[msg.classId]
          && Object.hasOwn(MASTER_CLASSES, msg.classId) && player.classId !== msg.classId) {
          player.classId = msg.classId;
          player.ready = false;
          this.broadcastLobby();
        }
        break;
      case MSG.START_MATCH:
        this.handleStartMatch(player);
        break;
      case MSG.INPUT:
        this.game?.receiveInput(player.id, msg.seq, msg.input);
        break;
      case 'SLED_ACTION':
        this.game?.receiveAction?.(player.id, msg);
        break;
    }
  }

  handleJoin(socket, msg) {
    if (this.bySocket.has(socket)) return;
    if (this.players.size >= MAX_PLAYERS) {
      socket.send(encode(errorMsg(`Room is full (${MAX_PLAYERS} players max).`)));
      socket.close();
      return;
    }
    if (this.game) {
      socket.send(encode(errorMsg('A match is already in progress.')));
      socket.close();
      return;
    }

    const id = `player${this.nextPlayerNum++}`;
    const name = String(msg.name || '').slice(0, 16).trim() || id;
    const colorId = PLAYER_COLORS.find(c => ![...this.players.values()].some(p => p.colorId === c.id)).id;
    this.players.set(id, { id, name, colorId, classId: 'sentinel', ready: false, socket });
    this.bySocket.set(socket, id);
    if (!this.hostId) this.hostId = id; // first joiner hosts

    socket.send(encode(welcome(id, this.version)));
    socket.send(encode({ type: MSG.CHAT_HISTORY, messages: this.chatHistory }));
    this.broadcastLobby();
    console.log(`[room] ${name} joined as ${id} (${this.players.size} players)`);
  }

  handleStartMatch(player) {
    if (player.id !== this.hostId) {
      this.sendTo(player.id, errorMsg('Only the host can start the match.'));
      return;
    }
    if (this.game) return;
    const players = [...this.players.values()];
    const minimum = getMode(this.modeId).minPlayers ?? 2;
    const maximum = getMode(this.modeId).maxPlayers ?? MAX_PLAYERS;
    if (players.length > maximum) {
      this.sendTo(player.id, errorMsg('Master Duel requires exactly two players.'));
      return;
    }
    if (players.length < minimum || !players.every((p) => p.ready)) {
      this.sendTo(player.id, errorMsg(`Need ${minimum}–${maximum} players, everyone ready.`));
      return;
    }

    if (this.modeId === 'saber' && this.settings.teams === 'always'
      && !canFormTeams(players)) {
      this.sendTo(player.id, errorMsg('Team matches need at least one player on each side. Choose colors from both sides.'));
      return;
    }
    const MatchServer = this.modeId === 'sled' ? SledServer : GameServer;
    this.game = new MatchServer(this, players.map((p) => ({
      id: p.id,
      name: p.name,
      colorId: p.colorId,
      classId: p.classId,
    })), this.modeId, this.settings);
    this.game.start();
    console.log(`[room] ${this.modeId} match started with ${players.length} players`);
  }

  // Called by GameServer when the match finishes; back to the lobby.
  onMatchOver() {
    this.game = null;
    for (const p of this.players.values()) p.ready = false;
    this.broadcastLobby();
  }

  handleDisconnect(socket) {
    const id = this.bySocket.get(socket);
    if (!id) return;
    this.bySocket.delete(socket);
    const player = this.players.get(id);
    this.players.delete(id);
    console.log(`[room] ${player?.name ?? id} disconnected`);

    if (this.hostId === id) {
      this.hostId = this.players.keys().next().value ?? null; // promote next joiner
    }
    if (this.players.size === 0 && this.game) {
      // Everyone left mid-match: stop the loop instead of simulating for nobody.
      this.game.stop();
      this.game = null;
    } else {
      this.game?.removePlayer(id);
    }
    this.broadcastLobby();
  }

  broadcastLobby() {
    const players = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      ready: p.ready,
      colorId: p.colorId,
      classId: p.classId,
    }));
    this.broadcast(lobbyState(players, this.hostId, this.modeId, this.settings));
  }

  sendTo(playerId, msg) {
    const player = this.players.get(playerId);
    if (player && player.socket.readyState === player.socket.OPEN) {
      player.socket.send(encode(msg));
    }
  }

  broadcast(msg) {
    const raw = encode(msg);
    for (const p of this.players.values()) {
      if (p.socket.readyState === p.socket.OPEN) p.socket.send(raw);
    }
  }
}
