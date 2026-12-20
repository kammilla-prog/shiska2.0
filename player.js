// ── Шишка v2: плеер (D1) и запись сигналов прослушивания (D5 v1) ─────────
// Один <audio>, очередь из подборки/библиотеки, события для истории.
// Удержание: копим только реально проигранное время — скачки перемотки
// объём прослушанного не увеличивают.
//
// Кнопка «назад» (правило 5 секунд):
//   позиция > 5 с   → текущая песня возвращается в начало;
//   позиция ≤ 5 с   → включается предыдущая композиция
//   (ровно 5 секунд — тоже предыдущая; если предыдущей нет — в начало).
// Работает одинаково в мини- и полноэкранном плеере (одна функция prev()).
//
// Повтор одной композиции (repeat-one): после завершения текущая песня
// играется снова, очередь не продвигается. Отдельный режим, не связан
// со случайным воспроизведением (shuffle).
//
// Модуль безопасен в Node: при отсутствии Audio используется заглушка,
// чтобы чистые функции (prevDecision, endedAction) можно было тестировать headless.

import { store } from './store.js';

const AudioCtor = typeof Audio !== 'undefined'
  ? Audio
  : class { addEventListener() {} play() { return Promise.resolve(); } pause() {} };

const audio = new AudioCtor();
audio.preload = 'metadata';

const listeners = new Set();
export function onPlayerEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(ev) { for (const fn of listeners) fn(ev); }

let queue = [];      // id треков
let qIndex = -1;

let currentId = null;
let listenedSec = 0; // реально прослушано секунд в текущем проигрывании
let lastPos = null;  // позиция на прошлом timeupdate (для фильтра перемоток)

let shuffle = false; // режим «в случайном порядке»
let repeatOne = false; // повтор текущей композиции после завершения

export const PREV_RESTART_SEC = 5;

/**
 * Чистое правило кнопки «назад».
 * @returns {'restart'|'previous'}
 */
export function prevDecision(positionSec, qIndex) {
  if (positionSec > PREV_RESTART_SEC) return 'restart'; // больше 5 с — в начало
  if (qIndex > 0) return 'previous';                    // 5 и меньше — предыдущая
  return 'restart';                                     // предыдущей нет — в начало
}

/** Что делать по естественному окончанию трека. */
export function endedAction(repeatOneFlag) { return repeatOneFlag ? 'repeat' : 'next'; }

export function getPlayer() {
  return {
    currentId,
    isPlaying: !audio.paused && !audio.ended && !!currentId,
    position: audio.currentTime || 0,
    duration: isFinite(audio.duration) ? audio.duration : 0,
    queueLength: queue.length,
    queuePosition: qIndex + 1,
    shuffle,
    repeatOne,
  };
}

export function setShuffle(v) { shuffle = !!v; emit({ type: 'state' }); }
export function isShuffle() { return shuffle; }
export function setRepeatOne(v) { repeatOne = !!v; emit({ type: 'state' }); }
export function isRepeatOne() { return repeatOne; }

/** Запустить трек (и очередь, в контексте которой он играет). */
export function playTrack(id, queueIds) {
  if (queueIds) {
    queue = [...queueIds];
    qIndex = Math.max(0, queue.indexOf(id));
  } else if (currentId === id) {
    audio.play();
    return;
  } else {
    const inQueue = queue.indexOf(id);
    if (inQueue >= 0) qIndex = inQueue;
    else { queue = [id]; qIndex = 0; }
  }
  loadAndPlay(id);
}

function loadAndPlay(id) {
  const url = store.audioUrls.get(id);
  if (!url) {
    emit({ type: 'noaudio', id });
    return;
  }
  // Уход с предыдущего трека — фиксируем его удержание.
  if (currentId && currentId !== id) recordCurrent();
  currentId = id;
  listenedSec = 0;
  lastPos = null;
  audio.src = url;
  audio.play()
    .then(() => { store.recordPlayStart(id); emit({ type: 'state' }); })
    .catch(() => emit({ type: 'error', id }));
}

export function togglePlay() {
  if (!currentId) return;
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
  emit({ type: 'state' });
}

function nextIndex() {
  if (!shuffle || queue.length < 2) return qIndex + 1;
  let n = qIndex;
  while (n === qIndex) n = Math.floor(Math.random() * queue.length);
  return n;
}

export function next(manual = false) {
  const ni = nextIndex();
  if (ni >= 0 && ni < queue.length) {
    qIndex = ni;
    loadAndPlay(queue[qIndex]); // внутри зафиксирует удержание предыдущего
  } else {
    recordCurrent();
    audio.pause();
    emit({ type: 'state', ended: true });
  }
}

export function prev() {
  const decision = prevDecision(audio.currentTime || 0, qIndex);
  if (decision === 'restart') {
    audio.currentTime = 0;
    listenedSec = 0;
    lastPos = null;
    return;
  }
  qIndex -= 1;
  loadAndPlay(queue[qIndex]);
}

export function seek(ratio) {
  if (audio.duration > 0) {
    audio.currentTime = ratio * audio.duration;
    lastPos = null; // скачок не должен попасть в удержание
  }
}

/** Удалить трек из очереди (после удаления из библиотеки). */
export function removeTrack(id) {
  const wasCurrent = currentId === id;
  queue = queue.filter(x => x !== id);
  if (wasCurrent) {
    if (queue.length > 0) {
      qIndex = 0;
      loadAndPlay(queue[0]);
    } else {
      audio.pause();
      try { audio.removeAttribute('src'); } catch { /* — */ }
      currentId = null;
      listenedSec = 0;
      lastPos = null;
      qIndex = -1;
      emit({ type: 'state', ended: true });
    }
  } else if (currentId) {
    qIndex = queue.indexOf(currentId);
  } else {
    qIndex = queue.length > 0 ? 0 : -1;
  }
  emit({ type: 'state' });
}

/**
 * Итог текущего проигрывания (D5 v1): классификация по реально
 * прослушанной доле, а не по позиции — перемотка до конца не даёт
 * «дослушивание».
 */
function recordCurrent() {
  const id = currentId;
  const dur = isFinite(audio.duration) ? audio.duration : 0;
  if (!id || dur <= 0) return;
  const frac = Math.max(0, Math.min(1, listenedSec / dur));
  if (frac < 0.2) store.recordListen(id, 'skip', frac);
  else if (frac >= 0.5) store.recordListen(id, 'completion', frac);
  else store.recordListen(id, 'partial', frac);
}

audio.addEventListener('timeupdate', () => {
  const t = audio.currentTime;
  if (lastPos != null) {
    const d = t - lastPos;
    // обычное проигрывание: небольшой шаг вперёд; всё остальное — перемотка
    if (d > 0 && d < 1.5) listenedSec += d;
  }
  lastPos = t;
  emit({ type: 'time' });
});

audio.addEventListener('ended', () => {
  if (endedAction(repeatOne) === 'repeat' && currentId) {
    // Повтор одной композиции: фиксируем прослушивание и запускаем трек
    // снова. Очередь НЕ продвигается, режим действует, пока не отключён.
    recordCurrent();
    store.recordPlayStart(currentId); // повтор — новый запуск (удержание остаётся корректным)
    audio.currentTime = 0;
    listenedSec = 0;
    lastPos = null;
    audio.play().catch(() => {});
    emit({ type: 'state' });
    return;
  }
  next(false);
});
audio.addEventListener('play', () => { lastPos = null; emit({ type: 'state' }); });
audio.addEventListener('pause', () => emit({ type: 'state' }));
