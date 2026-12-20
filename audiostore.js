// ── Шишка v2: сохранение аудио и файловых handle (IndexedDB) ─────────────
// Та же база, что у v1 ('shishka-audio', хранилище 'blobs', версия 1) —
// данные общие при общей origin, версия БД не меняется (v1 продолжает
// работать без VersionError).
//
// Аудио (File/Blob) хранится под ключом id трека, файловый handle
// (FileSystemHandle, нужен для удаления оригинала) — под ключом
// 'handle:' + id. Оба ключа живут в одном object store.
// Модуль безопасен вне браузера (headless-тесты в Node).

const DB_NAME = 'shishka-audio';
const STORE_NAME = 'blobs';
const VERSION = 1;
const HANDLE_PREFIX = 'handle:';

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined' || indexedDB === null) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let req;
      try { req = indexedDB.open(DB_NAME, VERSION); } catch { resolve(null); return; }
      req.onupgradeneeded = () => {
        try {
          if (!req.result.objectStoreNames.contains(STORE_NAME)) {
            req.result.createObjectStore(STORE_NAME);
          }
        } catch { /* не критично */ }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

function txPut(key, value) {
  return openDb().then((db) => {
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const t = db.transaction(STORE_NAME, 'readwrite');
        t.objectStore(STORE_NAME).put(value, key);
        t.oncomplete = () => resolve(true);
        t.onerror = () => resolve(false);
        t.onabort = () => resolve(false);
      } catch { resolve(false); }
    });
  });
}

function txDelete(key) {
  return openDb().then((db) => {
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const t = db.transaction(STORE_NAME, 'readwrite');
        t.objectStore(STORE_NAME).delete(key);
        t.oncomplete = () => resolve(true);
        t.onerror = () => resolve(false);
        t.onabort = () => resolve(false);
      } catch { resolve(false); }
    });
  });
}

function txGet(key) {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const t = db.transaction(STORE_NAME, 'readonly');
        const req = t.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  });
}

/** Сохранить аудио трека (File или Blob). false — если не удалось. */
export function putAudio(id, blob) {
  return (id && blob) ? txPut(id, blob) : Promise.resolve(false);
}

/** Достать аудио трека. null — если нет или хранилище недоступно. */
export function getAudio(id) {
  return id ? txGet(id) : Promise.resolve(null);
}

/** Удалить аудио трека. */
export function deleteAudio(id) {
  return id ? txDelete(id) : Promise.resolve(false);
}

/** Сохранить файловый handle (для удаления оригинала с устройства). */
export function putHandle(id, handle) {
  return (id && handle) ? txPut(HANDLE_PREFIX + id, handle) : Promise.resolve(false);
}

/** Достать файловый handle трека. null — если нет. */
export function getHandle(id) {
  return id ? txGet(HANDLE_PREFIX + id) : Promise.resolve(null);
}

/** Удалить файловый handle трека. */
export function deleteHandle(id) {
  return id ? txDelete(HANDLE_PREFIX + id) : Promise.resolve(false);
}

/**
 * Восстановление после перезагрузки: для каждого id достаём Blob из
 * IndexedDB и создаём свежий objectURL. Возвращает число восстановленных.
 */
export async function hydrateAudio(ids, setUrl) {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const results = await Promise.all(ids.map(async (id) => {
    const blob = await getAudio(id);
    if (!blob) return false;
    try { setUrl(id, URL.createObjectURL(blob)); return true; } catch { return false; }
  }));
  return results.filter(Boolean).length;
}
