// ── Шишка v2: сортировка готовой подборки (только порядок, не состав) ────
// Исходный алгоритм рекомендаций (generatePlaylist) не меняется: он даёт
// session.playlistIds. Режим 'mood' возвращает этот порядок как есть —
// по умолчанию включено «соответствие выбранному настроению», не случайность.
// Популярность считается по реальной истории (history.plays), а не по шишкам.

export const PLAYLIST_SORTS = [
  { id: 'mood',         label: 'По соответствию настроению' },
  { id: 'title',        label: 'По алфавиту' },
  { id: 'popular',      label: 'Сначала популярные' },
  { id: 'unpopular',    label: 'Сначала непопулярные' },
  { id: 'duration-asc', label: 'По длительности: сначала короткие' },
  { id: 'duration-desc', label: 'По длительности: сначала длинные' },
];

export const DEFAULT_PLAYLIST_SORT = 'mood';

/**
 * Возвращает новый массив id в порядке отображения. Состав не меняется.
 * При равных значениях сохраняется исходный порядок подборки (стабильность).
 * @param {string[]} ids исходный порядок (session.playlistIds)
 * @param {object} tracksById store.state.tracks
 * @param {string} mode один из PLAYLIST_SORTS.id
 * @returns {string[]}
 */
export function sortPlaylistIds(ids, tracksById, mode) {
  const arr = [...ids];
  if (mode === DEFAULT_PLAYLIST_SORT) return arr; // исходный порядок рекомендаций

  const originalPos = new Map(ids.map((id, i) => [id, i]));
  const byOriginal = (a, b) => originalPos.get(a) - originalPos.get(b);
  const playsOf = (id) => (tracksById[id] && tracksById[id].history && tracksById[id].history.plays) || 0;
  const durOf = (id) => (tracksById[id] && tracksById[id].durationSec) || 0;
  const titleOf = (id) => String((tracksById[id] && tracksById[id].title) || '');

  switch (mode) {
    case 'title':
      arr.sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'ru') || byOriginal(a, b));
      break;
    case 'popular':
      arr.sort((a, b) => playsOf(b) - playsOf(a) || byOriginal(a, b));
      break;
    case 'unpopular':
      arr.sort((a, b) => playsOf(a) - playsOf(b) || byOriginal(a, b));
      break;
    case 'duration-asc':
      arr.sort((a, b) => durOf(a) - durOf(b) || byOriginal(a, b));
      break;
    case 'duration-desc':
      arr.sort((a, b) => durOf(b) - durOf(a) || byOriginal(a, b));
      break;
    default:
      return arr;
  }
  return arr;
}
