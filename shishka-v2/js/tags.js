// ── Шишка: набор тегов и автотегирование (DESIGN.md, D2–D3) ──────────────
// Единственный источник истины по тегам. Меняется в одном месте.

export const TAGS = [
  { id: 'energetic',    label: 'Энергичная',    emoji: '⚡' },
  { id: 'calm',         label: 'Спокойная',     emoji: '🌙' },
  { id: 'happy',        label: 'Весёлая',       emoji: '☀️' },
  { id: 'sad',          label: 'Грустная',      emoji: '🌧' },
  { id: 'melancholic',  label: 'Меланхоличная', emoji: '🍂' },
  { id: 'motivating',   label: 'Мотивирующая',  emoji: '🚀' },
  { id: 'thoughtful',   label: 'Задумчивая',    emoji: '🧩' },
  { id: 'background',   label: 'Фоновая',       emoji: '🫧' },
];

export const TAG_BY_ID = Object.fromEntries(TAGS.map(t => [t.id, t]));

// Ключевые слова (жанр + название/исполнитель, нижний регистр, ru+en).
// Русские названия жанров из ID3 («Электроника», «Хип-хоп», «Шансон»…)
// учтены, чтобы автотеги работали без англоязычных жанров.
const KEYWORDS = {
  energetic:   ['dance', 'edm', 'house', 'techno', 'trance', 'electro', 'drum', 'dnb', 'rock', 'metal', 'punk', 'hip', 'rap', 'phonk', 'танц', 'рок', 'метал', 'рэп', 'хип', 'электрон', 'дэнс', 'рейв', 'рэйв', 'днб', 'хардстайл', 'альтернатив'],
  calm:        ['ambient', 'chill', 'lounge', 'classical', 'piano', 'acoustic', 'new age', 'newage', 'sleep', 'эмбиент', 'классик', 'пиан', 'спокой', 'расслаб', 'релакс', 'медитац', 'тих'],
  happy:       ['pop', 'disco', 'funk', 'happy', 'ska', 'reggae', 'поп', 'диско', 'весёл', 'весел', 'праздник', 'регги', 'позитив', 'хит'],
  sad:         ['sad', 'blues', 'ballad', 'emo', 'sorrow', 'груст', 'печал', 'баллад', 'лирика', 'душевн'],
  melancholic: ['melanchol', 'indie', 'folk', 'post', 'меланхол', 'дума', 'осенн', 'тоска', 'шансон', 'дожд'],
  motivating:  ['workout', 'motiv', 'sport', 'epic', 'run', 'battle', 'мотив', 'спорт', 'подъём', 'подъем', 'побед', 'трениров', 'драйв', 'фитнес'],
  thoughtful:  ['jazz', 'downtempo', 'trip', 'instrumental', 'инструмент', 'джаз', 'размышл', 'саундтрек', 'киномузыка'],
  background:  ['lofi', 'lo-fi', 'study', 'bossa', 'easy', 'muzak', 'sleep', 'фонов', 'учёб', 'учеб', 'концентрац'],
};

// Нормализация аудиопризнаков в 0..1. Пороги подобраны на типичной музыке,
// это эвристика v0 (DESIGN.md D3) — править только здесь.
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const normRms = (rms) => clamp01((Math.log10(Math.max(rms, 1e-5)) + 1.9) / 1.2);
const normZcr = (zcr) => clamp01((zcr - 0.02) / 0.22);
const normBpm = (bpm) => clamp01((bpm - 70) / 100);

/**
 * Автотегирование: баллы по 8 тегам из метаданных и аудиопризнаков.
 * @param {{genre?:string, bpm?:number|null, title?:string, artist?:string}} meta
 * @param {object|null} f аудиопризнаки из analyzer.js (может отсутствовать)
 * @returns {Array<{id:string, conf:number}>} отсортировано по убыванию, топ-1..3
 */
