// ── Шишка v2: фильтрация и группировка библиотеки по тегам ───────────────
// Чистые функции для экрана библиотеки. Используются эффективные теги
// (userTags > autoTags), поэтому ручные правки видны сразу.
// Группировка не дублирует данные: композиция с несколькими тегами показывается
// в каждой из своих групп, но общий счётчик считаем по уникальным id.

import { effectiveTags } from './tags.js';
import { MOODS } from './moods.js';

/** Треки, у которых эффективный тег tagId установлен (null → все). */
export function filterByTag(tracks, tagId) {
  if (!tagId) return [...tracks];
  return tracks.filter(t => effectiveTags(t).some(x => x.id === tagId));
}

/**
 * Группы по тегам в алфавитном порядке (MOODS уже отсортирован).
 * Пустые группы не показываем. Элементы внутри группы — в исходном порядке.
 * @returns {{tagId:string, label:string, emoji:string, items:object[]}[]}
 */
export function groupByTag(tracks) {
  return MOODS.map(m => ({
    tagId: m.tagId,
    label: m.label,
    emoji: m.emoji,
    items: tracks.filter(t => effectiveTags(t).some(x => x.id === m.tagId)),
  })).filter(g => g.items.length > 0);
}

/** Уникальное число композиций (для общего счётчика, без дублей). */
export function uniqueCount(tracks) {
  return new Set(tracks.map(t => t.id)).size;
}
