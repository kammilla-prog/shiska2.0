// ── Шишка: headless-тесты логики (Node, без браузера) ────────────────────
// Проверяют: автотеги по признакам, генерацию подборки (уникальность,
// переход T→D, интервал повторов), разбор ID3, неизменность истории при
// правке тегов (FR-05 / AC-04). Аудио-плеер и синтез проверяются в браузере.

// Шим localStorage для store.js
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.error(`  FAIL  ${name}`); }
}

// ── 1. Автотегирование (tags.js) ─────────────────────────────────────────
console.log('\n[1] Автотегирование');
const { scoreTags, effectiveTags } = await import('../js/tags.js');

const energetic = scoreTags(
  { genre: 'Dance', title: 'Party', artist: '' },
  { rmsMean: 0.22, rmsCv: 0.9, zcrMean: 0.25, tempoBpm: 140, rmsP90: 0.3, rmsP10: 0.1, crest: 3, lowRatio: 0.8 },
);
check('энергичный трек получает тег energetic', energetic[0].id === 'energetic');
check('назначен не один тег', energetic.length >= 1 && energetic.length <= 3);
check('уверенность в диапазоне 0..1', energetic.every(t => t.conf > 0 && t.conf <= 1));

const calm = scoreTags(
  { genre: 'Ambient', title: 'Sleep', artist: '' },
  { rmsMean: 0.02, rmsCv: 0.15, zcrMean: 0.03, tempoBpm: 62, rmsP90: 0.03, rmsP10: 0.015, crest: 2, lowRatio: 0.9 },
);
check('тихий ровный трек — calm или background', ['calm', 'background', 'thoughtful'].includes(calm[0].id));

const byGenreOnly = scoreTags({ genre: 'Jazz', title: '', artist: '' }, null);
check('без аудио теги ставятся по метаданным', byGenreOnly.length >= 1 && byGenreOnly[0].conf > 0);

const empty = scoreTags({}, null);
check('совсем без данных — хотя бы один тег', empty.length >= 1);

// ── 2. Генерация подборки (playlist.js) ──────────────────────────────────
console.log('\n[2] Подборка');
const { generatePlaylist } = await import('../js/playlist.js');

const mk = (id, tags) => ({
  id, affinity: {},
  userTags: null,
  autoTags: tags.map(t => ({ id: t, conf: 0.7 })),
});

const lib = [
  mk('a1', ['energetic']), mk('a2', ['energetic', 'motivating']), mk('a3', ['energetic']),
  mk('a4', ['energetic']), mk('a5', ['energetic']), mk('a6', ['energetic']),
  mk('b1', ['calm']), mk('b2', ['calm']), mk('b3', ['calm', 'thoughtful']),
  mk('b4', ['calm']), mk('b5', ['calm']), mk('b6', ['calm']),
  mk('mix1', ['energetic', 'calm']), mk('mix2', ['calm', 'energetic']),
];

// Поддержка настроения
const r1 = generatePlaylist(lib, 'energetic', null, 20);
check('без желаемого: только треки с тегом', r1.items.every(id => {
  const t = lib.find(x => x.id === id);
  return t.autoTags.some(x => x.id === 'energetic');
}));
check('без желаемого: все подходящие в подборке', r1.items.length === 8); // 6 «чистых» + 2 микса
check('без желаемого: без дублей', new Set(r1.items).size === r1.items.length);
check('нет fallback', r1.usedFallback === false);

// Переход T→D
let okZone = true, okUnique = true;
for (let trial = 0; trial < 30; trial++) {
  const r = generatePlaylist(lib, 'energetic', 'calm', 20);
  if (new Set(r.items).size !== r.items.length) okUnique = false;
  // треки с только-energetic должны попасть в первые ~65% (зона blend 60%)
  const zone = Math.ceil(r.items.length * 0.65);
  r.items.slice(zone).forEach(id => {
    const t = lib.find(x => x.id === id);
    const onlyEnergetic = t.autoTags.some(x => x.id === 'energetic') && !t.autoTags.some(x => x.id === 'calm');
    if (onlyEnergetic) okZone = false;
  });
  // в подборке должны быть оба типа
  const hasE = r.items.some(id => lib.find(x => x.id === id).autoTags.some(t2 => t2.id === 'energetic'));
  const hasC = r.items.some(id => lib.find(x => x.id === id).autoTags.some(t2 => t2.id === 'calm'));
  if (!hasE || !hasC) okZone = false;
}
check('переход T→D: без дублей в 30 запусках', okUnique);
check('переход T→D: «от T к D» + оба типа в подборке', okZone);

