// ── Шишка v2: настроения интерфейса ──────────────────────────────────────
// Внутренние id тегов (tags.js) НЕ меняются: автотегирование, подборки,
// рейтинг, история и данные v1 остаются совместимыми. Это только карта
// отображения — 8 настроений в алфавитном порядке (включая «Меланхоличное»).

import { TAG_BY_ID, effectiveTags } from './tags.js';

// Уже отсортировано по-русски: Б, В, Г, Д, М, Н, Фа, Фо
export const MOODS = [
  { tagId: 'energetic',   label: 'Боевое',         emoji: '⚡' },
  { tagId: 'happy',       label: 'Весёлое',        emoji: '☀️' },
  { tagId: 'sad',         label: 'Грустное',       emoji: '🌧' },
  { tagId: 'motivating',  label: 'Динамичное',     emoji: '🚀' },
  { tagId: 'melancholic', label: 'Меланхоличное',  emoji: '🍂' },
  { tagId: 'calm',        label: 'Нейтральное',    emoji: '🌙' },
  { tagId: 'thoughtful',  label: 'Фантастическое', emoji: '🧩' },
  { tagId: 'background',  label: 'Фоновое',        emoji: '🫧' },
];

const BY_TAG = new Map(MOODS.map(m => [m.tagId, m]));

export function moodByTag(tagId) { return BY_TAG.get(tagId) || null; }

/** Название тега в лексиконе v2 (запасной вариант — название v1). */
export function tagLabel(tagId) {
  const m = BY_TAG.get(tagId);
  if (m) return m.label;
  return TAG_BY_ID[tagId] ? TAG_BY_ID[tagId].label : tagId;
}

/** Чипы тегов трека (user > auto) с названиями v2. */
export function fmtTagsHtml(track) {
  return effectiveTags(track).map(t => {
    const mood = moodByTag(t.id);
    const cls = t.source === 'user' ? 'mini-tag user' : 'mini-tag auto';
    const emoji = mood ? `<span class="emoji">${mood.emoji}</span>` : '';
    return `<span class="${cls}">${emoji}${tagLabel(t.id)}</span>`;
  }).join('');
}
