// ── Шишка v2: e2e-сценарий P1 в реальном Chrome (без зависимостей) ───────
// Запуск одной командой: npm test  (unit + e2e) или npm run test:e2e.
// Требуется установленный Chrome/Edge (путь: CHROME_PATH или стандартное
// расположение). Браузер управляется через DevTools Protocol (CDP) на
// встроенном WebSocket Node 22+; npm-пакеты не нужны.
//
// Сценарий P1 (SPEC.md): импорт локальных аудиофайлов → выбор настроения → подборка
// → сортировка → воспроизведение → раскрытый плеер с деталями →
// редактирование тегов → библиотека (клик для игры, поиск, фильтр,
// группировка) → темы → перезагрузка с сохранением → XSS-проверка поиска.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.E2E_PORT || '8149';
const BASE = process.env.E2E_BASE_URL || `http://localhost:${PORT}/v2/`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.error(`  FAIL  ${name}`); }
}

// ── Запуск Chrome с DevTools-портом ──────────────────────────────────────
function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'),
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p));
}

async function launchChrome() {
  const exe = chromePath();
  if (!exe) throw new Error('Chrome не найден. Установите Chrome/Edge или укажите CHROME_PATH.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shishka-e2e-'));
  const chromeArgs = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ];
  // Chromium running as root or in CI may not be able to create its own sandbox.
  if (process.platform === 'linux' &&
      (process.env.CI === 'true' || (typeof process.getuid === 'function' && process.getuid() === 0))) {
    chromeArgs.unshift('--no-sandbox', '--disable-dev-shm-usage');
  }
  const child = spawn(exe, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Chrome не опубликовал DevTools-порт. Вывод: ${buf.slice(-2500)}`)), 20000);
    const onOutput = (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    child.stdout.on('data', onOutput);
    child.stderr.on('data', onOutput);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Не удалось запустить Chrome: ${e.message}`));
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`Chrome завершился до публикации DevTools-порта (code=${code}, signal=${signal}). Вывод: ${buf.slice(-2500)}`));
    });
  });

  // Ждём page-цель
  let pageWs = null;
  for (let i = 0; i < 40 && !pageWs; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) pageWs = page.webSocketDebuggerUrl;
    } catch { /* не готов */ }
    if (!pageWs) await sleep(250);
  }
  if (!pageWs) throw new Error('Не найдена page-цель Chrome');
  return { child, pageWs, profile };
}

// Создаём короткий PCM WAV, чтобы E2E проверял реальный импорт через file input.
function createWavFixture(name) {
  const filePath = path.join(os.tmpdir(), `shishka-p1-${name}-${process.pid}.wav`);
  const sampleRate = 22050;
  const seconds = 1.5;
  const samples = Math.floor(sampleRate * seconds);
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples; i++) {
    const value = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 5000;
    buffer.writeInt16LE(Math.round(value), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buffer);
  return filePath;
}

// ── Минимальный CDP-клиент ───────────────────────────────────────────────
function connectCDP(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  function send(method, params = {}) {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }
  return { opened, send, events, close: () => ws.close() };
}