// Интервал повторов: пул из 3 треков, длина 30 → повторы неизбежны,
// enforceGap должен разводить их на расстояние >= gap (когда возможно)
const tinyLib = [mk('x1', ['happy']), mk('x2', ['happy']), mk('x3', ['happy'])];
{
  // Симулируем «зацикленную» очередь вручную: проверяем enforceGap через публичный API
  // на подменённой библиотеке, где дубли дает blend (mix в обоих пулах).
  const dupLib = Array.from({ length: 6 }, (_, i) => mk(`d${i}`, ['sad', 'happy']));
  let ok = true;
  for (let trial = 0; trial < 30; trial++) {
    const r = generatePlaylist(dupLib, 'sad', 'happy', 3);
    // дубликаты id в списке должны стоять не ближе 3 позиций
    const pos = new Map();
    r.items.forEach((id, i) => {
      if (pos.has(id) && i - pos.get(id) - 1 < 3) ok = false;
      pos.set(id, i);
    });
  }
  check('интервал повторов: дубликаты разводятся (gap=3)', ok);
}

// Пустой пул → fallback
const r3 = generatePlaylist([mk('z1', ['sad'])], 'happy', null, 20);
check('пустой пул: fallback на всю библиотеку', r3.usedFallback === true && r3.items.length === 1);

// Ручной тег главнее авто
const t1 = mk('u1', ['sad']);
t1.userTags = ['happy'];
const et = effectiveTags(t1);
check('userTags приоритетнее autoTags (D5)', et.length === 1 && et[0].id === 'happy' && et[0].source === 'user');

// ── 3. ID3-парсер (id3.js) ───────────────────────────────────────────────
console.log('\n[3] ID3');
const { parseID3 } = await import('../js/id3.js');

