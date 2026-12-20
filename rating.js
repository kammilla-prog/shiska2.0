// ── Шишка v2: рейтинг прослушиваний 1..5 «шишек» (DESIGN.md D5, v1) ──────
// Формула та же, что в v1 (и в Android): ключевой фактор — удержание,
// перемотка объём не увеличивает.
//
//   listened  — суммарная доля реально прослушанного (в «прослушанных
//               треках-эквивалентах»; за один запуск максимум 1)
//   retention = listened / plays        — среднее удержание на запуск, 0..1
//   raw = listened + 0.5 × дослушивания − 0.5 × пропуски
//   rating = 1 + round(4 × (raw − min) / (max − min))   — нормирование по библиотеке
//
// Самая слушаемая — 5, самая непрослушиваемая — 1; без запусков рейтинга нет.
// Для историй без удержания (старые данные) listened оценивается по счётчикам.

/** Оценка удержания для старых историй без поля listened. */
export function estimateListened(h) {
  const plays = h.plays || 0, completions = h.completions || 0, skips = h.skips || 0;
  const partials = Math.max(0, plays - completions - skips);
  return Math.round((0.95 * completions + 0.6 * partials + 0.1 * skips) * 1000) / 1000;
}

/**
 * Считает рейтинги всех треков библиотеки.
 * @returns {Map<string, {raw:number, rating:number|null}>}
 */
export function computeRatings(tracksById, order) {
  const map = new Map();
  const raws = [];
  for (const id of order) {
    const t = tracksById[id];
    if (!t) continue;
    const h = t.history || { plays: 0, skips: 0, completions: 0 };
    const plays = h.plays || 0;
    const listened = typeof h.listened === 'number' ? h.listened : estimateListened(h);
    const raw = listened + 0.5 * (h.completions || 0) - 0.5 * (h.skips || 0);
    const rated = plays > 0;
    map.set(id, { raw, rating: rated ? raw : null }); // временно raw, ниже заменим
    if (rated) raws.push(raw);
  }
  if (raws.length > 0) {
    const max = Math.max(...raws);
    const min = Math.min(...raws);
    for (const r of map.values()) {
      if (r.rating === null) continue;
      r.rating = (max === min) ? 3 : 1 + Math.round(4 * (r.raw - min) / (max - min));
      r.rating = Math.max(1, Math.min(5, r.rating));
    }
  }
  return map;
}

const playsOf = (t) => (t.history && t.history.plays) || 0;

/**
 * Сортировка библиотеки.
 * @param {'rating'|'plays'|'added'|'title'} sortBy
 *   plays — по частоте прослушивания (число запусков), по убыванию.
 */
export function sortTracks(tracks, order, sortBy, ratings) {
  const arr = [...tracks];
  const posInOrder = (t) => order.indexOf(t.id);
  switch (sortBy) {
    case 'rating':
      arr.sort((a, b) => {
        const ra = ratings.get(a.id), rb = ratings.get(b.id);
        const va = ra && ra.rating != null ? ra.rating * 1000 + ra.raw : -1;
        const vb = rb && rb.rating != null ? rb.rating * 1000 + rb.raw : -1;
        return vb - va || posInOrder(a) - posInOrder(b);
      });
      break;
    case 'plays':
      arr.sort((a, b) => playsOf(b) - playsOf(a)
        || String(a.title).localeCompare(String(b.title), 'ru'));
      break;
    case 'title':
      arr.sort((a, b) => String(a.title).localeCompare(String(b.title), 'ru'));
      break;
    case 'added':
    default:
      arr.sort((a, b) => posInOrder(a) - posInOrder(b));
  }
  return arr;
}

// ── Иконка «шишка» (viewBox 24×24): тело-капля + чешуйки + черенок ───────

const CONE_BODY = 'M12 3.4 C15.9 5.7 17.7 9.2 17.7 12.7 C17.7 17 15.2 20.3 12 21.4 C8.8 20.3 6.3 17 6.3 12.7 C6.3 9.2 8.1 5.7 12 3.4 Z';
const CONE_SCALES = [
  'M8.6 9.6 Q12 12 15.4 9.6',
  'M7.7 13.2 Q12 15.8 16.3 13.2',
  'M9 16.6 Q12 18.7 15 16.6',
];
const CONE_STEM = 'M12 3.4 L12 1.4';

function coneSvg(filled) {
  if (filled) {
    const detail = 'stroke="#201507" stroke-width="1.6" stroke-linecap="round" fill="none"';
    return `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="${CONE_BODY}" fill="var(--accent)"/>
      <path d="${CONE_SCALES.join(' ')}" ${detail}/>
      <path d="${CONE_STEM}" stroke="#201507" stroke-width="1.6" stroke-linecap="round"/>
    </svg>`;
  }
  const detail = 'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"';
  return `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="${CONE_BODY}" ${detail}/>
    <path d="${CONE_SCALES.join(' ')}" ${detail}/>
    <path d="${CONE_STEM}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`;
}

/** Ряд из 5 шишек: rating 1..5 или null (без истории). */
export function conesHtml(rating, big = false) {
  const cls = big ? 'cones big' : 'cones';
  const n = rating == null ? 0 : Math.max(0, Math.min(5, rating));
  let svg = '';
  for (let i = 0; i < 5; i++) svg += coneSvg(i < n);
  const title = rating == null
    ? 'Рейтинг: нет прослушиваний'
    : `Рейтинг: ${rating} из 5 шишек`;
  return `<span class="${cls}" title="${title}">${svg}</span>`;
}
