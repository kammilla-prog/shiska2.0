// ── Шишка: разбор ID3-тегов MP3 (v2.2/2.3/2.4 + фолбэк ID3v1) ─────────────
// Возвращает { title, artist, album, genre, bpm } — что смогли прочитать.

const ID3V1_GENRES = [
  'Blues','Classic Rock','Country','Dance','Disco','Funk','Grunge','Hip-Hop','Jazz','Metal',
  'New Age','Oldies','Other','Pop','R&B','Rap','Reggae','Rock','Techno','Industrial',
  'Alternative','Ska','Death Metal','Pranks','Soundtrack','Euro-Techno','Ambient','Trip-Hop','Vocal','Jazz+Funk',
  'Fusion','Trance','Classical','Instrumental','Acid','House','Game','Sound Clip','Gospel','Noise',
  'Alt. Rock','Bass','Soul','Punk','Space','Meditative','Instrumental Pop','Instrumental Rock','Ethnic','Gothic',
  'Darkwave','Techno-Industrial','Electronic','Pop-Folk','Eurodance','Dream','Southern Rock','Comedy','Cult','Gangsta',
  'Top 40','Christian Rap','Pop/Funk','Jungle','Native American','Cabaret','New Wave','Psychedelic','Rave','Showtunes',
  'Trailer','Lo-Fi','Tribal','Acid Punk','Acid Jazz','Polka','Retro','Musical','Rock & Roll','Hard Rock',
];

function syncsafe(b0, b1, b2, b3) {
  return ((b0 & 0x7f) << 21) | ((b1 & 0x7f) << 14) | ((b2 & 0x7f) << 7) | (b3 & 0x7f);
}

function decodeText(bytes) {
  if (!bytes || bytes.length === 0) return '';
  const enc = bytes[0];
  let body = bytes.subarray(1);
  try {
    switch (enc) {
      case 0: { // Формально ISO-8859-1; русские теги часто в CP1251 или UTF-8
        return decodeLegacyText(body).replace(/\0+$/g, '').trim();
      }
      case 1: { // UTF-16 с BOM
        if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
          return new TextDecoder('utf-16le').decode(body.subarray(2)).replace(/\0+$/g, '').trim();
        }
        if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
          return new TextDecoder('utf-16be').decode(body.subarray(2)).replace(/\0+$/g, '').trim();
        }
        return new TextDecoder('utf-16le').decode(body).replace(/\0+$/g, '').trim();
      }
      case 2: return new TextDecoder('utf-16be').decode(body).replace(/\0+$/g, '').trim();
      case 3: return new TextDecoder('utf-8').decode(body).replace(/\0+$/g, '').trim();
      default: return '';
    }
  } catch {
    return '';
  }
}

/** Читает заголовок MP3 и возвращает текстовые метаданные (или {}). */
export async function parseID3(file) {
  const meta = { title: '', artist: '', album: '', genre: '', bpm: null, durationSec: null };
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) { // "ID3"
      const verMajor = head[3];
      const flags = head[5];
      const tagSize = syncsafe(head[6], head[7], head[8], head[9]);
      let buf = new Uint8Array(await file.slice(10, 10 + tagSize).arrayBuffer());

      // Полная unsynchronisation на уровне тега: FF 00 → FF
      if (flags & 0x80) buf = deunsync(buf);

      let pos = 0;
      // Расширенный заголовок — пропускаем
      if (flags & 0x40) {
        if (verMajor === 4) pos += syncsafe(buf[0], buf[1], buf[2], buf[3]);
        else if (verMajor === 3) pos += 4 + ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]);
      }

      const idLen = verMajor === 2 ? 3 : 4;
      while (pos + idLen + (verMajor === 2 ? 3 : 6) <= buf.length) {
        const id = String.fromCharCode(...buf.subarray(pos, pos + idLen));
        if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
        let size, frameFlags = 0, hdr = verMajor === 2 ? 6 : 10;
        if (verMajor === 2) size = (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5];
        else if (verMajor === 4) {
          size = syncsafe(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
          frameFlags = (buf[pos + 8] << 8) | buf[pos + 9];
        } else {
          size = (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
        }
        if (size <= 0 || pos + hdr + size > buf.length) break;
        let data = buf.subarray(pos + hdr, pos + hdr + size);
        // Unsynchronisation на уровне фрейма (v2.4)
        if (verMajor === 4 && (frameFlags & 0x02)) data = deunsync(data);
        // Один битый фрейм не должен стоить нам остальных метаданных
        try { applyFrame(meta, id, data, verMajor); } catch { /* пропускаем фрейм */ }
        pos += hdr + size;
      }
    }
  } catch { /* повреждённый тег — не критично */ }

  // Фолбэк: ID3v1 в последних 128 байтах
  if (!meta.title && !meta.artist) {
    try {
      const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 128)).arrayBuffer());
      if (tail.length === 128 && tail[0] === 0x54 && tail[1] === 0x41 && tail[2] === 0x47) {
        const dec = new TextDecoder('windows-1252');
        meta.title = dec.decode(tail.subarray(3, 33)).replace(/\0.*$/s, '').trim();
        meta.artist = dec.decode(tail.subarray(33, 63)).replace(/\0.*$/s, '').trim();
        meta.album = dec.decode(tail.subarray(63, 93)).replace(/\0.*$/s, '').trim();
        const g = tail[127];
        if (g < ID3V1_GENRES.length) meta.genre = meta.genre || ID3V1_GENRES[g];
      }
    } catch { /* нет — значит нет */ }
  }

  // Имя файла как последний резерв для названия
  if (!meta.title) meta.title = file.name.replace(/\.[a-z0-9]+$/i, '');
  return meta;
}

