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

// A small Standard MIDI File reader: what the catalogue says about a song (its length, its tracks with notes,
// its tempo and metre changes). It reads, never writes, and refuses anything that is not a plain SMF.

const DEFAULT_TEMPO = 500000; // microseconds per quarter note: 120 bpm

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

const u32 = (bytes, pos) => ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
const u16 = (bytes, pos) => (bytes[pos] << 8) | bytes[pos + 1];

/**
 * Parses [bytes] (a Buffer or Uint8Array). Returns
 * `{ format, division, tracks: [{ name, notes, channels, low, high, endTick }], tempos: [[tick, bpm]],
 *    metres: [[tick, numerator, denominator]], keys: [[tick, sharps, minor]], endTick }`,
 * where endTick is the last note-off (the music's end) and tracks lists every track, empty ones included.
 */
export function parseMidi(bytes) {
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') throw new Error('not a MIDI file');
  const headerLength = u32(bytes, 4);
  if (headerLength < 6) throw new Error('short MIDI header');
  const format = u16(bytes, 8);
  const trackCount = u16(bytes, 10);
  const division = u16(bytes, 12);
  if (format > 2) throw new Error(`unknown MIDI format ${format}`);
  if (division & 0x8000) throw new Error('SMPTE time division is not supported');
  if (division === 0) throw new Error('zero time division');
  let pos = 8 + headerLength;
  const tracks = [];
  const tempos = [];
  const metres = [];
  const keys = [];
  let endTick = 0;
  for (let t = 0; t < trackCount; t++) {
    if (pos + 8 > bytes.length || String.fromCharCode(...bytes.subarray(pos, pos + 4)) !== 'MTrk') {
      throw new Error(`track ${t + 1} is missing`);
    }
    const length = u32(bytes, pos + 4);
    const end = pos + 8 + length;
    if (end > bytes.length) throw new Error(`track ${t + 1} is truncated`);
    const track = { name: null, notes: 0, channels: [], low: null, high: null, endTick: 0 };
    const channels = new Set();
    let p = pos + 8;
    let tick = 0;
    let status = 0;
    while (p < end) {
      let delta;
      [delta, p] = readVarLen(bytes, p, end);
      tick += delta;
      let b = bytes[p];
      if (b >= 0x80) {
        p++;
      } else if (status === 0) {
        throw new Error('running status without a status byte');
      } else {
        b = status; // running status: the data byte stays
      }
      if (b === 0xff) {
        const type = bytes[p++];
        let len;
        [len, p] = readVarLen(bytes, p, end);
        const data = bytes.subarray(p, p + len);
        p += len;
        if (type === 0x2f) break; // end of track
        if (type === 0x03 && track.name === null) track.name = Buffer.from(data).toString('latin1');
        if (type === 0x51 && len === 3) {
          const micros = (data[0] << 16) | (data[1] << 8) | data[2];
          if (micros > 0) tempos.push([tick, 60000000 / micros]);
        }
        if (type === 0x58 && len >= 2) metres.push([tick, data[0], 2 ** data[1]]);
        if (type === 0x59 && len === 2) keys.push([tick, (data[0] << 24) >> 24, data[1]]);
        status = 0;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        let len;
        [len, p] = readVarLen(bytes, p, end);
        p += len;
        status = 0;
        continue;
      }
      if (b < 0x80 || b > 0xef) throw new Error(`unexpected status byte ${b.toString(16)}`);
      status = b;
      const kind = b & 0xf0;
      const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
      const d1 = bytes[p];
      const d2 = dataBytes === 2 ? bytes[p + 1] : 0;
      p += dataBytes;
      if (p > end) throw new Error('truncated event');
      if (kind === 0x90 && d2 > 0) {
        track.notes++;
        channels.add(b & 0x0f);
        track.low = track.low === null ? d1 : Math.min(track.low, d1);
        track.high = track.high === null ? d1 : Math.max(track.high, d1);
      }
      if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        track.endTick = Math.max(track.endTick, tick);
      }
    }
    track.channels = [...channels].sort((a, b) => a - b);
    tracks.push(track);
    endTick = Math.max(endTick, track.endTick);
    pos = end;
  }
  const byTick = (a, b) => a[0] - b[0];
  return { format, division, tracks, tempos: tempos.sort(byTick), metres: metres.sort(byTick), keys: keys.sort(byTick), endTick };
}

/** The tempo changes that matter: sorted, the last at a tick counts, repeats of the running tempo dropped, 120 at 0. */
export function tempoMap(midi) {
  const points = [];
  for (const [tick, bpm] of midi.tempos) {
    if (points.length > 0 && points[points.length - 1][0] === tick) points.pop();
    points.push([tick, bpm]);
  }
  if (points.length === 0 || points[0][0] !== 0) points.unshift([0, 60000000 / DEFAULT_TEMPO]);
  return points.filter((point, i) => i === 0 || Math.abs(point[1] - points[i - 1][1]) > 1e-9);
}

/** Seconds from the start to [tick] with [midi]'s tempo map. */
export function secondsAt(midi, tick) {
  const map = tempoMap(midi);
  let seconds = 0;
  for (let i = 0; i < map.length; i++) {
    const [start, bpm] = map[i];
    if (tick <= start) break;
    const next = i + 1 < map.length ? Math.min(map[i + 1][0], tick) : tick;
    seconds += ((next - start) / midi.division) * (60 / bpm);
  }
  return seconds;
}

/** True when the metre changes after the start (the app's sheet view then shows falling notes only). */
export function metreChanges(midi) {
  const distinct = [];
  for (const [tick, numerator, denominator] of midi.metres) {
    const last = distinct[distinct.length - 1];
    if (last && last[0] === tick) distinct.pop();
    const previous = distinct[distinct.length - 1];
    if (!previous || previous[1] !== numerator || previous[2] !== denominator) distinct.push([tick, numerator, denominator]);
  }
  return distinct.length > 1;
}
