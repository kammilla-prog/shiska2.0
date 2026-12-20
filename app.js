// ── Шишка v2: интерфейс (goblincore, Samsung Music-структура) ────────────
// Клик по композиции в списке запускает воспроизведение (карточка не открывается).
// Подробная информация и редактирование тегов — в раскрытом плеере.
// Логика (автотеги, подборки, рейтинг, история, аудио) — те же модули, что в v1.

import { effectiveTags, fmtDuration } from './tags.js';
import { MOODS, tagLabel, fmtTagsHtml } from './moods.js';
import { THEMES } from './themes.js';
import { store } from './store.js';
import { generatePlaylist } from './playlist.js';
import { buildDemoLibrary } from './demo.js';
import { computeRatings, conesHtml, sortTracks } from './rating.js';
import {
  onPlayerEvent, playTrack, togglePlay, next, prev, seek, getPlayer,
  setShuffle, setRepeatOne, removeTrack as playerRemoveTrack,
} from './player.js';
import { hydrateAudio } from './audiostore.js';
import { importFiles, pickFolderItems, deleteOriginal, isAudioFile } from './files.js';
import { PLAYLIST_SORTS, sortPlaylistIds, DEFAULT_PLAYLIST_SORT } from './playlist-sort.js';
import { filterByTag, groupByTag, uniqueCount } from './library-view.js';

const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const fileInput = $('#file-input');
const folderInput = $('#folder-input');

const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const ui = {
  screen: 'mood',          // 'mood' | 'playlist' | 'library' | 'settings'
  prevScreen: 'mood',
  search: '',
  seeking: false,
  cancelImport: false,
  deleting: false,
  tagFilter: null,         // фильтр библиотеки по тегу (null — все)
  groupByTags: false,      // группировка библиотеки по тегам
  playlistSort: DEFAULT_PLAYLIST_SORT,
  playlistDisplayIds: [],  // порядок отображения подборки (для воспроизведения)
  editingTags: false,      // режим редактирования тегов в плеере
  tagDraft: null,          // Set выбранных тегов в режиме редактирования
  detailTrackId: null,     // трек, детали которого показаны в плеере
};

let audioHydrated = false;

// ── Инициализация ────────────────────────────────────────────────────────

store.load();
applyTheme(store.state.ui.theme);
setShuffle(store.state.ui.shuffle);
bindStatic();
bindPlayer();
render();
hydrateAudioLibrary();

function applyTheme(id) {
  try { document.documentElement.dataset.theme = id; } catch { /* — */ }
}

/** Восстановление аудио после перезагрузки страницы (IndexedDB). */
async function hydrateAudioLibrary() {
  const restored = await hydrateAudio(store.state.order, (id, url) => store.setAudioUrl(id, url));
  audioHydrated = true;
  if (restored > 0) render();
}

// ── Каркас: вкладки, кнопки, файлы ───────────────────────────────────────

