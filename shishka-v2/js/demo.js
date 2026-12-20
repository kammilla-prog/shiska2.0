// ── Шишка: демо-библиотека из 10 синтезированных треков ──────────────────
// Нужно для быстрой проверки P1 без своих файлов. Треки синтезируются
// OfflineAudioContext'ом с разными темпом/энергией/яркостью, кодируются в WAV
// и проходят тот же конвейер анализа и автотегирования, что и реальные MP3.

import { computeFeatures } from './analyzer.js';
import { scoreTags } from './tags.js';
import { store, newId } from './store.js';
import { putAudio } from './audiostore.js';

const SR = 22050;

// Профили подобраны так, чтобы автотеги из аудио-признаков разумно совпали
// с жанровыми ключами в метаданных (это демо, а не эталон разметки).
const PROFILES = [
  { title: 'Neon Drive',    artist: 'Кассета-90', genre: 'Synthwave Dance',  bpm: 128, mode: 'minor', root: 110.0, energy: 0.9,  bright: 0.8, dur: 26 },
  { title: 'Iron Run',      artist: 'Вехи',       genre: 'Rock Motivation',  bpm: 148, mode: 'minor', root: 98.0,  energy: 0.95, bright: 0.7, dur: 24 },
  { title: 'Sunrise Park',  artist: 'Мята',       genre: 'Indie Pop Happy',  bpm: 116, mode: 'major', root: 130.8, energy: 0.7,  bright: 0.85, dur: 24 },
  { title: 'Disco Fever',   artist: 'Зеркала',    genre: 'Disco Funk',       bpm: 122, mode: 'major', root: 116.5, energy: 0.8,  bright: 0.9, dur: 24 },
  { title: 'Marathon',      artist: 'Вехи',       genre: 'Epic Sport',       bpm: 140, mode: 'minor', root: 87.3,  energy: 0.85, bright: 0.6, dur: 24 },
  { title: 'Jazz Corner',   artist: 'Дым-клуб',   genre: 'Jazz Mellow',      bpm: 96,  mode: 'major', root: 110.0, energy: 0.45, bright: 0.5, dur: 26 },
  { title: 'Old Letters',   artist: 'Провинция',  genre: 'Folk Indie',       bpm: 84,  mode: 'minor', root: 123.5, energy: 0.4,  bright: 0.45, dur: 26 },
  { title: 'Rain November', artist: 'Провинция',  genre: 'Sad Ballad Piano', bpm: 72,  mode: 'minor', root: 103.8, energy: 0.3,  bright: 0.35, dur: 26 },
  { title: 'Morning Fog',   artist: 'Тихий этаж', genre: 'Lo-Fi Chill',      bpm: 76,  mode: 'major', root: 110.0, energy: 0.28, bright: 0.4, dur: 24 },
  { title: 'Deep Sleep',    artist: 'Тихий этаж', genre: 'Ambient Sleep',    bpm: 60,  mode: 'major', root: 98.0,  energy: 0.15, bright: 0.2, dur: 24 },
];

/** Строит демо-библиотеку: 10 треков с аудио, признаками и автотегами. */
export async function buildDemoLibrary(onProgress = () => {}) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const out = [];

  for (let i = 0; i < PROFILES.length; i++) {
    const p = PROFILES[i];
    onProgress(i, PROFILES.length, p.title);

    const offline = new Ctx(2, Math.ceil(SR * p.dur), SR);
    scheduleTrack(offline, p);
    const rendered = await offline.startRendering();
    const wavBlob = encodeWav(rendered);

    // Признаки считаем прямо с отрендеренного буфера — тот же конвейер,
    // что для реальных файлов, но без повторного декодирования.
    const { features, durationSec } = computeFeatures(rendered);
    const meta = { title: p.title, artist: p.artist, album: 'Демо-библиотека', genre: p.genre, bpm: p.bpm };
    const autoTags = scoreTags(meta, features);

    const id = newId();
    const track = {
      id,
      source: 'demo',
      fileName: `${p.title} (демо).wav`,
      title: `${p.title}`,
      artist: p.artist,
      album: 'Демо-библиотека',
      genre: p.genre,
      bpm: p.bpm,
      durationSec,
      features,
      autoTags,
      userTags: null,
      tagsEditedAt: null,
      history: { plays: 0, skips: 0, completions: 0, listened: 0, lastPlayedAt: null },
      affinity: {},
    };
    store.setAudioUrl(id, URL.createObjectURL(wavBlob));
    putAudio(id, wavBlob); // переживает перезагрузку страницы
    out.push(track);
  }

  onProgress(PROFILES.length, PROFILES.length, '');
  return out;
}

// ── Синтез одного трека ───────────────────────────────────────────────────

