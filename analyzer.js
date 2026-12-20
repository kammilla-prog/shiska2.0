// ── Шишка: аудиоанализ и признаки для автотегирования (DESIGN.md D3) ─────
// Декодирует файл, считает RMS/пик-фактор/ZCR/энергию полос/оценку темпа.
// Это эвристика v0 без ML; тональность (мажор/минор) не определяем.
//
// Надёжность: decodeAudioData в Chromium изредка «зависает» на отдельных
// MP3, поэтому декодирование идёт с тайм-аутом и в отдельном контексте на
// файл; при неудаче трек получает теги только по метаданным.

export const ANALYZE_SECONDS = 90; // анализируем не более 90 секунд трека
export const DECODE_TIMEOUT_MS = 45000;
export const MAX_ANALYZE_BYTES = 120 * 1024 * 1024; // больше — только метаданные

/** Гонка промиса с тайм-аутом (проигравший промис не роняет приложение). */
export function withTimeout(promise, ms, label = 'операция') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Не дождались: ${label} (${ms} мс)`)), ms);
    promise.then(
      v => { clearTimeout(t); resolve(v); },
      e => { clearTimeout(t); reject(e); },
    );
  });
}

/**
 * Декодирует аудиофайл в AudioBuffer. Свежий AudioContext на вызов:
 * зависший декод не влияет на следующие файлы. Бросает и по ошибке
 * декодирования, и по тайм-ауту.
 */
export async function decodeAudio(blob, timeoutMs = DECODE_TIMEOUT_MS) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('WebAudio недоступен');
  const ctx = new AC();
  try {
    const arrayBuf = await blob.arrayBuffer();
    const decoded = ctx.decodeAudioData(arrayBuf);
    decoded.catch(() => {}); // поздний отказ (например, после close) не должен падать в консоль
    return await withTimeout(decoded, timeoutMs, 'декодирование аудио');
  } finally {
    try { ctx.close(); } catch { /* не критично */ }
  }
}

/**
 * Считает признаки из готового AudioBuffer (синхронно, без WebAudio-вызовов).
 * @returns {{features:object|null, durationSec:number}}
 */
export function computeFeatures(audioBuffer) {
  const sr = audioBuffer.sampleRate;
  const n = audioBuffer.length;

  // Моно-даунмикс
  const mono = new Float32Array(n);
  const ch = audioBuffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += data[i] / ch;
  }

  // Окно анализа: пропускаем первые 5% (часто тишина/интро), берём до ANALYZE_SECONDS
  const start = Math.floor(n * 0.05);
  const len = Math.min(n - start, ANALYZE_SECONDS * sr);
  if (len < sr) {
    return { features: null, durationSec: audioBuffer.duration };
  }

  const HOP = 1024; // ~23 мс при 44.1 кГц
  const winRms = [];
  const winZcr = [];
  const winLow = [];  // энергия низкочастотной части окна

  let lp = 0;              // однополюсный ФНЧ, срез ~ fср = 0.12*sr/(2π) ≈ 850 Гц
  const lpA = 0.12;
  const seg = mono.subarray(start, start + len);

  let peak = 0;
  for (let w = 0; w + HOP <= seg.length; w += HOP) {
    let sumSq = 0, zc = 0, lowSq = 0;
    const end = w + HOP;
    for (let i = w; i < end; i++) {
      const x = seg[i];
      sumSq += x * x;
      lp += lpA * (x - lp);
      lowSq += lp * lp;
      if (i > w && ((x >= 0 && seg[i - 1] < 0) || (x < 0 && seg[i - 1] >= 0))) zc++;
      const ax = x < 0 ? -x : x;
      if (ax > peak) peak = ax;
    }
    const rms = Math.sqrt(sumSq / HOP);
    winRms.push(rms);
    winZcr.push(zc / HOP);
    winLow.push(Math.sqrt(lowSq / HOP));
  }

  if (winRms.length < 20) {
    return { features: null, durationSec: audioBuffer.duration };
  }

  // Статистика RMS
  const rmsMean = mean(winRms);
  const sorted = [...winRms].sort((a, b) => a - b);
  const rmsP90 = sorted[Math.floor(sorted.length * 0.9)];
  const rmsP10 = sorted[Math.floor(sorted.length * 0.1)];
  const rmsCv = rmsMean > 0 ? std(winRms) / rmsMean : 0; // коэффициент вариации (ровность)
  const crest = rmsMean > 0 ? peak / rmsMean : 1;         // пик-фактор (динамика)

  const zcrMean = mean(winZcr);
  const lowRatio = rmsMean > 0 ? clamp(mean(winLow) / rmsMean, 0, 1.5) : 0;

  // Оценка темпа: автокорреляция onset-огибающей (положительная часть роста RMS)
  const hopSec = HOP / sr;
  const onset = new Float32Array(winRms.length);
  for (let i = 1; i < winRms.length; i++) {
    onset[i] = Math.max(0, winRms[i] - winRms[i - 1]);
  }
  const tempoBpm = estimateTempo(onset, hopSec);

  return {
    features: { rmsMean, rmsP90, rmsP10, rmsCv, crest, zcrMean, lowRatio, tempoBpm },
    durationSec: audioBuffer.duration,
  };
}

/** Удобная обёртка: декодировать + посчитать признаки. */
export async function analyzeAudio(blob, audioCtx) {
  const buf = audioCtx
    ? await audioCtx.decodeAudioData(await blob.arrayBuffer())
    : await decodeAudio(blob);
  return computeFeatures(buf);
}

function estimateTempo(onset, hopSec) {
  const m = mean(onset);
  if (m <= 0) return 0;
  const d = Float32Array.from(onset, v => v - m);
  const energy = (() => { let s = 0; for (const v of d) s += v * v; return s; })();
  if (energy <= 0) return 0;

  // BPM 60–180 → период 1.0–0.333 с → лаг в окнах
  const minLag = Math.max(2, Math.floor(0.333 / hopSec));
  const maxLag = Math.min(d.length - 1, Math.ceil(1.0 / hopSec));
  let bestLag = 0, bestScore = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < d.length; i++) s += d[i] * d[i + lag];
    s /= energy;
    // лёгкий приоритет более длинных периодов (чтобы не ловить октаву вверх)
    s *= 1 + 0.08 * ((lag - minLag) / Math.max(1, maxLag - minLag));
    if (s > bestScore) { bestScore = s; bestLag = lag; }
  }
  if (!bestLag || bestScore < 0.02) return 0; // ритм не выражен
  let bpm = 60 / (bestLag * hopSec);
  while (bpm > 180) bpm /= 2;
  while (bpm < 60) bpm *= 2;
  return Math.round(bpm);
}

function mean(a) { let s = 0; for (const v of a) s += v; return s / a.length; }
function std(a) { const m = mean(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return Math.sqrt(s / a.length); }
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