function bindStatic() {
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.screen = btn.dataset.tab === 'library' ? 'library' : 'mood';
      render();
    });
  });

  $('#settings-btn').addEventListener('click', () => {
    ui.prevScreen = ui.screen === 'settings' ? ui.prevScreen : ui.screen;
    ui.screen = 'settings';
    render();
  });

  $('#rescan-btn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (files.length > 0) runImport(files.map(f => ({ file: f })));
  });
  folderInput.addEventListener('change', () => {
    const files = [...folderInput.files].filter(f => isAudioFile(f.name));
    folderInput.value = '';
    if (files.length === 0) { toast('В выбранной папке не найдено музыкальных файлов.'); return; }
    runImport(files.map(f => ({ file: f, relativePath: f.webkitRelativePath || f.name })));
  });

  // Мини-плеер → раскрытый плеер
  $('#mp-cover').addEventListener('click', () => { $('#player-sheet').hidden = false; });
  $('#mp-open').addEventListener('click', () => { $('#player-sheet').hidden = false; });
  $('#mp-play').addEventListener('click', togglePlay);
  $('#mp-next').addEventListener('click', () => next(true));
  $('#mp-prev').addEventListener('click', prev);

  // Полный плеер
  $('#pl-close').addEventListener('click', () => { $('#player-sheet').hidden = true; });
  $('#pl-play').addEventListener('click', togglePlay);
  $('#pl-next').addEventListener('click', () => next(true));
  $('#pl-prev').addEventListener('click', prev);
  $('#pl-shuffle').addEventListener('click', () => {
    const s = !getPlayer().shuffle;
    setShuffle(s);
    store.setShuffle(s);
    updatePlayers();
  });
  $('#pl-repeat').addEventListener('click', () => {
    setRepeatOne(!getPlayer().repeatOne); // повтор одной композиции (не shuffle)
    updatePlayers();
  });
  const seekEl = $('#pl-seek');
  seekEl.addEventListener('pointerdown', () => { ui.seeking = true; });
  seekEl.addEventListener('pointerup', () => { ui.seeking = false; });
  seekEl.addEventListener('pointercancel', () => { ui.seeking = false; });
  seekEl.addEventListener('input', () => {
    const p = getPlayer();
    if (p.duration > 0) $('#pl-cur').textContent = fmtDuration((+seekEl.value / 1000) * p.duration);
  });
  seekEl.addEventListener('change', () => seek(+seekEl.value / 1000));

  // Действия над композицией в раскрытом плеере
  $('#pl-edit-tags').addEventListener('click', enterTagEdit);
  $('#pl-save-tags').addEventListener('click', saveTagEdit);
  $('#pl-cancel-tags').addEventListener('click', cancelTagEdit);
  $('#pl-reset-tags').addEventListener('click', resetTagEdit);
  $('#pl-play-single').addEventListener('click', () => {
    const id = ui.detailTrackId;
    if (!id) return;
    playTrack(id, [id]); // только эта композиция
  });
  $('#pl-delete').addEventListener('click', () => {
    $('#pl-delete-text').textContent = deleteConfirmText(ui.detailTrackId);
    $('#pl-delete-confirm').hidden = false;
  });
  $('#pl-delete-no').addEventListener('click', () => { $('#pl-delete-confirm').hidden = true; });
  $('#pl-delete-yes').addEventListener('click', doDeleteTrack);

  // Чипы тегов в режиме редактирования (внутри шторки плеера)
  $('#player-sheet').addEventListener('click', (e) => {
    const el = e.target.closest('[data-action="edit-toggle-tag"]');
    if (!el || !ui.tagDraft) return;
    const id = el.dataset.id;
    if (ui.tagDraft.has(id)) ui.tagDraft.delete(id); else ui.tagDraft.add(id);
    renderEditChips();
  });

  // Отмена импорта
  $('#ov-cancel').addEventListener('click', () => { ui.cancelImport = true; });

  // Делегирование кликов/ввода в списках
  view.addEventListener('click', onViewClick);
  view.addEventListener('input', onViewInput);
}

function bindPlayer() {
  onPlayerEvent(ev => {
    if (ev.type === 'noaudio') {
      toast('Аудио недоступно. Привяжите файл заново кнопкой «Добавить файлы» или пересоздайте демо.');
    } else if (ev.type === 'error') {
      toast('Не удалось воспроизвести этот файл.');
    }
    updatePlayers();
  });
}

// ── Главный рендер ───────────────────────────────────────────────────────

function render() {
  try {
    renderInner();
  } catch (e) {
    console.error('Шишка v2: ошибка отрисовки —', e);
    try { view.innerHTML = '<div class="empty-block">Что-то сломалось при отрисовке. Обновите страницу (F5).</div>'; } catch { /* — */ }
  }
}

function renderInner() {
  const has = store.hasLibrary();
  $('#tabbar').hidden = !has;
  $('#rescan-btn').hidden = !has;

  document.querySelectorAll('.tab').forEach(b => {
    const tab = b.dataset.tab;
    const active = tab === 'mood'
      ? (ui.screen === 'mood' || ui.screen === 'playlist')
      : ui.screen === 'library';
    b.classList.toggle('active', active);
  });

  if (!has) { renderWelcome(); }
  else if (ui.screen === 'mood') renderMood();
  else if (ui.screen === 'playlist') renderPlaylist();
  else if (ui.screen === 'settings') renderSettings();
  else renderLibrary();

  updatePlayers();
  updateContextLine();
}