/**
 * Текст с кодировкой «0» (формально ISO-8859-1). В русских коллекциях такие
 * теги почти всегда в CP1251 либо UTF-8 без BOM — распознаём эвристикой:
 *  1) явные UTF-8-пары кириллицы (D0/D1 + 80..BF) → строгий UTF-8;
 *  2) иначе CP1251, если результат достаточно «кириллический»;
 *  3) иначе обычная latin1 (windows-1252).
 */
function decodeLegacyText(bytes) {
  let high = 0;
  let utf8Pairs = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) {
      high++;
      if ((bytes[i] === 0xD0 || bytes[i] === 0xD1) &&
          i + 1 < bytes.length && bytes[i + 1] >= 0x80 && bytes[i + 1] <= 0xBF) {
        utf8Pairs++;
      }
    }
  }
  if (high === 0) return new TextDecoder('windows-1252').decode(bytes);
  if (utf8Pairs >= 1 && utf8Pairs * 3 >= high) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* не UTF-8 */ }
  }
  try {
    const s = new TextDecoder('windows-1251').decode(bytes);
    const cyr = (s.match(/[\u0400-\u04FF]/g) || []).length;
    if (cyr >= 3 && cyr >= 0.6 * high) return s;
  } catch { /* декодер недоступен */ }
  return new TextDecoder('windows-1252').decode(bytes);
}

function deunsync(u8) {
  const out = new Uint8Array(u8.length);
  let j = 0;
  for (let i = 0; i < u8.length; i++) {
    out[j++] = u8[i];
    if (u8[i] === 0xff && u8[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function applyFrame(meta, id, data, ver) {
  const map = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TCON: 'genre', TCO: 'genre', TBPM: 'bpm', TLEN: 'durationMs' };
  const field = map[id];
  if (!field) return;
  const text = decodeText(data);
  if (!text) return;
  if (field === 'bpm') {
    const n = parseInt(text, 10);
    if (n > 20 && n < 300) meta.bpm = n;
    return;
  }
  if (field === 'durationMs') {
    // TLEN — длительность в миллисекундах (часто отсутствует или неверна,
    // поэтому это лишь запасной источник, реальный анализ её перезапишет)
    const n = parseInt(text, 10);
    if (n > 1000 && n < 3600 * 1000 && meta.durationSec == null) meta.durationSec = n / 1000;
    return;
  }
  meta[field] = field === 'genre' ? normalizeGenre(text) : text;
}

/** "(13)Pop" → "Pop"; числовой код → название жанра ID3v1. */
function normalizeGenre(text) {
  const m = text.match(/^\((\d+)\)/);
  if (m) {
    const name = ID3V1_GENRES[+m[1]] || '';
    const rest = text.replace(/^\(\d+\)\s*/, '').trim();
    return rest || name;
  }
  if (/^\d+$/.test(text.trim())) return ID3V1_GENRES[+text.trim()] || '';
  return text.trim();
}
