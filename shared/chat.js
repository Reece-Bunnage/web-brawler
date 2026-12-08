export const CHAT_LIMIT = 160;
export const CHAT_HISTORY_LIMIT = 40;
export const CHAT_COOLDOWN_MS = 500;

export function cleanChatText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_LIMIT);
}