function updateContextLine() {
  const el = $('#context-line');
  const n = store.state.order.length;
  if (!store.hasLibrary()) el.textContent = 'музыка под настроение';
  else if (ui.screen === 'mood') el.textContent = 'что сейчас и куда хочется';
  else if (ui.screen === 'playlist') el.textContent = `подборка · ${store.session.playlistIds.length} треков`;
  else if (ui.screen === 'settings') el.textContent = 'оформление';
  else el.textContent = `библиотека · ${n} треков`;
}

// ── Приветствие ──────────────────────────────────────────────────────────

function renderWelcome() {
  view.innerHTML = `
    <div class="hero">
      <div class="hero-decor">${icon('mushroom')}${icon('leaf')}</div>
      <h2>Музыка под настроение</h2>
      <p>Шишка сама разберёт вашу коллекцию по настроениям: выберите, что чувствуете сейчас, — и получите подборку из своих файлов.</p>
      <button class="btn primary" data-action="pick-files">${icon('file')} Добавить файлы</button>
      <button class="btn" data-action="pick-folder">${icon('folder')} Добавить папку</button>
      <button class="btn ghost" data-action="make-demo">Демо-библиотека · 10 треков</button>
      <p class="hero-note">Анализ выполняется прямо в браузере, файлы никуда не загружаются.
      Демо-режим создаёт 10 синтезированных треков — удобно посмотреть сценарий без своей музыки.</p>
    </div>`;
}

// ── Экран подбора ────────────────────────────────────────────────────────

function renderMood() {
  const cur = store.session.moodCurrent;
  const des = store.session.moodDesired;
  const chip = (m, kind, selected) => `
    <button class="chip ${selected ? 'selected' : ''}" data-action="pick-${kind}" data-id="${m.tagId}">
      <span class="emoji">${m.emoji}</span>${m.label}
    </button>`;

  view.innerHTML = `
    <div class="mood-hero">${icon('mushroom')}<h2>Какое настроение у тебя сейчас?</h2></div>
    <div class="tag-grid">${MOODS.map(m => chip(m, 'current', cur === m.tagId)).join('')}</div>
    <div class="mood-section">
      <p class="mood-section-title">К какому настроению ты хочешь прийти? <span class="optional">(необязательно)</span></p>
      <div class="tag-grid">${MOODS.map(m => chip(m, 'desired', des === m.tagId)).join('')}</div>
      ${des ? `<p class="playlist-note" style="margin-top:10px">Подборка проведёт от «${tagLabel(cur)}» к «${tagLabel(des)}».</p>` : ''}
    </div>
    <div class="mood-cta">
      <button class="btn primary wide" data-action="build-playlist" ${cur ? '' : 'disabled'}>Создать подборку</button>
      <button class="btn wide" data-action="skip-mood">Перейти к библиотеке</button>
    </div>`;
}

function pickTag(kind, id) {
  if (kind === 'current') store.session.moodCurrent = store.session.moodCurrent === id ? null : id;
  else store.session.moodDesired = store.session.moodDesired === id ? null : id;
  render();
}

function buildPlaylist() {
  const cur = store.session.moodCurrent;
  if (!cur) return;
  // Интервал повторов не настраивается в UI — фиксированное значение.
  // Алгоритм рекомендаций не меняется; порядок отображения — отдельно.
  const { items, usedFallback } = generatePlaylist(
    store.allTracks(), cur, store.session.moodDesired, 20,
  );
  store.session.playlistIds = items;
  ui.playlistSort = DEFAULT_PLAYLIST_SORT; // по умолчанию — соответствие настроению
  ui.screen = 'playlist';
  render();
  if (usedFallback) toast('Подходящих треков по тегу не нашлось — показана вся библиотека.');
}

// ── Экран подборки (с сортировкой порядка, без изменения состава) ────────