export function scoreTags(meta, f) {
  // 1) Баллы из текстовых метаданных: сколько ключевых слов совпало.
  const text = [meta.genre, meta.title, meta.artist].filter(Boolean).join(' ').toLowerCase();
  const metaScore = {};
  for (const t of TAGS) {
    let hits = 0;
    for (const kw of KEYWORDS[t.id]) if (text.includes(kw)) hits++;
    metaScore[t.id] = hits > 0 ? Math.min(1, 0.45 + hits * 0.2) : 0;
  }

  // Если аудио не разобрано — работаем только по метаданным.
  if (!f) {
    let best = TAGS.map(t => ({ id: t.id, s: metaScore[t.id] })).sort((a, b) => b.s - a.s);
    if (best[0].s === 0) best = [{ id: 'thoughtful', s: 0.3 }]; // честный дефолт
    return best.filter(b => b.s > 0).slice(0, 3).map(b => ({ id: b.id, conf: round2(b.s) }));
  }

  // 2) Нормированные аудиопризнаки.
  const energy = normRms(f.rmsMean);
  const brightness = normZcr(f.zcrMean);
  const tempo = normBpm(f.tempoBpm || 90);
  const evenness = clamp01(1 - f.rmsCv / 0.85);        // ровность громкости → фоновость
  const soft = clamp01(1 - energy);                    // «мягкость» звучания

  const audio = {
    energetic:   0.45 * energy + 0.30 * tempo + 0.25 * brightness,
    calm:        0.55 * soft  + 0.20 * (1 - tempo) + 0.25 * evenness,
    happy:       0.40 * brightness + 0.25 * tempo + 0.20 * energy + 0.15 * (1 - f.rmsCv / 1.2),
    sad:         0.45 * soft + 0.30 * (1 - brightness) + 0.25 * (1 - tempo),
    melancholic: 0.40 * soft + 0.30 * (1 - tempo) + 0.30 * (1 - brightness),
    motivating:  0.35 * tempo + 0.35 * energy + 0.20 * brightness + 0.10 * energy * tempo,
    thoughtful:  0.35 * evenness + 0.35 * (1 - brightness) + 0.30 * (1 - tempo),
    background:  0.50 * evenness + 0.30 * soft + 0.20 * (1 - brightness),
  };

  // 3) Итог: 60% аудио + 40% метаданные (если метаданные пусты — 100% аудио).
  const hasMeta = Object.values(metaScore).some(v => v > 0);
  const scores = TAGS.map(t => ({
    id: t.id,
    s: hasMeta ? 0.6 * audio[t.id] + 0.4 * metaScore[t.id] : audio[t.id],
  })).sort((a, b) => b.s - a.s);

  // Порог и максимум 3 тега; минимум один — всегда.
  const picked = scores.filter(s => s.s >= 0.38).slice(0, 3);
  if (picked.length === 0) picked.push(scores[0]);
  return picked.map(p => ({ id: p.id, conf: round2(p.s) }));
}

function round2(v) { return Math.round(v * 100) / 100; }

/** Эффективные теги трека: ручные (userTags) приоритетнее авто (DESIGN.md D5). */
export function effectiveTags(track) {
  if (track.userTags && track.userTags.length > 0) {
    return track.userTags.map(id => ({ id, conf: null, source: 'user' }));
  }
  return (track.autoTags || []).map(t => ({ ...t, source: 'auto' }));
}

export function fmtTagsHtml(track) {
  return effectiveTags(track).map(t => {
    const tag = TAG_BY_ID[t.id];
    if (!tag) return '';
    const cls = t.source === 'user' ? 'user' : 'auto';
    const title = t.source === 'user' ? 'Задан вручную' : `Авто (~${Math.round((t.conf || 0) * 100)}%)`;
    return `<span class="mini-tag ${cls}" title="${title}">${tag.emoji} ${tag.label}</span>`;
  }).join('');
}

export function fmtDuration(sec) {
  if (!isFinite(sec) || sec <= 0) return '–:––';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
