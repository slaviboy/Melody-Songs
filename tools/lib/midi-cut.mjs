/*
 * Copyright (c) 2026 Stanislav Georgiev.
 * All rights reserved.
 *
 * Unauthorized copying, modification, distribution, or use of this
 * software without prior written permission is prohibited,
 * except as permitted by applicable law.
 *
 * This software is provided "AS IS", without warranty of any kind.
 */

// Cuts one piece out of a Standard MIDI File that holds several (a prelude and its fugue, a theme and its variations):
// the events from tick `from` up to tick `to`, moved to start at 0. What was set before `from` carries to the start:
// the tempo, the time and key signatures, and each channel's instrument, controllers (the volume, the pedals…) and
// pitch bend. Notes struck before `from` are left out; a note still held at `to` stops there, and so does a pedal.
// A track whose notes all fall outside the piece is left out; tracks that never had notes (the tempo track, the names
// and the copyright) stay, with their names and texts. The same input always gives the same bytes.

/** Reads a variable-length quantity at [pos]; returns [value, next position]. */
function readVarLen(bytes, pos, end) {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (pos >= end) throw new Error('truncated variable-length value');
    const b = bytes[pos++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return [value, pos];
  }
  throw new Error('variable-length value longer than 4 bytes');
}

function varLen(value) {
  const out = [value & 0x7f];
  for (let v = value >>> 7; v > 0; v >>>= 7) out.unshift((v & 0x7f) | 0x80);
  return out;
}

const u32 = (bytes, pos) => ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
const u16 = (bytes, pos) => (bytes[pos] << 8) | bytes[pos + 1];

/** Meta events that hold a setting: the last one before the piece carries to its start. */
const SETTINGS = new Set([0x51, 0x58, 0x59]); // tempo, time signature, key signature
/** Meta events at the file's start that describe a track: kept in every piece (text, copyright, names, port). */
const DESCRIPTIONS = new Set([0x01, 0x02, 0x03, 0x04, 0x20, 0x21]);
const SUSTAIN = 64;

/** The events of one track: `{ tick, data }`, data being the event's bytes with its status byte (no running status). */
function readTrack(bytes, start, end) {
  const events = [];
  let pos = start;
  let tick = 0;
  let status = 0;
  while (pos < end) {
    let delta;
    [delta, pos] = readVarLen(bytes, pos, end);
    tick += delta;
    let b = bytes[pos];
    if (b >= 0x80) pos++;
    else if (status === 0) throw new Error('running status without a status byte');
    else b = status;
    if (b === 0xff) {
      const type = bytes[pos++];
      let length;
      const lengthAt = pos;
      [length, pos] = readVarLen(bytes, pos, end);
      const data = [0xff, type, ...bytes.subarray(lengthAt, pos), ...bytes.subarray(pos, pos + length)];
      pos += length;
      status = 0;
      if (type === 0x2f) break;
      events.push({ tick, data, meta: type });
      continue;
    }
    if (b === 0xf0 || b === 0xf7) {
      let length;
      const lengthAt = pos;
      [length, pos] = readVarLen(bytes, pos, end);
      events.push({ tick, data: [b, ...bytes.subarray(lengthAt, pos), ...bytes.subarray(pos, pos + length)], sysex: true });
      pos += length;
      status = 0;
      continue;
    }
    if (b < 0x80 || b > 0xef) throw new Error(`unexpected status byte ${b.toString(16)}`);
    status = b;
    const kind = b & 0xf0;
    const size = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
    if (pos + size > end) throw new Error('truncated event');
    events.push({ tick, data: [b, ...bytes.subarray(pos, pos + size)] });
    pos += size;
  }
  return events;
}

const isNoteOn = (e) => !e.meta && !e.sysex && (e.data[0] & 0xf0) === 0x90 && e.data[2] > 0;
const isNoteOff = (e) => !e.meta && !e.sysex && ((e.data[0] & 0xf0) === 0x80 || ((e.data[0] & 0xf0) === 0x90 && e.data[2] === 0));

/** The setting an event holds, for carrying it to the piece's start; null for notes and the rest. */
function settingKey(e) {
  if (e.meta !== undefined) return SETTINGS.has(e.meta) ? `meta ${e.meta}` : null;
  if (e.sysex) return null;
  const kind = e.data[0] & 0xf0;
  const channel = e.data[0] & 0x0f;
  if (kind === 0xb0) return e.data[1] < 120 ? `cc ${channel} ${e.data[1]}` : null; // 120–127 are channel modes
  if (kind === 0xc0) return `program ${channel}`;
  if (kind === 0xd0) return `pressure ${channel}`;
  if (kind === 0xe0) return `bend ${channel}`;
  return null;
}

