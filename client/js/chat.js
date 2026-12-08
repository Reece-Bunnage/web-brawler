import { CHAT_LIMIT, CHAT_HISTORY_LIMIT, CHAT_COOLDOWN_MS } from '/shared/chat.js';

// Kept outside #ui: ready/color broadcasts must not erase a draft or history.
export class ChatPanel {
  constructor({ onSend, onTyping }) {
    this.onSend = onSend;
    this.onTyping = onTyping;
    this.enabled = false;
    this.isOpen = false;
    this.lastSent = -Infinity;
    this.element = document.createElement('aside');
    this.element.className = 'chat';
    this.element.hidden = true;
    this.element.setAttribute('aria-label', 'Room chat');
    this.toggle = document.createElement('button');
    this.toggle.className = 'chat-toggle';
    this.toggle.textContent = 'Chat · Enter';
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.onclick = () => this.isOpen ? this.close() : this.open();
    this.log = document.createElement('div');
    this.log.className = 'chat-log';
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-live', 'polite');
    this.form = document.createElement('form');
    this.form.className = 'chat-form';
    this.form.hidden = true;
    this.input = document.createElement('input');
    this.input.maxLength = CHAT_LIMIT;
    this.input.placeholder = 'Say something…';
    this.input.setAttribute('aria-label', 'Chat message');
    this.input.autocomplete = 'off';
    const send = document.createElement('button');
    send.type = 'submit';send.textContent = 'Send';
    this.help = document.createElement('small');
    this.help.textContent = 'Enter sends · Esc cancels · 160 characters';
    this.form.append(this.input, send, this.help);
    this.form.onsubmit = e => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (text && performance.now() - this.lastSent < CHAT_COOLDOWN_MS) {
        this.help.textContent = 'Wait a moment before sending again.';return;
      }
      if (text) { this.onSend(text);this.lastSent = performance.now(); }
      this.close();
    };
    this.input.addEventListener('blur', () => {
      // Clicking Send moves focus before submit; close after that event.
      setTimeout(() => { if (!this.form.contains(document.activeElement)) this.close(false); }, 0);
    });
    this.element.append(this.toggle, this.log, this.form);
    document.body.appendChild(this.element);
    window.addEventListener('keydown', e => {
      if (!this.enabled) return;
      if (this.isOpen && e.key === 'Escape') {
        e.preventDefault();e.stopImmediatePropagation();this.close();return;
      }
      if (this.isOpen) return;
      if (e.key !== 'Enter' || e.repeat || e.isComposing
        || e.target.closest?.('input, textarea, select, button, [contenteditable="true"]')) return;
      e.preventDefault();e.stopImmediatePropagation();this.open();
    }, true);
    this.input.addEventListener('keydown', e => {
      if (e.isComposing && e.key === 'Enter') e.preventDefault();
      e.stopPropagation();
    });
    this.input.addEventListener('keyup', e => e.stopPropagation());
  }

  setEnabled(enabled) {
    this.enabled = enabled;this.element.hidden = !enabled;
    if (!enabled) { this.close();this.log.replaceChildren();this.lastSent = -Infinity; }
  }

  setInMatch(inMatch) { this.element.classList.toggle('in-match', inMatch); }

  open() {
    if (!this.enabled) return;
    this.isOpen = true;this.element.classList.add('is-open');
    this.form.hidden = false;this.toggle.setAttribute('aria-expanded', 'true');
    this.help.textContent = 'Enter sends · Esc cancels · 160 characters';
    this.onTyping(true);this.input.focus();this.log.scrollTop = this.log.scrollHeight;
  }

  close(clear = true) {
    this.isOpen = false;this.element.classList.remove('is-open');
    this.form.hidden = true;this.toggle.setAttribute('aria-expanded', 'false');
    if (clear) this.input.value = '';
    if (this.form.contains(document.activeElement)) document.activeElement.blur();
    this.onTyping(false);
  }

  addMessage(message) {
    if (!message || typeof message.text !== 'string') return;
    const atBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 24;
    const row = document.createElement('div');row.className = 'chat-message';
    const name = document.createElement('strong');
    name.textContent = message.name + ': ';
    if (/^#[0-9a-f]{6}$/i.test(message.color)) name.style.color = message.color;
    row.append(name, document.createTextNode(message.text));
    this.log.appendChild(row);
    while (this.log.children.length > CHAT_HISTORY_LIMIT) this.log.firstChild.remove();
    if (!this.isOpen || atBottom) this.log.scrollTop = this.log.scrollHeight;
  }

  setHistory(messages) {
    this.log.replaceChildren();
    for (const message of (messages ?? []).slice(-CHAT_HISTORY_LIMIT)) this.addMessage(message);
  }
}