function scheduleTrack(ctx, p) {
  const spb = 60 / p.bpm;              // секунд на долю
  const bars = Math.floor(p.dur / (spb * 4));
  const minorThird = Math.pow(2, 3 / 12);
  const majorThird = Math.pow(2, 4 / 12);
  const fifth = Math.pow(2, 7 / 12);
  const third = p.mode === 'minor' ? minorThird : majorThird;
  const scale = p.mode === 'minor' ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];

  const master = ctx.createGain();
  master.gain.value = 0.22 + p.energy * 0.5;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -8;
  comp.ratio.value = 5;
  master.connect(comp).connect(ctx.destination);

  let rng = 12345;
  const rand = () => { rng = (rng * 1103515245 + 12345) & 0x7fffffff; return rng / 0x7fffffff; };

  for (let bar = 0; bar < bars; bar++) {
    const t0 = bar * spb * 4;

    // Бочка: на каждую долю при высокой энергии, иначе на 1 и 3
    const kickBeats = p.energy > 0.55 ? [0, 1, 2, 3] : [0, 2];
    for (const b of kickBeats) kick(ctx, master, t0 + b * spb, 0.55 + p.energy * 0.35);

    // Хэты на слабые восьмые при высокой яркости
    if (p.bright > 0.45) {
      for (let e = 0; e < 8; e++) {
        if (e % 2 === 1) hat(ctx, master, t0 + e * spb / 2, 0.05 + p.bright * 0.09);
      }
    }

    // Бас восьмыми (root → квинта)
    for (let e = 0; e < 8; e++) {
      if (p.energy < 0.35 && e % 4 !== 0) continue;
      const f = p.root * 0.5 * (e === 4 ? fifth : 1);
      bass(ctx, master, t0 + e * spb / 2, f, spb / 2 * 0.9, 0.10 + p.energy * 0.22);
    }

    // Пэд-аккорд на такт
    pad(ctx, master, t0, [p.root, p.root * third, p.root * fifth], spb * 4,
      500 + p.bright * 3800, 0.05 + p.energy * 0.05);

    // Мелодия-пластики при ярком звучании
    if (p.bright > 0.55) {
      for (let e = 0; e < 8; e++) {
        if (rand() < 0.35) {
          const semi = scale[Math.floor(rand() * scale.length)] + (rand() < 0.2 ? 12 : 0);
          pluck(ctx, master, t0 + e * spb / 2, p.root * Math.pow(2, semi / 12) * 2, 0.06 + p.bright * 0.06);
        }
      }
    }
  }
}

function kick(ctx, dest, t, amp) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  g.gain.setValueAtTime(amp, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
  o.connect(g).connect(dest);
  o.start(t); o.stop(t + 0.26);
}

function hat(ctx, dest, t, amp) {
  const len = Math.floor(0.05 * ctx.sampleRate);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 6500;
  const g = ctx.createGain(); g.gain.value = amp;
  src.connect(hp).connect(g).connect(dest);
  src.start(t);
}

function bass(ctx, dest, t, freq, dur, amp) {
  const o = ctx.createOscillator();
  o.type = 'sawtooth'; o.frequency.value = freq;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 240; lp.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + 0.01);
  g.gain.setTargetAtTime(0.0001, t + dur * 0.7, dur * 0.2);
  o.connect(lp).connect(g).connect(dest);
  o.start(t); o.stop(t + dur + 0.05);
}

function pad(ctx, dest, t, freqs, dur, cutoff, amp) {
  for (const f of freqs) {
    for (const det of [-4, 4]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f * Math.pow(2, det / 1200);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(amp, t + dur * 0.25);
      g.gain.linearRampToValueAtTime(0.0001, t + dur * 0.98);
      o.connect(lp).connect(g).connect(dest);
      o.start(t); o.stop(t + dur);
    }
  }
}

function pluck(ctx, dest, t, freq, amp) {
  const o = ctx.createOscillator();
  o.type = 'triangle'; o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(amp, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g).connect(dest);
  o.start(t); o.stop(t + 0.4);
}

// ── WAV-кодирование ──────────────────────────────────────────────────────

function encodeWav(audioBuffer) {
  const ch = audioBuffer.numberOfChannels;
  const len = audioBuffer.length;
  const bytes = 44 + len * ch * 2;
  const buf = new ArrayBuffer(bytes);
  const view = new DataView(buf);
  const wstr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  wstr(0, 'RIFF'); view.setUint32(4, bytes - 8, true); wstr(8, 'WAVE');
  wstr(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, ch, true);
  view.setUint32(24, audioBuffer.sampleRate, true);
  view.setUint32(28, audioBuffer.sampleRate * ch * 2, true);
  view.setUint16(32, ch * 2, true);
  view.setUint16(34, 16, true);
  wstr(36, 'data'); view.setUint32(40, len * ch * 2, true);

  const chans = [];
  for (let c = 0; c < ch; c++) chans.push(audioBuffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}