function renderPlaylist() {
  const originalIds = store.session.playlistIds;
  const displayIds = sortPlaylistIds(originalIds, store.state.tracks, ui.playlistSort);
  ui.playlistDisplayIds = displayIds; // воспроизведение идёт в показанном порядке
  const ratings = computeRatings(store.state.tracks, store.state.order);
  const sortMeta = PLAYLIST_SORTS.find(s => s.id === ui.playlistSort) || PLAYLIST_SORTS[0];

  const head = `
    <div class="section-head">
      <h2>Подборка</h2>
      <span class="count">${displayIds.length} треков</span>
    </div>
    <p class="playlist-note">
      Сейчас: <b>${tagLabel(store.session.moodCurrent)}</b>
      ${store.session.moodDesired && store.session.moodDesired !== store.session.moodCurrent
        ? ` → хочу прийти к: <b>${tagLabel(store.session.moodDesired)}</b>` : ''}
    </p>
    <p class="playlist-note">Порядок: <b>${sortMeta.label}</b>${ui.playlistSort === DEFAULT_PLAYLIST_SORT
      ? ' — исходный алгоритм рекомендаций (по умолчанию).'
      : ' · состав подборки не изменён.'}</p>
    <div class="lib-toolbar">
      <button class="btn primary" data-action="play-playlist">${icon('play')} Слушать</button>
      <button class="btn" data-action="reshuffle">Ещё вариант</button>
      <select id="pl-sort-select" class="search" aria-label="Сортировка подборки">
        ${PLAYLIST_SORTS.map(s => `<option value="${s.id}" ${s.id === ui.playlistSort ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select>
      ${ui.playlistSort !== DEFAULT_PLAYLIST_SORT
        ? `<button class="btn ghost" data-action="reset-playlist-sort">Сбросить сортировку</button>` : ''}
    </div>`;

  if (displayIds.length === 0) {
    view.innerHTML = head + `<div class="empty-block">Пусто. Попробуйте другой тег.</div>`;
    return;
  }
  view.innerHTML = head + trackListHtml(displayIds, ratings);
}

// ── Библиотека: поиск, фильтр и группировка по тегам, сортировка ─────────

function renderLibrary() {
  const q = ui.search.trim().toLowerCase();
  const ratings = computeRatings(store.state.tracks, store.state.order);
  const sortBy = store.state.ui.sortBy || 'added';
  const all = store.allTracks();
  const searched = q
    ? all.filter(t => `${t.title} ${t.artist || ''} ${t.genre || ''}`.toLowerCase().includes(q))
    : all;
  const filtered = filterByTag(searched, ui.tagFilter);
  const visibleCount = uniqueCount(filtered);

  const missingAudio = all.some(t => !store.hasAudio(t.id));
  const banner = missingAudio ? `
    <p class="playlist-note">${audioHydrated
      ? 'Часть аудио недоступна (файлы не привязаны) — метаданные, теги и история сохранены. Привяжите файлы кнопкой «Добавить файлы» или пересоздайте демо.'
      : 'Восстанавливаю аудио после перезагрузки…'}</p>` : '';

  const filterChips = `
    <div class="tag-grid filter-chips">
      <button class="chip sm ${!ui.tagFilter ? 'selected' : ''}" data-action="filter-tag" data-id="">Все композиции</button>
      ${MOODS.map(m => `
        <button class="chip sm ${ui.tagFilter === m.tagId ? 'selected' : ''}" data-action="filter-tag" data-id="${m.tagId}">
          <span class="emoji">${m.emoji}</span>${m.label}
        </button>`).join('')}
    </div>`;

  const toolbar = `
    <input class="search" id="lib-search" placeholder="Поиск по названию, исполнителю…" value="${escapeHtml(ui.search)}">
    <div class="lib-toolbar">
      <button class="btn" data-action="pick-files">${icon('file')} Добавить файлы</button>
      <button class="btn" data-action="pick-folder">${icon('folder')} Добавить папку</button>
      <select id="sort-select" class="search" aria-label="Сортировка">
        <option value="title" ${sortBy === 'title' ? 'selected' : ''}>по алфавиту</option>
        <option value="plays" ${sortBy === 'plays' ? 'selected' : ''}>по прослушиваниям</option>
        <option value="added" ${sortBy === 'added' ? 'selected' : ''}>по добавлению</option>
      </select>
      <button class="btn ${ui.groupByTags ? 'primary' : 'ghost'}" data-action="toggle-group">
        ${ui.groupByTags ? 'Показать все' : 'Группировать по тегам'}
      </button>
    </div>`;

  let list;
  if (ui.groupByTags) {
    // Группы по тегам (алфавитный порядок); внутри групп — текущая сортировка.
    // Композиция с несколькими тегами показывается в каждой своей группе,
    // но общий счётчик считается по уникальным id (uniqueCount).
    const groups = groupByTag(filtered).map(g => ({
      ...g,
      items: sortTracks(g.items, store.state.order, sortBy, ratings),
    }));
    list = groups.length === 0
      ? `<div class="empty-block">Ничего не найдено.</div>`
      : groups.map(g => `
        <div class="tag-group">
          <div class="tag-group-title"><span class="emoji">${g.emoji}</span> ${g.label} <span class="count">${g.items.length}</span></div>
          <div class="track-list">${g.items.map((t, i) => trackRowHtml(t.id, i, ratings)).join('')}</div>
        </div>`).join('');
  } else {
    const sorted = sortTracks(filtered, store.state.order, sortBy, ratings);
    list = sorted.length === 0
      ? `<div class="empty-block">Ничего не найдено.</div>`
      : `<div class="track-list">${sorted.map((t, i) => trackRowHtml(t.id, i, ratings)).join('')}</div>`;
  }

  const countText = (ui.tagFilter || q)
    ? `${visibleCount} из ${all.length} треков`
    : `${all.length} треков`;

  view.innerHTML = `
    <div class="section-head"><h2>Библиотека</h2><span class="count">${countText}</span></div>
    ${banner}${filterChips}${toolbar}${list}`;
}

/** Строка композиции: клик по ВСЕЙ строке (обложка, название, Play) играет трек. */
function trackRowHtml(id, i, ratings) {
  const t = store.getTrack(id);
  if (!t) return '';
  const p = getPlayer();
  const playing = p.currentId === id;
  const noAudio = !store.hasAudio(id) ? ' · нет аудио' : '';
  const r = ratings && ratings.get(id);
  return `
    <div class="track-row ${playing ? 'playing' : ''}" data-action="play-row" data-id="${id}">
      <div class="cover cover-xs">${icon('mushroom')}</div>
      <div class="track-main">
        <div class="track-title">${escapeHtml(t.title)}</div>
        <div class="track-sub">${escapeHtml(t.artist || '—')}${noAudio}</div>
        <div class="row-tags">${fmtTagsHtml(t)}${r ? conesHtml(r.rating) : ''}</div>
      </div>
      <div class="track-dur">${fmtDuration(t.durationSec)}</div>
      <button class="icon-btn track-play" data-action="play-row" data-id="${id}" aria-label="Слушать">${playing ? icon('pause') : icon('play')}</button>
    </div>`;
}

function trackListHtml(ids, ratings) {
  return `<div class="track-list">${ids.map((id, i) => trackRowHtml(id, i, ratings)).join('')}</div>`;
}

// ── Настройки: шесть тем ─────────────────────────────────────────────────

function renderSettings() {
  view.innerHTML = `
    <div class="section-head">
      <h2>Оформление</h2>
      <button class="btn ghost" data-action="settings-back">${icon('back')} Назад</button>
    </div>
    <p class="playlist-note">Тема меняет фон, карточки, текст и акценты. Выбор сохраняется после перезагрузки.</p>
    <div class="theme-list">${THEMES.map(th => `
      <button class="theme-card ${store.state.ui.theme === th.id ? 'selected' : ''}" data-action="pick-theme" data-id="${th.id}">
        <span class="theme-dots">${th.colors.map(c => `<i style="background:${c}"></i>`).join('')}</span>
        <span class="theme-name">${th.label}</span>
        <span class="theme-hint">${th.hint}</span>
      </button>`).join('')}</div>
    <div class="settings-about">
      Библиотека, аудио и история общие с первой версией «Шишки» на этом адресе — данные не дублируются.
    </div>`;
}

// ── Детали композиции в раскрытом плеере ─────────────────────────────────

function renderPlayerDetails() {
  const p = getPlayer();
  const t = p.currentId ? store.getTrack(p.currentId) : null;
  if (!t) return;

  // Смена трека — выходим из режима редактирования (не редактируем «чужой» трек)
  if (ui.detailTrackId !== t.id) {
    ui.detailTrackId = t.id;
    ui.editingTags = false;
    ui.tagDraft = null;
  }

  const ratings = computeRatings(store.state.tracks, store.state.order);
  const r = ratings.get(t.id);
  $('#pl-cones').innerHTML = `${conesHtml(r ? r.rating : null)}
    <span style="color:var(--muted);font-size:12.5px;margin-left:8px">${r && r.rating != null ? `${r.rating} из 5 шишек` : 'рейтинг появится после прослушиваний'}</span>`;

  const h = t.history || { plays: 0, skips: 0, completions: 0, listened: 0, lastPlayedAt: null };
  const retention = (h.plays > 0 && typeof h.listened === 'number')
    ? Math.round(100 * Math.max(0, Math.min(1, h.listened / h.plays)))
    : null;
  $('#pl-stats').textContent =
    `Запусков: ${h.plays} · Дослушиваний: ${h.completions} · Пропусков: ${h.skips} · Удержание: ${retention == null ? '—' : retention + '%'}`;
  $('#pl-folder').textContent = t.folderPath
    ? `Папка: ${t.folderPath}`
    : (t.fileName ? `Файл: ${t.fileName}` : '');

  $('#pl-view-actions').hidden = ui.editingTags;
  $('#pl-edit-panel').hidden = !ui.editingTags;
  if (ui.editingTags) {
    $('#pl-tags').innerHTML = '';
    renderEditChips();
  } else {
    $('#pl-tags').innerHTML = fmtTagsHtml(t);
  }
}

function renderEditChips() {
  const t = store.getTrack(ui.detailTrackId);
  if (!t || !ui.tagDraft) return;
  $('#pl-edit-chips').innerHTML = MOODS.map(m => `
    <button class="chip ${ui.tagDraft.has(m.tagId) ? 'selected' : ''}" data-action="edit-toggle-tag" data-id="${m.tagId}">
      <span class="emoji">${m.emoji}</span>${m.label}
    </button>`).join('');
}

// ── Редактирование тегов: сохранить / отмена / сброс к авто ──────────────

function enterTagEdit() {
  const t = store.getTrack(ui.detailTrackId);
  if (!t) return;
  ui.tagDraft = new Set(effectiveTags(t).map(x => x.id));
  ui.editingTags = true;
  renderPlayerDetails();
}

function saveTagEdit() {
  const id = ui.detailTrackId;
  if (!id || !ui.tagDraft) return;
  store.setUserTags(id, [...ui.tagDraft]); // история, рейтинг, удержание не трогаются
  ui.editingTags = false;
  ui.tagDraft = null;
  toast('Теги сохранены. Рейтинг и история не изменились.');
  render(); // библиотека и подборки обновятся сразу
  renderPlayerDetails();
}

function cancelTagEdit() {
  ui.editingTags = false;
  ui.tagDraft = null; // несохранённые изменения отброшены
  renderPlayerDetails();
}

function resetTagEdit() {
  const id = ui.detailTrackId;
  if (!id) return;
  store.setUserTags(id, null); // снимаем ручное переопределение
  ui.editingTags = false;
  ui.tagDraft = null;
  toast('Возвращены автоматические теги. Рейтинг и история сохранены.');
  render();
  renderPlayerDetails();
}

// ── Удаление композиции (оригинал + данные) ──────────────────────────────

function deleteConfirmText(id) {
  const t = store.getTrack(id);
  if (!t) return 'Удалить композицию из Шишки?';
  if (t.source === 'demo') return 'Удалить демо-композицию из Шишки? Оригинального файла нет.';
  return 'Удалить оригинал файла с устройства и композицию из Шишки? Это необратимо.';
}

async function doDeleteTrack() {
  const id = ui.detailTrackId;
  if (!id || ui.deleting) return;
  ui.deleting = true;
  $('#pl-delete-yes').disabled = true;
  try {
    // Сначала пробуем удалить оригинал — и только при успехе трогаем данные.
    const res = await deleteOriginal(id);
    if (!res.ok) {
      // ЧЕСТНО: оригинал не удалён — композиция остаётся в библиотеке.
      const msg = res.reason === 'no-handle'
        ? 'Браузер не даёт удалять оригинал файла, добавленного через «Добавить файлы». Для удаления с устройства добавьте папку через «Добавить папку» (Chrome/Edge). Композиция сохранена в библиотеке.'
        : res.reason === 'permission-denied'
          ? 'Доступ к изменению файла не получен — оригинал не удалён. Композиция сохранена в библиотеке.'
          : 'Не удалось удалить оригинал файла. Композиция сохранена в библиотеке.';
      toast(msg);
      $('#pl-delete-confirm').hidden = true;
      return;
    }
    playerRemoveTrack(id); // обновляем очередь воспроизведения
    store.removeTrack(id); // метаданные, история, аудио, handle
    ui.editingTags = false;
    ui.tagDraft = null;
    ui.detailTrackId = null;
    render();
    if (!getPlayer().currentId) $('#player-sheet').hidden = true;
    toast(res.removedOriginal
      ? 'Файл удалён с устройства, композиция удалена из Шишки.'
      : 'Демо-композиция удалена из Шишки.');
  } finally {
    ui.deleting = false;
    $('#pl-delete-yes').disabled = false;
  }
}

// ── Импорт файлов, папок и демо ──────────────────────────────────────────

async function pickFolder() {
  if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') {
    try {
      const picked = await pickFolderItems();
      if (!picked) return;
      if (picked.items.length === 0) { toast('В папке не найдено музыкальных файлов.'); return; }
      await runImport(picked.items);
    } catch (e) {
      if (e && e.name === 'AbortError') return; // пользователь отменил выбор
      toast('Не удалось открыть папку: ' + ((e && e.message) || e));
    }
  } else {
    // Fallback: webkitdirectory (расположение сохраняется, но без handle
    // для удаления оригинала — об этом скажет кнопка «Удалить»).
    folderInput.click();
  }
}

async function runImport(items) {
  ui.cancelImport = false;
  showOverlay('Добавление музыки…', '', 0, true);
  const { added, failed, rebound } = await importFiles(items, {
    onProgress: (sub, pct) => setOverlay('Добавление музыки…', sub, pct),
    isCancelled: () => ui.cancelImport,
  });
  hideOverlay();
  ui.screen = 'library';
  render();

  const reboundNote = rebound > 0 ? `, перепривязано ${rebound}` : '';
  if (ui.cancelImport) {
    toast(`Импорт прерван: добавлено ${added.length} треков${reboundNote}.`);
  } else if (added.length === 0 && rebound > 0 && failed === 0) {
    toast(`Аудио перепривязано к ${rebound} существующим трекам — дубликаты не создавались.`);
  } else if (failed > 0) {
    toast(`Готово: ${added.length} из ${items.length}. Не удалось разобрать: ${failed} (подробности в консоли)${reboundNote}.`);
  } else {
    toast(`Готово: ${added.length} из ${items.length} файлов, теги проставлены автоматически${reboundNote}.`);
  }
}

async function makeDemo() {
  showOverlay('Создание демо-библиотеки…', '', 0);
  const tracks = await buildDemoLibrary((i, n, title) => {
    setOverlay('Создание демо-библиотеки…', title ? `${title} (${i + 1}/${n})` : 'анализ…', (i / n) * 100);
  });
  store.removeDemoTracks();
  store.addTracks(tracks);
  store.session.playlistIds = [];
  store.session.moodCurrent = null;
  store.session.moodDesired = null;
  hideOverlay();
  ui.screen = 'mood';
  render();
  toast(`Демо-библиотека готова: ${tracks.length} треков с автотегами.`);
}

// ── Обработка кликов/ввода в списках ─────────────────────────────────────

function onViewClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const id = el.dataset.id;

  switch (action) {
    case 'pick-files': fileInput.click(); break;
    case 'pick-folder': pickFolder(); break;
    case 'make-demo': makeDemo(); break;
    case 'pick-current': pickTag('current', id); break;
    case 'pick-desired': pickTag('desired', id); break;
    case 'build-playlist': buildPlaylist(); break;
    case 'skip-mood': ui.screen = 'library'; render(); break;
    case 'play-playlist':
      if (ui.playlistDisplayIds.length) playTrack(ui.playlistDisplayIds[0], ui.playlistDisplayIds);
      break;
    case 'reshuffle': buildPlaylist(); break;
    case 'reset-playlist-sort':
      ui.playlistSort = DEFAULT_PLAYLIST_SORT; // вернуть исходный порядок рекомендаций
      renderPlaylist();
      break;
    case 'play-row': {
      // Клик по всей строке (обложка, название, Play) — сразу воспроизведение
      const p = getPlayer();
      if (p.currentId === id) togglePlay();
      else playTrack(id, ui.screen === 'playlist' ? ui.playlistDisplayIds : store.state.order);
      break;
    }
    case 'filter-tag':
      ui.tagFilter = id || null;
      renderLibrary();
      break;
    case 'toggle-group':
      ui.groupByTags = !ui.groupByTags;
      renderLibrary();
      break;
    case 'pick-theme':
      store.setTheme(id);
      applyTheme(id);
      renderSettings();
      break;
    case 'settings-back':
      ui.screen = ui.prevScreen || 'mood';
      render();
      break;
  }
}

function onViewInput(e) {
  if (e.target.id === 'lib-search') {
    ui.search = e.target.value;
    const pos = e.target.selectionStart;
    renderLibrary();
    const inp = $('#lib-search');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  } else if (e.target.id === 'sort-select') {
    store.setSortBy(e.target.value);
    renderLibrary();
  } else if (e.target.id === 'pl-sort-select') {
    ui.playlistSort = e.target.value;
    renderPlaylist();
  }
}

// ── Плеер: мини + раскрытый ──────────────────────────────────────────────

function updatePlayers() {
  const p = getPlayer();
  const t = p.currentId ? store.getTrack(p.currentId) : null;

  const mini = $('#miniplayer');
  mini.hidden = !t;
  $('#tabbar').classList.toggle('with-player', !!t);
  if (t) {
    $('#mp-title').textContent = t.title;
    $('#mp-artist').textContent = t.artist || '—';
    $('#mp-play').innerHTML = icon(p.isPlaying ? 'pause' : 'play');
  }

  const mpFill = $('#mp-fill');
  if (mpFill) {
    mpFill.style.width = `${t && p.duration > 0 ? Math.max(0, Math.min(100, (p.position / p.duration) * 100)) : 0}%`;
  }

  const sheet = $('#player-sheet');
  if (!sheet.hidden) {
    if (t) {
      $('#pl-title').textContent = t.title;
      $('#pl-artist').textContent = t.artist || '—';
      $('#pl-play').innerHTML = icon(p.isPlaying ? 'pause' : 'play');
      $('#pl-cur').textContent = fmtDuration(p.position);
      $('#pl-dur').textContent = fmtDuration(p.duration);
      if (!ui.seeking && p.duration > 0) $('#pl-seek').value = Math.round((p.position / p.duration) * 1000);
      const fill = p.duration > 0 ? Math.max(0, Math.min(100, (p.position / p.duration) * 100)) : 0;
      $('#pl-seek').style.setProperty('--fill', `${fill}%`);
      $('#pl-shuffle').classList.toggle('active', p.shuffle);
      $('#pl-repeat').classList.toggle('active', p.repeatOne);
      const modeParts = [p.shuffle ? 'в случайном порядке' : 'по порядку'];
      if (p.repeatOne) modeParts.push('повтор одной');
      $('#pl-mode').textContent = modeParts.join(' · ');
      const q = p.queueLength > 0
        ? `${p.queuePosition} из ${p.queueLength}${ui.screen === 'playlist' ? ' · подборка' : ' · библиотека'}`
        : '';
      $('#pl-queue-info').textContent = q;
      renderPlayerDetails();
    } else {
      $('#pl-title').textContent = 'Ничего не играет';
      $('#pl-artist').textContent = '';
      $('#pl-cones').innerHTML = '';
      $('#pl-tags').innerHTML = '';
      $('#pl-stats').textContent = '';
      $('#pl-folder').textContent = '';
      ui.detailTrackId = null;
      ui.editingTags = false;
      ui.tagDraft = null;
    }
  }
}

// ── Утилиты ──────────────────────────────────────────────────────────────

function showOverlay(title, sub, pct, cancelable = false) {
  $('#overlay').hidden = false;
  $('#ov-cancel').hidden = !cancelable;
  setOverlay(title, sub, pct);
}
function setOverlay(title, sub, pct) {
  $('#ov-title').textContent = title;
  $('#ov-sub').textContent = sub;
  $('#ov-bar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
}
function hideOverlay() { $('#overlay').hidden = true; }

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

function relTime(ts) {
  const d = Date.now() - ts;
  const min = Math.floor(d / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.floor(h / 24)} дн назад`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
