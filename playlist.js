// ── Шишка: генерация подборки по настроению (DESIGN.md D4) ───────────────
// Текущее настроение T, желаемое D (необязательно). Взвешенный shuffle по
// «близости» трека к тегу + ограничение интервала между повторами трека.

import { effectiveTags } from './tags.js';

/**
 * @param {Array<object>} tracks треки библиотеки
 * @param {string} currentTag id тега «сейчас»
 * @param {string|null} desiredTag id тега «хочу прийти к»
 * @param {number} gap минимальное число других треков между повторами (настройка)
 * @returns {{items:string[], usedFallback:boolean}} id треков по порядку
 */
export function generatePlaylist(tracks, currentTag, desiredTag, gap) {
  const fit = (t, tag) => {
    const et = effectiveTags(t);
    const hit = et.find(x => x.id === tag);
    let score = hit ? (hit.conf != null ? hit.conf : 0.8) : 0;
    // Ручной тег чуть весомее: человек знает лучше автотега (D5)
    if (hit && hit.source === 'user') score = Math.max(score, 0.85);
    // Лёгкий бонус привязанности из истории (D5), не решающий
    const aff = (t.affinity && t.affinity[tag]) || 0;
    score += clamp(aff * 0.03, 0, 0.15);
    return score;
  };

  const poolOf = (tag) => tracks.filter(t => fit(t, tag) > 0);

  if (!desiredTag || desiredTag === currentTag) {
    const pool = poolOf(currentTag);
    const usedFallback = pool.length === 0;
    const src = usedFallback ? tracks : pool;
    const weights = usedFallback
      ? src.map(() => 1)
      : src.map(t => 0.2 + fit(t, currentTag));
    const items = weightedShuffle(src.map(t => t.id), weights);
    return { items: enforceGap(items, gap), usedFallback };
  }

  // Переход T → D: примерно 1/3 из T, остальное из D; сначала ближе к T.
  const poolT = poolOf(currentTag);
  if (poolT.length === 0 && poolOf(desiredTag).length === 0) {
    return { items: enforceGap(shuffleIds(tracks.map(t => t.id)), gap), usedFallback: true };
  }

  const total = Math.min(30, Math.max(poolT.length + poolOf(desiredTag).length, 4));
  const nT = Math.max(poolT.length > 0 ? 1 : 0, Math.round(total / 3));
  const partT = weightedShuffle(
    poolT.map(t => t.id),
    poolT.map(t => 0.2 + fit(t, currentTag)),
  ).slice(0, Math.min(nT, poolT.length));

  // Трек из partT уже выбран — второй раз в подборке ему не место (у трека
  // могут быть оба тега сразу).
  const taken = new Set(partT);
  const poolD = poolOf(desiredTag).filter(t => !taken.has(t.id));
  const partD = weightedShuffle(
    poolD.map(t => t.id),
    poolD.map(t => 0.2 + fit(t, desiredTag)),
  ).slice(0, total - partT.length);

  // Плавный переход: треки T распределены по первым ~60% позиций.
  const items = blend(partT, partD);
  return { items: enforceGap(items, gap), usedFallback: false };
}

/** Раскладывает partA по первым 2/3 позиций, partB — остальное. */
function blend(partA, partB) {
  if (partA.length === 0) return [...partB];
  if (partB.length === 0) return [...partA];
  const out = new Array(partA.length + partB.length).fill(null);
  const zone = Math.max(1, Math.round(out.length * 0.6));
  const slotsA = Math.min(partA.length, zone);
  // равномерно по зоне
  for (let i = 0; i < slotsA; i++) {
    const pos = Math.min(zone - 1, Math.round((i * zone) / slotsA));
    let p = pos;
    while (out[p] !== null) p = (p + 1) % zone;
    out[p] = partA[i];
  }
  let j = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === null) out[i] = partB[j++];
  }
  return out;
}

/** Взвешенное перемешивание без повторений (вес — вероятность быть раньше). */
function weightedShuffle(ids, weights) {
  const pool = ids.map((id, i) => ({ id, w: Math.max(weights[i], 0.01) }));
  const out = [];
  while (pool.length > 0) {
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = Math.random() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].w;
      if (r <= 0) { idx = i; break; }
    }
    out.push(pool[idx].id);
    pool.splice(idx, 1);
  }
  return out;
}

function shuffleIds(ids) {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Стремится держать между повторами одного трека не меньше `gap` других. */
function enforceGap(items, gap) {
  if (items.length < 2) return items;
  const effGap = Math.min(gap, Math.max(0, Math.floor(items.length / 2)));
  if (effGap < 1) return items;
  const lastPos = new Map();
  const out = [...items];
  for (let i = 0; i < out.length; i++) {
    const id = out[i];
    const prev = lastPos.get(id);
    if (prev !== undefined && i - prev - 1 < effGap) {
      // ищем первый подходящий обмен дальше по списку
      let swapped = false;
      for (let j = i + effGap - (i - prev - 1); j < out.length; j++) {
        const cand = out[j];
        const candPrev = lastPos.get(cand);
        if ((candPrev === undefined || i - candPrev - 1 >= effGap) && cand !== id) {
          [out[i], out[j]] = [out[j], out[i]];
          lastPos.set(cand, i);
          swapped = true;
          break;
        }
      }
      if (!swapped) { /* пул мал — допускаем нарушение */ lastPos.set(id, i); continue; }
    }
    lastPos.set(id, i);
  }
  return out;
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
