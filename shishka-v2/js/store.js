// ── Шишка v2: состояние и хранение ───────────────────────────────────────
// Библиотека (треки, порядок, история, настройки v1) лежит в том же ключе
// localStorage 'shishka.v1', что и v1: при общей origin данные общие.
// Интерфейсные настройки v2 (тема, сортировка, shuffle) — в отдельном ключе
// 'shishka.v2', чтобы не мешать v1. Аудио — в том же IndexedDB 'shishka-audio'.

import { effectiveTags } from './tags.js';
import { estimateListened } from './rating.js';
import { deleteAudio, deleteHandle } from './audiostore.js';
import { DEFAULT_THEME } from './themes.js';

const KEY = 'shishka.v1';   // общий с v1
const UI_KEY = 'shishka.v2'; // только настройки интерфейса v2

const state = {
  tracks: {},            // id → track
  order: [],             // порядок добавления
  settings: { repeatGap: 20, sortBy: 'added' }, // ключи v1 сохраняются как есть
  ui: { theme: DEFAULT_THEME, sortBy: 'added', shuffle: false }, // prefs v2
};

const audioUrls = new Map(); // id → objectURL (только текущая сессия)

export const store = {
  state,
  audioUrls,

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (data && typeof data === 'object') {
          state.tracks = data.tracks || {};
          state.order = Array.isArray(data.order) ? data.order : Object.keys(state.tracks);
          state.settings = Object.assign({ repeatGap: 20, sortBy: 'added' }, data.settings);
          // Миграция D5 v1: у старых историй нет удержания (listened).
          for (const t of Object.values(state.tracks)) {
            if (t && t.history && typeof t.history.listened !== 'number') {
              t.history.listened = estimateListened(t.history);
            }
          }
        }
      }
    } catch { /* повреждённые данные — начинаем с пустой */ }
    try {
      const rawUi = localStorage.getItem(UI_KEY);
      if (rawUi) {
        const ui = JSON.parse(rawUi);
        if (ui && typeof ui === 'object') {
          state.ui = Object.assign({ theme: DEFAULT_THEME, sortBy: 'added', shuffle: false }, ui);
        }
      }
    } catch { /* — */ }
  },

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        tracks: state.tracks,
        order: state.order,
        settings: state.settings,
      }));
    } catch { /* переполнение квоты — не критично для прототипа */ }
  },

  saveUi() {
    try { localStorage.setItem(UI_KEY, JSON.stringify(state.ui)); } catch { /* — */ }
  },

  getTrack(id) { return state.tracks[id]; },
  allTracks() { return state.order.map(id => state.tracks[id]).filter(Boolean); },
  hasLibrary() { return state.order.length > 0; },
  hasAudio(id) { return audioUrls.has(id); },

  setAudioUrl(id, url) {
    const old = audioUrls.get(id);
    if (old) URL.revokeObjectURL(old);
    audioUrls.set(id, url);
  },

  /** Добавляет треки после импорта/сканирования. */
  addTracks(list) {
    for (const t of list) {
      if (!state.tracks[t.id]) state.order.push(t.id);
      state.tracks[t.id] = t;
    }
    this.save();
  },

  /** Полное удаление трека: метаданные, история, аудио и handle файла. */
  removeTrack(id) {
    if (!state.tracks[id]) return;
    delete state.tracks[id];
    state.order = state.order.filter(x => x !== id);
    const url = audioUrls.get(id);
    if (url) { try { URL.revokeObjectURL(url); } catch { /* — */ } }
    audioUrls.delete(id);
    deleteAudio(id);
    deleteHandle(id);
    if (this.session.playlistIds.includes(id)) {
      this.session.playlistIds = this.session.playlistIds.filter(x => x !== id);
    }
    this.save();
  },

  /** Удаляет демо-треки (при повторной генерации демо-библиотеки). */
  removeDemoTracks() {
    for (const id of [...state.order]) {
      if (state.tracks[id] && state.tracks[id].source === 'demo') {
        this.removeTrack(id);
      }
    }
  },

  /** FR-05 / AC-04: ручные теги. История и рейтинг не трогаем. */
  setUserTags(id, tagIds) {
    const t = state.tracks[id];
    if (!t) return;
    t.userTags = (tagIds && tagIds.length > 0) ? [...tagIds] : null;
    t.tagsEditedAt = t.userTags ? Date.now() : null;
    this.save();
  },

  /** История: запуск прослушивания. */
  recordPlayStart(id) {
    const t = state.tracks[id];
    if (!t) return;
    t.history = t.history || { plays: 0, skips: 0, completions: 0, listened: 0, lastPlayedAt: null };
    t.history.plays += 1;
    t.history.lastPlayedAt = Date.now();
    bumpAffinity(t, +1);
    this.save();
  },

  /**
   * История: итог прослушивания с удержанием (D5 v1).
   * fraction — доля трека, реально прослушанная за запуск (0..1);
   * перемотка объём не увеличивает.
   */
  recordListen(id, type, fraction) {
    const t = state.tracks[id];
    if (!t) return;
    t.history = t.history || { plays: 0, skips: 0, completions: 0, listened: 0, lastPlayedAt: null };
    if (typeof t.history.listened !== 'number') {
      t.history.listened = estimateListened(t.history);
    }
    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    if (type === 'skip') {
      t.history.skips += 1;
      t.history.listened += f;
      bumpAffinity(t, -1);
    } else if (type === 'completion') {
      t.history.completions += 1;
      t.history.listened += f;
      bumpAffinity(t, +2);
    } else {
      t.history.listened += f;
    }
    t.history.listened = Math.round(Math.min(10000, t.history.listened) * 1000) / 1000;
    this.save();
  },

  recordSkip(id, fraction = 0.1) { this.recordListen(id, 'skip', fraction); },
  recordCompletion(id, fraction = 0.95) { this.recordListen(id, 'completion', fraction); },

  // ── Настройки интерфейса v2 (отдельный ключ) ──────────────────────────
  setTheme(v) { state.ui.theme = v; this.saveUi(); },
  setSortBy(v) { state.ui.sortBy = v; this.saveUi(); },
  setShuffle(v) { state.ui.shuffle = !!v; this.saveUi(); },

  /** Настройки подбора текущей сессии (не persist). */
  session: {
    moodCurrent: null,
    moodDesired: null,
    playlistIds: [],
  },
};

function bumpAffinity(track, delta) {
  track.affinity = track.affinity || {};
  for (const { id } of effectiveTags(track)) {
    track.affinity[id] = Math.max(-10, Math.min(20, (track.affinity[id] || 0) + delta));
  }
}

export function newId() {
  return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