/** One track's part of the piece; null when the track had notes and the piece keeps none of them. */
function cutTrack(events, from, to) {
  const head = []; // the track's names and texts from the file's start
  const carried = new Map(); // setting -> its last event before the piece
  const body = [];
  const atStart = new Set(); // settings the piece sets itself at its first tick
  const sounding = new Map(); // "channel key" -> queue of whether each struck note is kept
  const pedal = new Map(); // channel -> sustain pedal value
  let hadNotes = false;
  let keptNotes = 0;
  for (const e of events) {
    const inside = e.tick >= from && e.tick < to;
    if (isNoteOn(e)) {
      hadNotes = true;
      const key = `${e.data[0] & 0x0f} ${e.data[1]}`;
      if (!sounding.has(key)) sounding.set(key, []);
      sounding.get(key).push(inside);
      if (inside) {
        body.push({ tick: e.tick - from, data: e.data });
        keptNotes++;
      }
      continue;
    }
    if (isNoteOff(e)) {
      const queue = sounding.get(`${e.data[0] & 0x0f} ${e.data[1]}`);
      const kept = queue && queue.length > 0 ? queue.shift() : inside;
      if (kept && e.tick >= from) body.push({ tick: Math.min(e.tick, to) - from, data: e.data, off: true });
      continue;
    }
    const setting = settingKey(e);
    if (e.tick < from) {
      if (setting) carried.set(setting, e);
      else if (e.tick === 0 && ((e.meta !== undefined && DESCRIPTIONS.has(e.meta)) || e.sysex)) head.push({ tick: 0, data: e.data });
      if (setting?.startsWith('cc ') && e.data[1] === SUSTAIN) pedal.set(e.data[0] & 0x0f, e.data[2]);
      continue;
    }
    if (!inside) continue;
    if (e.tick === from && setting) atStart.add(setting);
    if (setting?.startsWith('cc ') && e.data[1] === SUSTAIN) pedal.set(e.data[0] & 0x0f, e.data[2]);
    body.push({ tick: e.tick - from, data: e.data });
  }
  if (hadNotes && keptNotes === 0) return null;
  const length = Number.isFinite(to) ? to - from : Infinity;
  // Notes still held at the piece's end stop there, and so does the sustain pedal.
  if (Number.isFinite(length)) {
    for (const [key, queue] of sounding) {
      const [channel, note] = key.split(' ').map(Number);
      for (const kept of queue) if (kept) body.push({ tick: length, data: [0x80 | channel, note, 0], off: true });
    }
    for (const [channel, value] of pedal) if (value >= 64) body.push({ tick: length, data: [0xb0 | channel, SUSTAIN, 0] });
  }
  const settings = [...carried].filter(([key]) => !atStart.has(key)).map(([, e]) => ({ tick: 0, data: e.data }));
  // Stable order: names first, then the carried settings, then the piece's own events by tick (a note's end before a
  // new note at the same tick keeps a repeated key sounding twice).
  body.sort((a, b) => a.tick - b.tick || (b.off ? 1 : 0) - (a.off ? 1 : 0));
  return [...head, ...settings, ...body];
}

/** [bytes] (a format 0 or 1 Standard MIDI File) cut to the ticks from [from] up to [to] (Infinity: its end). */
export function cutMidi(bytes, from = 0, to = Infinity) {
  if (!(Number.isInteger(from) && from >= 0) || !(to === Infinity || (Number.isInteger(to) && to > from))) {
    throw new Error(`bad cut ${from}..${to}`);
  }
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') throw new Error('not a MIDI file');
  const headerLength = u32(bytes, 4);
  const format = u16(bytes, 8);
  const trackCount = u16(bytes, 10);
  const division = u16(bytes, 12);
  if (format > 1) throw new Error(`MIDI format ${format} is not cut`);
  if (division & 0x8000) throw new Error('SMPTE time division is not supported');
  let pos = 8 + headerLength;
  const tracks = [];
  for (let t = 0; t < trackCount; t++) {
    if (String.fromCharCode(...bytes.subarray(pos, pos + 4)) !== 'MTrk') throw new Error(`track ${t + 1} is missing`);
    const length = u32(bytes, pos + 4);
    const end = pos + 8 + length;
    if (end > bytes.length) throw new Error(`track ${t + 1} is truncated`);
    const cut = cutTrack(readTrack(bytes, pos + 8, end), from, to);
    if (cut) tracks.push(cut);
    pos = end;
  }
  if (!tracks.some((track) => track.some(isNoteOn))) throw new Error(`no notes between ticks ${from} and ${to}`);
  const chunks = [Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, tracks.length >> 8, tracks.length & 0xff,
    division >> 8, division & 0xff])];
  for (const events of tracks) {
    const body = [];
    let last = 0;
    for (const e of events) {
      body.push(...varLen(e.tick - last), ...e.data);
      last = e.tick;
    }
    body.push(0, 0xff, 0x2f, 0); // end of track, at its last event
    const length = body.length;
    chunks.push(Buffer.from([0x4d, 0x54, 0x72, 0x6b, length >>> 24, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff]));
    chunks.push(Buffer.from(body));
  }
  return Buffer.concat(chunks);
}