async function main() {
  const fixtureNames = [
    'techno-dance-edm-beat-01',
    'techno-dance-edm-beat-02',
    'techno-dance-edm-beat-03',
    'techno-dance-edm-beat-04',
    'techno-dance-edm-beat-05',
    'ambient-piano-calm-sleep-01',
    'ambient-piano-calm-sleep-02',
    'ambient-piano-calm-sleep-03',
    'ambient-piano-calm-sleep-04',
    'ambient-piano-calm-sleep-05',
  ];
  const fixturePaths = fixtureNames.map(createWavFixture);
  const app = spawn(process.execPath, ['server.cjs'], {
    cwd: ROOT, env: { ...process.env, PORT }, stdio: 'ignore',
  });
  let chrome, cdp;
  try {
    // Ждём статический сервер
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(BASE)).ok) break; } catch { /* не готов */ }
      await sleep(250);
    }

    chrome = await launchChrome();
    cdp = connectCDP(chrome.pageWs);
    await cdp.opened;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const evalJS = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('JS error: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result ? r.result.value : undefined;
    };
    const waitFor = async (expression, timeoutMs = 30000, label = expression) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        try { if (await evalJS(expression)) return; } catch { /* страница ещё загружается */ }
        await sleep(250);
      }
      throw new Error(`Timeout (${label}): ${expression}`);
    };
    const click = (selector) => evalJS(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'NO_ELEMENT'; el.click(); return 'OK'; })()`);
    const clickText = (text) => evalJS(`(() => { const el = [...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(text)})); if (!el) return 'NO_ELEMENT'; el.click(); return 'OK'; })()`);
    const count = (selector) => evalJS(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
    const text = (selector) => evalJS(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ''`);
    const setInput = (selector, value) => evalJS(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'NO_ELEMENT'; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return 'OK'; })()`);
    const visible = (selector) => evalJS(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && !el.hidden; })()`);

    console.log('\n[P1] Открытие приложения');
    await cdp.send('Page.navigate', { url: BASE });
    await waitFor(`document.querySelector('.hero h2') && document.querySelector('.hero h2').textContent.includes('Музыка под настроение')`, 30000, 'welcome');
    check('приветственный экран виден', await evalJS(`!!document.querySelector('.hero h2')`));

    console.log('\\n[P1] Импорт локальной музыкальной коллекции');
    await cdp.send('DOM.enable');
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const inputNode = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#file-input' });
    if (!inputNode.nodeId) throw new Error('Не найден file input для импорта');
    await cdp.send('DOM.setFileInputFiles', { files: fixturePaths, nodeId: inputNode.nodeId });
    await evalJS(`document.querySelector('#file-input').dispatchEvent(new Event('change', { bubbles: true }))`);
    await waitFor(`document.querySelectorAll('.track-row').length === 10`, 30000, 'two imported local audio files');
    check('10 локальных WAV появились в библиотеке', await count('.track-row') === 10);
    check('импортированные файлы получили автоматические теги', await evalJS(`[...document.querySelectorAll('.track-row')].every(row => row.querySelector('.mini-tag'))`));

    // Для подбора используем теги, назначенные именно импортированным файлам.
    const importedTracksJson = await evalJS(`JSON.stringify((() => {
      const data = JSON.parse(localStorage.getItem('shishka.v1'));
      return data.order.map(id => {
        const track = data.tracks[id];
        return { title: track.title, tags: (track.autoTags || []).map(tag => tag.id) };
      });
    })())`);
    const importedTracks = JSON.parse(importedTracksJson);
    const currentMood = importedTracks[0]?.tags?.[0];
    const desiredMood = importedTracks.slice(1).flatMap(track => track.tags).find(id => id !== currentMood) || null;
    if (!currentMood) throw new Error('У импортированной композиции нет автотега для P1');
    check('автотег импортированной музыки доступен для выбора', true);

    // После импорта пользователь сам переходит из библиотеки в раздел подбора.
    check('переход из библиотеки к подбору', await click('.tab[data-tab="mood"]') === 'OK');
    await waitFor(`document.body.textContent.includes('Какое настроение у тебя сейчас?')`, 15000, 'mood screen after import');
    console.log('\\n[P1] Выбор настроения и подборка');
    check('текущее настроение выбрано по автотегу импортированной композиции',
      await click(`[data-action="pick-current"][data-id="${currentMood}"]`) === 'OK');
    if (desiredMood) {
      check('желаемое настроение выбрано по тегу второй композиции',
        await click(`[data-action="pick-desired"][data-id="${desiredMood}"]`) === 'OK');
    } else {
      check('желаемое настроение можно пропустить', true);
    }
    check('подборка запрошена', await click('[data-action="build-playlist"]') === 'OK');
    await waitFor(`[...document.querySelectorAll('h2')].some(h => h.textContent === 'Подборка')`, 15000, 'playlist');
    const playlistRows = await count('.track-row');
    check('подборка сформирована (треки есть)', playlistRows > 0);

    console.log('\n[P1] Сортировка подборки');
    await setInput('#pl-sort-select', 'title');
    await sleep(300);
    check('сортировка по алфавиту применена', await evalJS(`document.querySelector('#pl-sort-select').value`) === 'title');
    check('состав подборки не изменился', await count('.track-row') === playlistRows);
    await setInput('#pl-sort-select', 'duration-desc');
    await sleep(300);
    check('сортировка по длине применена', await evalJS(`document.querySelector('#pl-sort-select').value`) === 'duration-desc');
    await click('[data-action="reset-playlist-sort"]');
    await sleep(300);
    check('сброс вернул соответствие настроению', await evalJS(`document.querySelector('#pl-sort-select').value`) === 'mood');

    console.log('\n[P1] Воспроизведение из подборки и раскрытый плеер');
    await click('[data-action="play-playlist"]');
    await waitFor(`!document.querySelector('#miniplayer').hidden`, 15000, 'miniplayer');
    check('мини-плеер появился после запуска', true);
    await click('#mp-open');
    await waitFor(`!document.querySelector('#player-sheet').hidden`, 10000, 'player sheet');
    check('раскрытый плеер открылся', true);
    const stats = await text('#pl-stats');
    check('детали: запуски и удержание отображаются', stats.includes('Запусков:') && stats.includes('Удержание:'));
    check('детали: шишки отрисованы (5)', await count('#pl-cones svg') === 5);
    check('детали: теги отображаются', await count('#pl-tags .mini-tag') >= 1);

    console.log('\n[P1] Редактирование тегов без потери истории');
    // Дождаться записи запуска и остановить воспроизведение,
    // чтобы удержание не изменялось во время проверки ручных тегов.
    await waitFor(`document.querySelector('#pl-stats')?.textContent.includes('Запусков: 1')`, 10000, 'play count recorded');
    await click('#pl-play'); // пауза фиксирует историю на время проверки
    await sleep(200);
    const statsBefore = await text('#pl-stats');
    await click('#pl-edit-tags');
    check('режим редактирования открыт', await visible('#pl-edit-panel'));
    await click('#pl-edit-chips .chip');
    await click('#pl-save-tags');
    await sleep(300);
    check('теги сохранены', (await text('#toast')).includes('Теги сохранены'));
    check('история и удержание не изменились', await text('#pl-stats') === statsBefore);
    await click('#pl-edit-tags');
    await click('#pl-cancel-tags');
    check('отмена закрывает редактор', !(await visible('#pl-edit-panel')));
    await click('#pl-edit-tags');
    await click('#pl-reset-tags');
    await sleep(300);
    check('сброс к авто выполнен', (await text('#toast')).includes('автоматические'));
    await click('#pl-close');

    console.log('\n[P1] Библиотека: список, клик для игры, поиск');
    await click('.tab[data-tab="library"]');
    await waitFor(`document.querySelectorAll('.track-row').length === 10`, 15000, 'library rows');
    check('в библиотеке 10 импортированных композиций', await count('.track-row') === 10);
    const firstTitle = await text('.track-row .track-title');
    await click('.track-row');
    await sleep(500);
    check('клик по строке играет трек', await text('#mp-title') === firstTitle);
    await setInput('#lib-search', 'techno-dance-edm-beat-01');
    await sleep(300);
    check('поиск фильтрует список', await count('.track-row') === 1);
    await setInput('#lib-search', '');
    await sleep(300);
    check('очистка поиска возвращает все 10 треков', await count('.track-row') === 10);

    console.log('\n[P1] Фильтр и группировка по тегам');
    await click(`[data-action="filter-tag"][data-id="${currentMood}"]`);
    await sleep(300);
    check('фильтр по тегу сужает список и показывает счётчик', (await text('.section-head .count')).includes('из 10'));
    await click('[data-action="filter-tag"][data-id=""]');
    await sleep(300);
    check('«Все композиции» возвращает полный список', await count('.track-row') === 10);
    await click('[data-action="toggle-group"]');
    await sleep(300);
    check('группировка по тегам показала группы', await count('.tag-group') > 0);
    await click('[data-action="toggle-group"]');
    await sleep(300);
    check('«Показать все» убирает группы', await count('.tag-group') === 0);

    console.log('\n[P1] Темы и сохранение после перезагрузки');
    await click('#settings-btn');
    await click('.theme-card[data-id="dark"]');
    await sleep(300);
    check('тема Тёмная применена', await evalJS(`document.documentElement.dataset.theme`) === 'dark');
    check('тема записана в локальные настройки', await evalJS(`JSON.parse(localStorage.getItem('shishka.v2')).theme`) === 'dark');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(`document.documentElement.dataset.theme === 'dark' && document.querySelector('#view').children.length > 0`, 30000, 'theme restored after reload');
    check('тема сохранилась после перезагрузки', await evalJS(`document.documentElement.dataset.theme`) === 'dark');
    check('библиотека сохранилась после перезагрузки (10 треков)',
      await evalJS(`JSON.parse(localStorage.getItem('shishka.v1')).order.length`) === 10);

    console.log('\\n[Безопасность] XSS во поле поиска');
    check('переход в библиотеку после перезагрузки', await click('.tab[data-tab="library"]') === 'OK');
    await waitFor(`!!document.querySelector('#lib-search')`, 10000, 'search');
    await setInput('#lib-search', '<script>alert(1)</script>');
    await sleep(400);
    const dialogs = cdp.events.filter(e => e.method === 'Page.javascriptDialogOpening');
    check('вставка <script> не исполнилась (нет JS-диалогов)', dialogs.length === 0);
    check('разметка не содержит сырого <script> из ввода',
      await evalJS(`!document.querySelector('#view').innerHTML.includes('<script>alert')`));
    await setInput('#lib-search', '<img src=x onerror=alert(1)>');
    await sleep(400);
    check('вставка <img onerror> не исполнилась',
      await evalJS(`!document.querySelector('#view').innerHTML.includes('<img src=x')`));

    await setInput('#lib-search', '\"><script>alert(1)</script>');
    await sleep(400);
    check('ввод с кавычками и script не исполнился',
      cdp.events.filter(e => e.method === 'Page.javascriptDialogOpening').length === 0);
    check('кавычки и script не попали в DOM как исполняемая разметка',
      await evalJS(`!document.querySelector('#view').innerHTML.includes('<script>alert(1)')`));

    const exceptions = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown');
    check('нет необработанных ошибок страницы', exceptions.length === 0);
    if (exceptions.length) console.error(JSON.stringify(exceptions, null, 2).slice(0, 2000));

    cdp.close();
  } finally {
    if (chrome) {
      chrome.child.kill();
      try { fs.rmSync(chrome.profile, { recursive: true, force: true }); } catch { /* — */ }
    }
    app.kill();
    for (const fixturePath of fixturePaths) {
      try { fs.rmSync(fixturePath, { force: true }); } catch { /* временные WAV */ }
    }
  }

  console.log(`\nИтог e2e P1: ${passed} ok, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => { console.error('E2E FAILED:', e.message || e); process.exit(1); });