function u32be(n) { return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
function syncsafe(n) {
  return new Uint8Array([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; }
function utf16le(s) {
  const enc = new TextEncoder().encode(s); // UTF-8 → декодируем → UTF-16LE вручную
  const out = new Uint8Array(2 + enc.length * 2 + 2);
  out[0] = 0xff; out[1] = 0xfe;
  let j = 2;
  const dec = new TextDecoder().decode(enc);
  for (const ch of dec) { const c = ch.codePointAt(0); out[j++] = c & 0xff; out[j++] = (c >> 8) & 0xff; }
  out[j++] = 0; out[j++] = 0;
  return out.subarray(0, j);
}
function frameV23(id, payload) {
  const b = new Uint8Array(10 + payload.length);
  b.set(latin1(id), 0);
  b.set(u32be(payload.length), 4);
  b.set(payload, 10);
  return b;
}
function frameV24(id, payload) {
  const b = new Uint8Array(10 + payload.length);
  b.set(latin1(id), 0);
  b.set(syncsafe(payload.length), 4);
  b.set(payload, 10);
  return b;
}
function id3Head(frames, ver) {
  const size = frames.reduce((s, f) => s + f.length, 0);
  const head = new Uint8Array(10);
  head.set(latin1('ID3'), 0); head[3] = ver; head[4] = 0; head[5] = 0;
  head.set(syncsafe(size), 6);
  return head;
}
function fakeFile(bytes, name) {
  return {
    name,
    size: bytes.length,
    slice: (a, b2) => new Blob([bytes.subarray(a, b2 === undefined ? bytes.length : b2)]),
  };
}
const blobStore = new Map();
globalThis.Blob = globalThis.Blob || class {};
// Blob.arrayBuffer есть в Node 18+; у нас файл строится из Blob — ок.

// Конкатенация Uint8Array (flat() типизированные массивы не разворачивает)
function concat(...arrs) {
  const len = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

// ID3v2.3
{
  const f1 = frameV23('TIT2', new Uint8Array([1, ...utf16le('Тестовая песня')]));
  const f2 = frameV23('TPE1', latin1('\0Камила Cover Band')); // latin1 с кириллицей — прочтётся как 1252-мусор, проверяем только непустоту
  const f2ok = frameV23('TPE1', latin1('\0Good Band'));
  const f3 = frameV23('TCON', latin1('\0(17)'));
  const f4 = frameV23('TBPM', latin1('\0' + '128'));
  const f5 = frameV23('TLEN', latin1('\0' + '215000'));
  const frames = [f1, f2ok, f3, f4, f5];
  const size = frames.reduce((s, f) => s + f.length, 0);
  const head = new Uint8Array(10);
  head.set(latin1('ID3'), 0); head[3] = 3; head[4] = 0; head[5] = 0;
  head.set(syncsafe(size), 6);
  const mp3 = concat(head, ...frames, latin1('\xff\xfb\x90\x00'));
  const meta = await parseID3(fakeFile(mp3, 'x.mp3'));
  check('v2.3: TIT2 UTF-16LE прочитан', meta.title === 'Тестовая песня');
  check('v2.3: TPE1 latin1 прочитан', meta.artist === 'Good Band');
  check('v2.3: жанр (17) → Rock', meta.genre === 'Rock');
  check('v2.3: TBPM → 128', meta.bpm === 128);
  check('v2.3: TLEN → длительность 215 с', meta.durationSec === 215);
}

// ID3v2.4 (syncsafe размеры фреймов)
{
  const f1 = frameV24('TIT2', new Uint8Array([3, ...new TextEncoder().encode('V24 Song')]));
  const f2 = frameV24('TPE1', new Uint8Array([3, ...new TextEncoder().encode('V24 Artist')]));
  const frames = [f1, f2];
  const size = frames.reduce((s, f) => s + f.length, 0);
  const head = new Uint8Array(10);
  head.set(latin1('ID3'), 0); head[3] = 4; head[4] = 0; head[5] = 0;
  head.set(syncsafe(size), 6);
  const mp3 = concat(head, ...frames, latin1('\xff\xfb\x90\x00'));
  const meta = await parseID3(fakeFile(mp3, 'v24.mp3'));
  check('v2.4: syncsafe-размеры, текст прочитан', meta.title === 'V24 Song' && meta.artist === 'V24 Artist');
}

// ID3v1 фолбэк
{
  const tag = new Uint8Array(128);
  tag.set(latin1('TAG'), 0);
  tag.set(latin1('Old Song'.padEnd(30, '\0')), 3);
  tag.set(latin1('Old Artist'.padEnd(30, '\0')), 33);
  tag.set(latin1('Old Album'.padEnd(30, '\0')), 63);
  tag[127] = 18; // Techno
  const mp3 = concat(latin1('\xff\xfb'), tag);
  const meta = await parseID3(fakeFile(mp3, 'old.mp3'));
  check('v1: фолбэк по последним 128 байтам', meta.title === 'Old Song' && meta.artist === 'Old Artist');
  check('v1: жанр по коду 18 → Techno', meta.genre === 'Techno');
}

// Файл без тегов → имя файла как название
{
  const meta = await parseID3(fakeFile(latin1('\xff\xfb\x90\x00'), 'Just A Name.mp3'));
  check('без тегов: название из имени файла', meta.title === 'Just A Name');
}

// ── 4. История/рейтинг при правке тегов (store.js, FR-05 / AC-04) ────────
console.log('\n[4] FR-05: правка тегов и история');
const st = await import('../js/store.js');
st.store.load();
st.store.addTracks([{
  id: 'fr5', source: 'user', fileName: 'fr5.mp3', title: 'FR5', artist: '', album: '',
  genre: '', bpm: null, durationSec: 100, features: null,
  autoTags: [{ id: 'energetic', conf: 0.7 }],
  userTags: null, tagsEditedAt: null,
  history: { plays: 3, skips: 1, completions: 2, lastPlayedAt: 111 },
  affinity: { energetic: 5 },
}]);

st.store.recordPlayStart('fr5');
st.store.recordCompletion('fr5');
const before = { ...st.store.getTrack('fr5').history };
const affBefore = { ...st.store.getTrack('fr5').affinity };

st.store.setUserTags('fr5', ['calm', 'sad']);   // правка тегов
const after = st.store.getTrack('fr5');
check('теги сохранены (AC-04)', JSON.stringify(after.userTags) === JSON.stringify(['calm', 'sad']));
check('история не сброшена (AC-04)', JSON.stringify(after.history) === JSON.stringify(before));
check('рейтинг (affinity) не сброшен (AC-04)', JSON.stringify(after.affinity) === JSON.stringify(affBefore));
check('новые теги видны как ручные', effectiveTags(after).map(t => t.id).join(',') === 'calm,sad');

// Перезагрузка: данные живут в localStorage
const st2 = await import('../js/store.js?reload2');
st2.store.load();
const reloaded = st2.store.getTrack('fr5');
check('после «перезагрузки» теги и история на месте', reloaded.userTags[0] === 'calm' && reloaded.history.plays === before.plays);

// Удержание (D5 v1): partial растит listened, счётчики не трогает
st.store.recordListen('fr5', 'partial', 0.25);
const hU = st.store.getTrack('fr5').history;
check('partial: удержание выросло, счётчики не тронуты',
  hU.listened > before.listened && hU.plays === before.plays &&
  hU.completions === before.completions && hU.skips === before.skips);

// Миграция: у старой истории без listened при загрузке появляется оценка
mem.set('shishka.v1', JSON.stringify({
  tracks: { lg: { id: 'lg', history: { plays: 2, skips: 0, completions: 1, lastPlayedAt: 1 } } },
  order: ['lg'], settings: {},
}));
const st3 = await import('../js/store.js?reload3');
st3.store.load();
const lg = st3.store.getTrack('lg');
check('миграция: старой истории добавлен listened (≈1.55)',
  lg && typeof lg.history.listened === 'number' && Math.abs(lg.history.listened - 1.55) < 1e-9);

// ── 5. Рейтинг прослушиваний 1..5 «шишек» (rating.js, D5 v1) ─────────────
console.log('\n[5] Рейтинг «шишками» (удержание)');
const { computeRatings, sortTracks, conesHtml, estimateListened } = await import('../js/rating.js');

const mkT = (id, h) => ({ id, title: id, history: h });

{
  // Без истории — рейтинга нет
  const lib = { a: mkT('a', { plays: 0, skips: 0, completions: 0, listened: 0 }) };
  const r = computeRatings(lib, ['a']);
  check('без прослушиваний рейтинга нет', r.get('a').rating === null);
  conesHtml(null); // не падает
  check('иконки-шишки рендерятся', conesHtml(4).includes('svg') && conesHtml(4).split('<svg').length === 6);
}

{
  // Единственный слушанный трек → нейтральные 3
  const lib = {
    a: mkT('a', { plays: 1, skips: 0, completions: 0, listened: 0.4 }),
    b: mkT('b', { plays: 0, skips: 0, completions: 0, listened: 0 }),
  };
  const r = computeRatings(lib, ['a', 'b']);
  check('единственный слушанный трек — нейтральные 3', r.get('a').rating === 3 && r.get('b').rating === null);
}

{
  // Удержание важнее числа запусков: 2 полных прослушивания бьют 5 беглых
  const lib = {
    top:   mkT('top',   { plays: 2, skips: 0, completions: 1, listened: 1.9 }), // raw 2.4
    many:  mkT('many',  { plays: 5, skips: 0, completions: 0, listened: 0.5 }), // raw 0.5
    skip:  mkT('skip',  { plays: 4, skips: 4, completions: 0, listened: 0.2 }), // raw −1.8
    fresh: mkT('fresh', { plays: 0, skips: 0, completions: 0, listened: 0 }),
  };
  const r = computeRatings(lib, ['top', 'many', 'skip', 'fresh']);
  check('два запуска с полным удержанием = 5', r.get('top').rating === 5);
  check('пять беглых запусков — середина (3)', r.get('many').rating === 3);
  check('одни пропуски = 1', r.get('skip').rating === 1);
  check('без истории — без рейтинга', r.get('fresh').rating === null);

  // Сортировка «сначала слушаемые»: по рейтингу, без истории — в конец
  const order = ['top', 'many', 'skip', 'fresh'];
  const sorted = sortTracks(order.map(id => lib[id]), order, 'rating', r).map(t => t.id);
  check('сортировка по рейтингу: top первым', sorted[0] === 'top');
  check('без рейтинга — в конце', sorted[sorted.length - 1] === 'fresh');
  check('порядок убывания рейтинга', sorted.indexOf('many') < sorted.indexOf('skip'));

  // Сортировка по названию — по-русски
  const libRu = { б: mkT('б', { plays: 0 }), а: mkT('а', { plays: 0 }) };
  const sortedRu = sortTracks([libRu['б'], libRu['а']], ['б', 'а'], 'title', r).map(t => t.id);
  check('сортировка по названию (ru)', sortedRu[0] === 'а');
}

{
  // Одинаковое число запусков, разное удержание — решает именно оно
  const lib = {
    hi:  mkT('hi',  { plays: 3, skips: 0, completions: 1, listened: 2.7 }), // raw 3.2
    mid: mkT('mid', { plays: 3, skips: 0, completions: 0, listened: 1.5 }), // raw 1.5
    lo:  mkT('lo',  { plays: 3, skips: 0, completions: 0, listened: 0.6 }), // raw 0.6
  };
  const r = computeRatings(lib, ['hi', 'mid', 'lo']);
  check('высокое удержание = 5', r.get('hi').rating === 5);
  check('середина по удержанию = 2', r.get('mid').rating === 2);
  check('низкое удержание = 1', r.get('lo').rating === 1);
  const sorted = sortTracks(['hi', 'mid', 'lo'].map(id => lib[id]), ['hi', 'mid', 'lo'], 'rating', r).map(t => t.id);
  check('сортировка: hi → mid → lo', sorted.join(',') === 'hi,mid,lo');
}

{
  // Симметрия: равные raw → нейтральные 3 (max == min)
  const lib = {
    x: mkT('x', { plays: 1, skips: 0, completions: 1, listened: 1 }), // raw 1.5
    y: mkT('y', { plays: 1, skips: 0, completions: 1, listened: 1 }),
  };
  const r = computeRatings(lib, ['x', 'y']);
  check('max == min → нейтральные 3', r.get('x').rating === 3 && r.get('y').rating === 3);
}

{
  // Старые данные без listened — оценка по счётчикам
  check('оценка listened: 2 дослушивания + 1 пропуск на 3 запуска → 2.0',
    estimateListened({ plays: 3, skips: 1, completions: 2 }) === 2.0);
  const lib = { legacy: mkT('legacy', { plays: 3, skips: 1, completions: 2 }) }; // raw 2.0+1−0.5 = 2.5
  const r = computeRatings(lib, ['legacy']);
  check('легаси-история даёт raw 2.5', Math.abs(r.get('legacy').raw - 2.5) < 1e-9);
}

// ── 6. Кириллица в ID3 enc=0 (CP1251 / UTF-8 без BOM) ────────────────────
console.log('\n[6] Кириллица в ID3');
{
  // CP1251: «Грустная»
  const cp1251 = [0xC3, 0xF0, 0xF3, 0xF1, 0xF2, 0xED, 0xE0, 0xFF];
  const f = frameV23('TIT2', new Uint8Array([0, ...cp1251]));
  const head = id3Head([f], 3);
  const meta = await parseID3(fakeFile(concat(head, f, latin1('\xff\xfb')), 'ru1.mp3'));
  check('enc=0 + CP1251 → «Грустная»', meta.title === 'Грустная');
}
{
  // UTF-8 без BOM: «Грустная»
  const utf8 = [0xD0, 0x93, 0xD1, 0x80, 0xD1, 0x83, 0xD1, 0x81, 0xD1, 0x82, 0xD0, 0xBD, 0xD0, 0xB0, 0xD1, 0x8F];
  const f = frameV23('TIT2', new Uint8Array([0, ...utf8]));
  const head = id3Head([f], 3);
  const meta = await parseID3(fakeFile(concat(head, f, latin1('\xff\xfb')), 'ru2.mp3'));
  check('enc=0 + UTF-8 без BOM → «Грустная»', meta.title === 'Грустная');
}
{
  // Латиница с одиночным высоким байтом остаётся latin1
  const f = frameV23('TIT2', new Uint8Array([0, ...[0x42, 0x65, 0x79, 0x6F, 0x6E, 0x63, 0xE9]])); // "Beyonc" + é
  const head = id3Head([f], 3);
  const meta = await parseID3(fakeFile(concat(head, f, latin1('\xff\xfb')), 'la.mp3'));
  check('latin1 не ломается эвристикой', meta.title === 'Beyonc\u00e9');
}

// ── 7. Аудио между сессиями (audiostore.js, Node-безопасность) ───────────
console.log('\n[7] Хранилище аудио (IndexedDB)');
const au = await import('../js/audiostore.js');
check('без indexedDB: getAudio → null', (await au.getAudio('x')) === null);
check('без indexedDB: putAudio → false', (await au.putAudio('x', {})) === false);
check('без indexedDB: deleteAudio → false', (await au.deleteAudio('x')) === false);
check('без indexedDB: hydrateAudio → 0', (await au.hydrateAudio(['a'], () => {})) === 0);

// ── 8. Дым-тест app.js: стаб DOM + сверка id (регрессия пустой библиотеки) ─
console.log('\n[8] Дым-тест app.js');
const { readFileSync } = await import('node:fs');
const elsCache = new Map();
function fakeEl() {
  return {
    addEventListener() {}, removeEventListener() {},
    hidden: false, dataset: {}, value: '', textContent: '', innerHTML: '',
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    focus() {}, setSelectionRange() {}, click() {},
  };
}
globalThis.document = {
  documentElement: { dataset: {} },
  querySelector: (sel) => { if (!elsCache.has(sel)) elsCache.set(sel, fakeEl()); return elsCache.get(sel); },
  querySelectorAll: () => [],
};
globalThis.Audio = class {
  addEventListener() {}
  play() { return Promise.resolve(); }
  pause() {}
};
const renderErrors = [];
const origConsoleError = console.error;
console.error = (...a) => { renderErrors.push(a.map(String).join(' ')); };
let importOk = true;
try {
  await import('../js/app.js'); // инициализация и первый рендер — на верхнем уровне
} catch (e) {
  importOk = false;
  renderErrors.push(`import failed: ${e && e.message}`);
}
console.error = origConsoleError;
check('app.js импортируется, первый рендер без ошибок', importOk && renderErrors.length === 0);
if (renderErrors.length) console.error('   ' + renderErrors.join('\n   '));

// Каждый $('#id') из app.js должен существовать: в index.html или в шаблонах app.js
const htmlSrc = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const appSrc = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const defined = new Set([...htmlSrc.matchAll(/id="([\w-]+)"/g)].map(m => m[1]));
for (const m of appSrc.matchAll(/id="([\w-]+)"/g)) defined.add(m[1]);
const usedIds = [...new Set([...appSrc.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]))];
const missingIds = usedIds.filter(id => !defined.has(id));
check(`все ${usedIds.length} #id из app.js есть в разметке`, missingIds.length === 0);
if (missingIds.length) console.error('   не найдены: ' + missingIds.join(', '));

// ── 9. Кнопка «назад»: правило 5 секунд (4 / 5 / 6) + повтор одной песни ─
console.log('\n[9] Правило «назад»: 5 секунд + повтор одной композиции');
const { prevDecision, endedAction, PREV_RESTART_SEC, setRepeatOne, isRepeatOne, getPlayer } = await import('../js/player.js');
check('порог ровно 5 секунд', PREV_RESTART_SEC === 5);
check('4 с → предыдущая композиция', prevDecision(4, 1) === 'previous');
check('5 с → предыдущая композиция (ровно 5 — предыдущая)', prevDecision(5, 1) === 'previous');
check('6 с → текущая в начало', prevDecision(6, 1) === 'restart');
check('большая позиция → в начало даже при наличии предыдущей', prevDecision(200, 3) === 'restart');
check('≤5 с, но предыдущей нет → в начало', prevDecision(3, 0) === 'restart');
check('endedAction: повтор включён → repeat', endedAction(true) === 'repeat');
check('endedAction: повтор выключен → next', endedAction(false) === 'next');
setRepeatOne(true);
check('repeat-one включается (состояние плеера)', isRepeatOne() === true && getPlayer().repeatOne === true);
setRepeatOne(false);
check('repeat-one выключается', isRepeatOne() === false && getPlayer().repeatOne === false);

// ── 10. Сортировка по частоте прослушивания ──────────────────────────────
console.log('\n[10] Сортировка по частоте');
{
  const lib = {
    few:   mkT('few',   { plays: 1, skips: 0, completions: 0, listened: 1 }),
    many:  mkT('many',  { plays: 9, skips: 0, completions: 0, listened: 8 }),
    mid:   mkT('mid',   { plays: 4, skips: 0, completions: 0, listened: 3 }),
    fresh: mkT('fresh', { plays: 0, skips: 0, completions: 0, listened: 0 }),
  };
  const r = computeRatings(lib, ['few', 'many', 'mid', 'fresh']);
  const sorted = sortTracks(['few', 'many', 'mid', 'fresh'].map(id => lib[id]), ['few', 'many', 'mid', 'fresh'], 'plays', r).map(t => t.id);
  check('по частоте: many → mid → few → fresh', sorted.join(',') === 'many,mid,few,fresh');
}

// ── 11. Настроения v2 (moods.js) ─────────────────────────────────────────
console.log('\n[11] Настроения');
{
  const { MOODS, tagLabel } = await import('../js/moods.js');
  const { TAGS } = await import('../js/tags.js');
  check('8 настроений (7 по списку + Меланхоличное)', MOODS.length === 8);
  const labels = MOODS.map(m => m.label);
  const sortedLabels = [...labels].sort((a, b) => a.localeCompare(b, 'ru'));
  check('настроения в алфавитном порядке', labels.join('|') === sortedLabels.join('|'));
  check('все внутренние теги имеют настроение',
    TAGS.every(t => MOODS.some(m => m.tagId === t.id)));
  check('id настроений уникальны', new Set(MOODS.map(m => m.tagId)).size === MOODS.length);
  check('подпись по id тега', tagLabel('energetic') === 'Боевое' && tagLabel('background') === 'Фоновое');
}

// ── 12. Шесть тем (themes.js) ────────────────────────────────────────────
console.log('\n[12] Темы');
{
  const { THEMES, DEFAULT_THEME, themeById } = await import('../js/themes.js');
  check('ровно 6 тем', THEMES.length === 6);
  check('названия тем', THEMES.map(t => t.label).join('|') === 'Весна|Лето|Осень|Зима|Светлая|Тёмная');
  check('id тем уникальны', new Set(THEMES.map(t => t.id)).size === 6);
  check('тема по умолчанию существует', !!themeById(DEFAULT_THEME));
  check('у каждой темы есть палитра из 3 цветов', THEMES.every(t => t.colors.length === 3));
}

// ── 13. Полное удаление трека из store ───────────────────────────────────
console.log('\n[13] store.removeTrack');
{
  const st4 = await import('../js/store.js?remove');
  st4.store.load();
  st4.store.addTracks([{
    id: 'del1', source: 'user', fileName: 'del.mp3', title: 'Del', artist: '',
    durationSec: 100, autoTags: [{ id: 'calm', conf: 0.7 }],
    history: { plays: 1, skips: 0, completions: 0, listened: 1, lastPlayedAt: 1 },
    affinity: {},
  }]);
  st4.store.setAudioUrl('del1', 'blob:fake');
  st4.store.session.playlistIds = ['del1', 'other'];
  st4.store.removeTrack('del1');
  check('трек удалён из tracks', !st4.store.getTrack('del1'));
  check('id убран из order', !st4.store.state.order.includes('del1'));
  check('objectURL убран', !st4.store.hasAudio('del1'));
  check('id убран из подборки сессии', !st4.store.session.playlistIds.includes('del1'));
  st4.store.recordListen('del1', 'completion', 1); // не должна падать
  check('запись события по удалённому треку — no-op', !st4.store.getTrack('del1'));
}

// ── 14. Честное удаление оригинала (files.js) ────────────────────────────
console.log('\n[14] Удаление оригинала');
{
  // ВАЖНО: files.js импортирует базовый store.js — тест должен использовать
  // тот же экземпляр модуля (без query-суффикса), иначе треки «не видны».
  const st5 = await import('../js/store.js');
  const fs5 = await import('../js/files.js');
  st5.store.addTracks([
    { id: 'demo1', source: 'demo', fileName: 'd.wav', title: 'Demo', autoTags: [], history: { plays: 0 } },
    { id: 'user1', source: 'user', fileName: 'u.mp3', title: 'User', autoTags: [], history: { plays: 0 } },
  ]);
  const demoRes = await fs5.deleteOriginal('demo1');
  check('демо: ок, оригинала файла нет', demoRes.ok === true && demoRes.removedOriginal === false);
  const userRes = await fs5.deleteOriginal('user1'); // в Node нет IndexedDB → handle отсутствует
  check('файл без handle: ok:false (не имитируем успех)', userRes.ok === false && userRes.reason === 'no-handle');
  check('композиция сохранена в библиотеке', !!st5.store.getTrack('user1'));
  check('аудио-расширения распознаются', fs5.isAudioFile('x.mp3') && fs5.isAudioFile('y.FLAC') && !fs5.isAudioFile('notes.txt'));
}

// ── 15. Сортировка готовой подборки (порядок, не состав) ─────────────────
console.log('\n[15] Сортировка подборки');
{
  const { PLAYLIST_SORTS, sortPlaylistIds, DEFAULT_PLAYLIST_SORT } = await import('../js/playlist-sort.js');
  const lib = {
    a: { id: 'a', title: 'Бета', durationSec: 200, history: { plays: 1 } },
    b: { id: 'b', title: 'Альфа', durationSec: 100, history: { plays: 9 } },
    c: { id: 'c', title: 'Гамма', durationSec: 300, history: { plays: 4 } },
  };
  const ids = ['a', 'b', 'c'];
  check('6 вариантов сортировки', PLAYLIST_SORTS.length === 6);
  check('mood — исходный порядок рекомендаций', sortPlaylistIds(ids, lib, 'mood').join(',') === 'a,b,c');
  check('по алфавиту (ru)', sortPlaylistIds(ids, lib, 'title').join(',') === 'b,a,c');
  check('сначала популярные (по history.plays)', sortPlaylistIds(ids, lib, 'popular').join(',') === 'b,c,a');
  check('сначала непопулярные', sortPlaylistIds(ids, lib, 'unpopular').join(',') === 'a,c,b');
  check('сначала короткие', sortPlaylistIds(ids, lib, 'duration-asc').join(',') === 'b,a,c');
  check('сначала длинные', sortPlaylistIds(ids, lib, 'duration-desc').join(',') === 'c,a,b');
  const sorted = sortPlaylistIds(ids, lib, 'popular');
  check('состав не меняется, исходный массив не тронут',
    [...sorted].sort().join(',') === 'a,b,c' && ids.join(',') === 'a,b,c');
  check('по умолчанию — соответствие настроению', DEFAULT_PLAYLIST_SORT === 'mood');
}

// ── 16. Фильтр и группировка библиотеки по тегам ─────────────────────────
console.log('\n[16] Фильтр и группировка по тегам');
{
  const { filterByTag, groupByTag, uniqueCount } = await import('../js/library-view.js');
  const mkTagTrack = (id, auto, user) => ({ id, autoTags: auto.map(t => ({ id: t, conf: 0.7 })), userTags: user || null });
  const tracks = [
    mkTagTrack('t1', ['energetic', 'happy']),
    mkTagTrack('t2', ['calm']),
    mkTagTrack('t3', ['sad'], ['happy']), // ручной тег переопределяет авто
  ];
  const energetic = filterByTag(tracks, 'energetic');
  check('фильтр по тегу: только композиции с тегом', energetic.length === 1 && energetic[0].id === 't1');
  const happy = filterByTag(tracks, 'happy');
  check('фильтр учитывает ручные теги (user > auto)', happy.length === 2 && happy.map(t => t.id).join(',') === 't1,t3');
  check('фильтр null → все композиции', filterByTag(tracks, null).length === 3);
  const groups = groupByTag(tracks);
  const labels = groups.map(g => g.label);
  const sortedLabels = [...labels].sort((a, b) => a.localeCompare(b, 'ru'));
  check('группы в алфавитном порядке', labels.join('|') === sortedLabels.join('|'));
  check('пустые группы скрыты', groups.every(g => g.items.length > 0));
  const happyGroup = groups.find(g => g.tagId === 'happy');
  check('композиция с несколькими тегами показывается в обеих группах', happyGroup.items.length === 2);
  check('общий счётчик — уникальные id, без дублей', uniqueCount(tracks) === 3 && uniqueCount(happyGroup.items) === 2);
  const sadGroup = groups.find(g => g.tagId === 'sad');
  check('t3 не в «Грустное»: userTags переопределили авто-тег', !sadGroup || !sadGroup.items.some(t => t.id === 't3'));
}

// ── 17. Редактирование тегов: сохранить / отмена / сброс к авто ──────────
console.log('\n[17] Редактирование тегов');
{
  const st6 = await import('../js/store.js?edits');
  st6.store.load();
  st6.store.addTracks([{
    id: 'edit1', source: 'user', fileName: 'e.mp3', title: 'Edit',
    autoTags: [{ id: 'calm', conf: 0.8 }], userTags: null,
    history: { plays: 5, skips: 1, completions: 3, listened: 4.2, lastPlayedAt: 1 },
    affinity: { calm: 4 },
  }]);
  const histBefore = JSON.stringify(st6.store.getTrack('edit1').history);

  // Сохранить новые теги
  st6.store.setUserTags('edit1', ['energetic', 'happy']);
  const t1 = st6.store.getTrack('edit1');
  check('сохранение: эффективные теги — ручные', effectiveTags(t1).map(x => x.id).join(',') === 'energetic,happy');
  check('сохранение не трогает историю и удержание', JSON.stringify(t1.history) === histBefore);

  // Перезагрузка приложения: теги на месте
  const st6b = await import('../js/store.js?edits2');
  st6b.store.load();
  check('теги сохраняются после перезагрузки', st6b.store.getTrack('edit1').userTags.join(',') === 'energetic,happy');
  check('история сохраняется после перезагрузки', JSON.stringify(st6b.store.getTrack('edit1').history) === histBefore);

  // Отмена (на уровне UI Nothing-save): сохранённые теги не меняются
  check('отмена не меняет сохранённые теги', st6b.store.getTrack('edit1').userTags.join(',') === 'energetic,happy');

  // Сброс к автоматическим
  st6b.store.setUserTags('edit1', null);
  const t2 = st6b.store.getTrack('edit1');
  check('сброс возвращает автоматические теги', effectiveTags(t2).map(x => x.id).join(',') === 'calm');
  check('сброс не трогает историю и affinity',
    JSON.stringify(t2.history) === histBefore && JSON.stringify(t2.affinity) === JSON.stringify({ calm: 4 }));
}

// ── 18. XSS-защита: экранирование пользовательских строк (utils.js) ─────
console.log('\n[18] XSS-защита (escapeHtml)');
{
  const { escapeHtml } = await import('../js/utils.js');
  const xss1 = '<script>alert(1)</script>';
  const xss2 = '<img src=x onerror=alert(1)>';
  const xss3 = '"><script>alert(1)</script>';
  check('script-тег экранируется', !escapeHtml(xss1).includes('<script') && escapeHtml(xss1).includes('&lt;script&gt;'));
  check('img onerror экранируется', !escapeHtml(xss2).includes('<img') && escapeHtml(xss2).includes('&lt;img'));
  check('кавычки и script в атрибуте экранируются', !escapeHtml(xss3).includes('<script') && escapeHtml(xss3).includes('&quot;'));
  check('обычный текст не изменяется', escapeHtml('Нормальная песня') === 'Нормальная песня');
  check('амперсанд и кавычки экранируются', escapeHtml('a&b"c\'d') === 'a&amp;b&quot;c&#39;d');
}

// ── Итог ─────────────────────────────────────────────────────────────────
console.log(`\nИтог: ${passed} ok, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
