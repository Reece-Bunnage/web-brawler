// DOM menus: main menu, lobby, results. The in-match HUD is drawn on canvas
// by renderer.js; this file only handles out-of-match screens in #ui.

import { FIGHTER_COLORS, MAX_PLAYERS } from '/shared/constants.js';
import { MODES, MODE_IDS, getMode } from '/shared/modes.js';
import { PLAYER_COLORS, canFormTeams, colorFor, normalizeSettings, SABER_MAPS } from '/shared/lobby.js';
import { MASTER_CLASSES, masterClass } from '/shared/masterClasses.js';

const root = document.getElementById('ui');

export function clearUI() {
  root.innerHTML = '';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function panel(title) {
  clearUI();
  const box = el('div', 'panel');
  if (title) box.appendChild(el('h1', 'panel-title', title));
  root.appendChild(box);
  return box;
}

export function showMainMenu({ onLocal, onOnline }) {
  const box = panel('STICK FIGHT');
  const local = el('button', 'btn', 'Local (2P, one keyboard)');
  const online = el('button', 'btn', 'Online');
  local.onclick = onLocal;
  online.onclick = onOnline;
  box.append(local, online);
  box.appendChild(el('p', 'hint', 'P1: WASD · W/Space jump · F fire · Shift dash · Q throw · E block  —  P2: arrows · ↑ jump · . fire · / dash · , throw · ; block'));
  box.appendChild(el('p', 'hint', 'Online: WASD move, W/Space jump, mouse aims, click fires, Q throws. Hold 1 to emote; release to stop (local P2: NumPad 1). Saber Duel: hold right-click to block. Guns fall from the sky — grab them!'));
}

// Pick each mode from a card list; used by the local flow before a match.
export function showModeSelect({ onSelect, onBack }) {
  const box = panel('CHOOSE MODE');
  for (const id of MODE_IDS) {
    const mode = MODES[id];
    const card = el('button', 'mode-card');
    card.appendChild(el('strong', null, mode.name));
    card.appendChild(el('small', null, mode.description));
    card.onclick = () => onSelect(id);
    box.appendChild(card);
  }
  const back = el('button', 'btn', 'Back');
  back.onclick = onBack;
  box.appendChild(back);
}

// One standings line per mode family: rounds won, kills/deaths, or ladder rung.
export function showMasterClassSelect({ onStart, onBack }) {
  const box = panel('MASTER CLASSES');
  const picks = [];
  for (let i = 0; i < 2; i++) {
    const label = el('label', 'setting-row');label.appendChild(el('span', null, `Player ${i + 1}`));
    const select = el('select', 'mode-select');select.setAttribute('aria-label', `Player ${i + 1} class`);
    for (const cls of Object.values(MASTER_CLASSES)) {
      const option = el('option', null, `${cls.name} · ${cls.weapon}`);option.value = cls.id;select.appendChild(option);
    }
    select.value = 'sentinel';picks.push(select);label.appendChild(select);box.appendChild(label);
  }
  for (const cls of Object.values(MASTER_CLASSES)) box.appendChild(el('p', 'hint', `${cls.name}: ${cls.description}`));
  for (const cls of Object.values(MASTER_CLASSES)) box.appendChild(el('p', 'hint', `${cls.force.name}: ${cls.force.description} ${cls.force.cooldown / 60}s cooldown.`));
  box.appendChild(el('p', 'hint', 'Force powers: P1 R · P2 NumPad 0. Each class has 200 HP and eight throws.'));
  const start = el('button', 'btn btn-primary', 'Start Duel');start.onclick = () => onStart(picks.map(select => select.value));
  const back = el('button', 'btn', 'Back');back.onclick = onBack;box.append(start, back);
}

function standingLine(entry, mode) {
  if (mode.sled) return `${entry.trackName ? `${entry.trackName} (${entry.name})` : entry.name} — ${entry.mapScore === null ? 'No scored map' : `${(entry.mapScore / 100).toFixed(2)}s map average`} · ${entry.riderWins} best-rider award${entry.riderWins === 1 ? '' : 's'}`;
  if (mode.survival) return `${entry.name} — ${entry.kills} enemies defeated · ${entry.deaths} falls`;
  if (mode.winCondition === 'kills') {
    return `${entry.name} — ${entry.kills} kill${entry.kills === 1 ? '' : 's'} · ${entry.deaths} death${entry.deaths === 1 ? '' : 's'}`;
  }
  if (mode.winCondition === 'ladder') {
    return `${entry.name} — rung ${entry.ladderLevel + 1}/${mode.ladder.length}`;
  }
  return `${entry.name} — ${entry.roundWins} round${entry.roundWins === 1 ? '' : 's'}`;
}

export function showResults({ standings, modeId = 'saber', onRematch, onMenu, menuLabel = 'Main Menu' }) {
  const mode = getMode(modeId);
  const box = panel('RESULTS');
  if (mode.id !== 'classic') box.appendChild(el('p', 'hint', mode.name));
  if (mode.survival) box.appendChild(el('h2', null,
    standings.length && standings.every((entry) => entry.winner) ? 'TEAM VICTORY — FIVE WAVES CLEARED!' : 'THE TEAM FELL — TRY AGAIN'));
  const list = el('ol', 'standings');
  standings.forEach((entry) => {
    const li = el('li', null, `${standingLine(entry, mode)}${entry.winner ? '  🏆' : ''}`);
    li.style.color = entry.color || '#e8e8ec';
    list.appendChild(li);
  });
  box.appendChild(list);
  if (onRematch) {
    const rematch = el('button', 'btn btn-primary', 'Rematch');
    rematch.onclick = onRematch;
    box.appendChild(rematch);
  }
  const menu = el('button', 'btn', menuLabel);
  menu.onclick = onMenu;
  box.appendChild(menu);
}

export function showMessage(title, detail) {
  const box = panel(title);
  if (detail) box.appendChild(el('p', 'hint', detail));
}

// --- Online lobby -------------------------------------------------------------

export function showNamePrompt({ onSubmit }) {
  const box = panel('ONLINE');
  const input = el('input', 'name-input');
  input.placeholder = 'Your name';
  input.maxLength = 16;
  const join = el('button', 'btn btn-primary', 'Join');
  join.onclick = () => onSubmit(input.value.trim() || 'Player');
  input.onkeydown = (e) => { if (e.key === 'Enter') join.onclick(); e.stopPropagation(); };
  box.append(input, join);
  input.focus();
}

// Re-rendered from authoritative lobby state so everyone sees the same picks.
export function showLobby({ players, hostId, yourId, modeId = 'saber', settings,
  onReady, onStart, onModeChange, onSettingsChange, onColorChange, onClassChange }) {
  const previousPanel = root.querySelector('.lobby-panel');
  const scrollTop = previousPanel?.scrollTop ?? 0;
  const focusedControl = previousPanel?.contains(document.activeElement)
    ? document.activeElement.dataset.lobbyControl : null;
  const you = players.find((p) => p.id === yourId);
  const isHost = hostId === yourId;
  const box = panel('LOBBY');
  box.classList.add('lobby-panel');
  settings = normalizeSettings(settings);

  // Game mode: the host picks, everyone else sees the pick live.
  const modeRow = el('div', 'lobby-row');
  modeRow.appendChild(el('span', 'lobby-name', 'Mode'));
  if (isHost) {
    const select = el('select', 'mode-select');
    select.dataset.lobbyControl = 'mode';
    for (const id of MODE_IDS) {
      const opt = el('option', null, MODES[id].name);
      opt.value = id;
      if (id === modeId) opt.selected = true;
      select.appendChild(opt);
    }
    select.onchange = () => onModeChange?.(select.value);
    modeRow.appendChild(select);
  } else {
    modeRow.appendChild(el('span', 'lobby-status', getMode(modeId).name));
  }
  box.appendChild(modeRow);
  box.appendChild(el('p', 'hint', getMode(modeId).description));

  if (getMode(modeId).saberThrow) {
    const section = el('div', 'lobby-settings');
    section.appendChild(el('h2', null, 'Saber settings'));
    const choices = [
      ['roundWins', 'Match length', [[5, 'First to 5'], [10, 'First to 10']]],
      ['teams', 'Rounds', [['mixed', 'Mixed: solo + team rounds'], ['off', 'Free-for-all only'], ['always', 'Light vs Dark every round']]],
      ['map', 'Arena', [['random', getMode(modeId).rounds ? 'Rotate arenas' : 'Random arena'], ...SABER_MAPS.map(l => [l.id, l.name])]],
    ];
    for (const [key, title, options] of choices) {
      if (key === 'teams' && !getMode(modeId).teamEvent) continue;
      if (key === 'roundWins' && !getMode(modeId).rounds) continue;
      const label = el('label', 'setting-row');
      label.appendChild(el('span', null, title));
      const select = el('select', 'mode-select');
      select.dataset.lobbyControl = key;
      select.setAttribute('aria-label', title);
      select.disabled = !isHost;
      for (const [value, text] of options) {
        const option = el('option', null, text);option.value = value;
        option.selected = String(settings[key]) === String(value);select.appendChild(option);
      }
      select.onchange = () => onSettingsChange?.({ ...settings, [key]: key === 'roundWins' ? Number(select.value) : select.value });
      label.appendChild(select);section.appendChild(label);
    }
    section.appendChild(el('p', 'hint', 'Rule changes reset everyone’s ready check. Color changes only unready the player changing color.'));
    box.appendChild(section);
  }

  if (getMode(modeId).allMasters) {
    const label = el('label', 'setting-row');label.appendChild(el('span', null, 'Your class'));
    const select = el('select', 'mode-select');select.dataset.lobbyControl = 'class';
    select.setAttribute('aria-label', 'Your class');
    for (const cls of Object.values(MASTER_CLASSES)) {
      const option = el('option', null, `${cls.name} · ${cls.weapon}`);option.value = cls.id;
      option.selected = masterClass(you?.classId).id === cls.id;select.appendChild(option);
    }
    select.onchange = () => onClassChange?.(select.value);label.appendChild(select);box.appendChild(label);
    const cls = masterClass(you?.classId);
    box.appendChild(el('p', 'hint', `${cls.description} Both players can choose the same class.`));
    box.appendChild(el('p', 'hint', `R · ${cls.force.name}: ${cls.force.description} ${cls.force.cooldown / 60}s cooldown. Taking a hit interrupts the wind-up.`));
  }
  const picker = el('div', 'color-picker');
  picker.appendChild(el('h2', null, 'Choose your color'));
  const groups = el('div', 'color-groups');
  const labels = { light: 'Light Side', dark: 'Dark Side' };
  for (const side of Object.keys(labels)) {
    const group = el('fieldset', 'color-group');
    const count = players.filter(p => colorFor(p.colorId)?.side === side).length;
    group.appendChild(el('legend', null, `${labels[side]} · ${count} player${count === 1 ? '' : 's'}`));
    const colors = el('div', 'color-options');
    for (const color of PLAYER_COLORS.filter(c => c.side === side)) {
      const owner = players.find(p => p.colorId === color.id);
      const selected = you?.colorId === color.id;
      const button = el('button', 'color-option');
      button.dataset.lobbyControl = 'color-' + color.id;
      button.style.setProperty('--swatch', color.color);
      button.setAttribute('aria-label', `${color.name}, ${labels[side]}${owner && !selected ? ', taken by ' + owner.name : ''}`);
      button.setAttribute('aria-pressed', String(selected));
      button.disabled = Boolean(owner && !selected);
      button.appendChild(el('span', 'color-swatch', selected ? '✓' : ''));
      button.appendChild(el('span', null, color.name));
      button.appendChild(el('small', null, selected ? 'You' : owner ? 'Taken' : 'Available'));
      button.onclick = () => { if (!selected) onColorChange?.(color.id); };
      colors.appendChild(button);
    }
    group.appendChild(colors);groups.appendChild(group);
  }
  picker.appendChild(groups);
  if (getMode(modeId).juggernaut) picker.appendChild(el('p', 'hint', 'Colors are cosmetic. The Jedi role rotates fairly each round, regardless of your color side.'));
  else if (modeId === 'quickdraw') picker.appendChild(el('p', 'hint', 'Your color identifies your cowboy and bullet tracers. Every cowboy fights for themselves.'));
  else if (!getMode(modeId).allMasters) picker.appendChild(el('p', 'hint', 'Your color sets your fighter, saber and team side. Purple fights for Light; Yellow fights for Dark.'));
  box.appendChild(picker);
  const bothSides = canFormTeams(players);
  if (modeId === 'saber' && settings.teams !== 'off') box.appendChild(el('p', 'hint',
    bothSides ? 'Mixed teams start at 3 players. With an odd player count, the smaller side gets a Master.'
      : settings.teams === 'always' ? 'Choose at least one color from each side to start a team match.'
        : 'Choose colors from both sides for team rounds.'));

  const list = el('div', 'lobby-list');
  players.forEach((p, i) => {
    const color = colorFor(p.colorId)?.color ?? FIGHTER_COLORS[i % FIGHTER_COLORS.length];
    const row = el('div', 'lobby-row');
    const name = el('span', 'lobby-name',
      `${p.name}${p.id === hostId ? ' (host)' : ''}${p.id === yourId ? ' — you' : ''}`);
    if (getMode(modeId).allMasters) name.textContent += ` · ${masterClass(p.classId).name}`;
    name.style.color = color;
    row.appendChild(name);
    const side = colorFor(p.colorId)?.side;
    row.appendChild(el('span', 'lobby-status', `${side ? labels[side] + ' · ' : ''}${p.ready ? 'READY' : 'waiting…'}`));
    list.appendChild(row);
  });
  box.appendChild(list);

  const ready = el('button', 'btn', you?.ready ? 'Unready' : 'Ready');
  ready.dataset.lobbyControl = 'ready';
  ready.onclick = () => onReady(!you.ready);
  box.appendChild(ready);

  if (isHost) {
    const start = el('button', 'btn btn-primary', 'Start Match');
    start.dataset.lobbyControl = 'start';
    const minimum = getMode(modeId).minPlayers ?? 2;
    start.disabled = players.length > (getMode(modeId).maxPlayers ?? Infinity) || !(players.length >= minimum && players.every((p) => p.ready))
      || (modeId === 'saber' && settings.teams === 'always' && !bothSides);
    start.onclick = onStart;
    box.appendChild(start);
    if (start.disabled) box.appendChild(el('p', 'hint', `Needs ${minimum}–${MAX_PLAYERS} players, all ready.`));
  } else {
    box.appendChild(el('p', 'hint', 'Waiting for the host to start…'));
  }
  if (focusedControl) {
    const control = [...box.querySelectorAll('[data-lobby-control]')]
      .find(node => node.dataset.lobbyControl === focusedControl);
    if (control && !control.disabled) control.focus({ preventScroll: true });
  }
  box.scrollTop = scrollTop;
}
