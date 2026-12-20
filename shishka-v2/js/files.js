// ── Шишка v2: импорт файлов/папок и удаление оригинала ───────────────────
// Конвейер импорта тот же, что в v1: ID3 → WebAudio-признаки → автотеги;
// аудио и файловый handle сохраняются в IndexedDB (js/audiostore.js).
//
// Удаление оригинала честное: если браузер не даёт удалить файл с
// устройства (файлы, выбранные через обычный <input type="file">, не имеют
// файлового handle), возвращается ok:false — и композиция остаётся
// в библиотеке. Никакой имитации успешного удаления.

import { parseID3 } from './id3.js';
import { decodeAudio, computeFeatures, DECODE_TIMEOUT_MS, MAX_ANALYZE_BYTES } from './analyzer.js';
import { scoreTags } from './tags.js';
import { store, newId } from './store.js';
import { putAudio, putHandle, getHandle } from './audiostore.js';

export const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i;

export function isAudioFile(name) { return AUDIO_EXT.test(name || ''); }

function folderOf(relativePath) {
  const parts = String(relativePath).split('/');
  parts.pop(); // имя файла
  return parts.join('/') || null;
}

/**
 * Импорт элементов { file: File, relativePath?: string, handle?: FileSystemFileHandle }.
 * Повторный файл с тем же именем, у которого потеряно аудио, получает аудио
 * заново (дубликат не создаётся).
 * @returns {Promise<{added:object[], failed:number, rebound:number}>}
 */
export async function importFiles(items, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const isCancelled = opts.isCancelled || (() => false);
  const added = [];
  let failed = 0;
  let rebound = 0;

  for (let i = 0; i < items.length; i++) {
    if (isCancelled()) break;
    const { file, relativePath, handle } = items[i];
    const step = `(${i + 1}/${items.length})`;
    onProgress(`Разбор тегов: ${file.name} ${step}`, (i / items.length) * 100);

    // Повторная привязка: файл уже есть в библиотеке, но аудио потерялось.
    const lost = store.allTracks().find(t => t.source === 'user' && t.fileName === file.name && !store.hasAudio(t.id));
    if (lost) {
      store.setAudioUrl(lost.id, URL.createObjectURL(file));
      putAudio(lost.id, file);
      if (handle) putHandle(lost.id, handle);
      if (relativePath) lost.folderPath = folderOf(relativePath);
      store.save();
      rebound += 1;
      continue;
    }

    try {
      const meta = await parseID3(file);
      let features = null;
      let durationSec = meta.durationSec;

      if (file.size <= MAX_ANALYZE_BYTES) {
        if (isCancelled()) break;
        onProgress(`Анализ аудио: ${file.name} ${step}`, (i / items.length) * 100);
        try {
          const buf = await decodeAudio(file, DECODE_TIMEOUT_MS);
          const res = computeFeatures(buf);
          features = res.features;
          if (res.durationSec) durationSec = res.durationSec;
        } catch (e) {
          console.warn('Шишка v2: аудио не проанализировано, теги по метаданным —', file.name, e);
        }
      } else {
        console.warn('Шишка v2: файл слишком большой для анализа —', file.name);
      }

      const id = newId();
      const track = {
        id, source: 'user',
        fileName: file.name,
        folderPath: relativePath ? folderOf(relativePath) : null,
        title: meta.title || file.name,
        artist: meta.artist, album: meta.album, genre: meta.genre, bpm: meta.bpm,
        durationSec, features,
        autoTags: scoreTags(meta, features),
        userTags: null, tagsEditedAt: null,
        history: { plays: 0, skips: 0, completions: 0, listened: 0, lastPlayedAt: null },
        affinity: {},
      };
      store.setAudioUrl(id, URL.createObjectURL(file));
      putAudio(id, file);
      if (handle) putHandle(id, handle); // handle нужен для удаления оригинала
      added.push(track);
    } catch (e) {
      failed += 1;
      console.warn('Шишка v2: файл пропущен —', file.name, e);
    }
  }

  store.addTracks(added);
  return { added, failed, rebound };
}

/**
 * Выбор папки через File System Access API (Chrome/Edge).
 * Возвращает null, если API недоступно — вызывающий код использует
 * fallback на <input webkitdirectory>.
 * Элементы несут handle — именно они позволяют потом удалить оригинал.
 */
export async function pickFolderItems() {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') return null;
  const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
  const items = [];
  await collect(dir, dir.name, items);
  return { dirName: dir.name, items };
}

async function collect(dirHandle, prefix, out) {
  for await (const [name, h] of dirHandle.entries()) {
    if (h.kind === 'file') {
      if (!isAudioFile(name)) continue;
      try {
        const file = await h.getFile();
        out.push({ file, handle: h, relativePath: `${prefix}/${name}` });
      } catch { /* файл недоступен — пропускаем */ }
    } else {
      await collect(h, `${prefix}/${name}`, out);
    }
  }
}

/**
 * Удаление оригинального файла с устройства (File System Access API).
 * @returns {Promise<{ok:boolean, removedOriginal:boolean, reason?:string}>}
 *   ok:true, removedOriginal:false — демо-трек (оригинала файла нет).
 *   ok:false — оригинал НЕ удалён; вызывающий код должен сохранить трек.
 */
export async function deleteOriginal(trackId) {
  const t = store.getTrack(trackId);
  if (!t) return { ok: false, reason: 'no-track', removedOriginal: false };
  if (t.source === 'demo') return { ok: true, removedOriginal: false };

  const handle = await getHandle(trackId);
  if (!handle || typeof handle.remove !== 'function') {
    return { ok: false, reason: 'no-handle', removedOriginal: false };
  }
  try {
    if (typeof handle.queryPermission === 'function') {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
        // requestPermission требует жеста пользователя — есть (клик «Удалить»)
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') return { ok: false, reason: 'permission-denied', removedOriginal: false };
    }
    await handle.remove();
  } catch (e) {
    return { ok: false, reason: 'remove-failed', error: String((e && e.message) || e), removedOriginal: false };
  }
  return { ok: true, removedOriginal: true };
}
