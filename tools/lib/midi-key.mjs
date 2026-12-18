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

// Keys by name ("A minor", "C♯ minor", "D♭ major"), and the one change made to a file whose key signature names the
// wrong mode: piano-midi.de's files mark every key as major, so a piece in A minor says C major (the same signature),
// and an app that spells notes by the key writes its G♯ and D♯ as A♭ and E♭. setStartKey sets the key signature at
// the file's start to the song's own key; every other byte stays as it was.

const LETTERS = 'FCGDAEB'; // the line of fifths, from F (one flat's key) to B
const KEY_NAME = /^([A-G])(♯|♭)? (major|minor)$/;

/**
 * The key [name] names ("A minor", "E♭ major"): `{ fifths, minor }`, fifths being its signature's sharps (> 0) or
 * flats (< 0); null when it is not a key's name or its signature would need more than seven.
 */
export function parseKey(name) {
  const match = KEY_NAME.exec(name ?? '');
  if (!match) return null;
  const minor = match[3] === 'minor';
  const alter = match[2] === '♯' ? 1 : match[2] === '♭' ? -1 : 0;
  const fifths = LETTERS.indexOf(match[1]) - 1 + 7 * alter - (minor ? 3 : 0);
  return Math.abs(fifths) <= 7 ? { fifths, minor } : null;
}

/** The name of the key whose signature has [fifths] sharps (> 0) or flats (< 0): "C major", or with [minor] "A minor". */
export function keyName(fifths, minor) {
  const position = fifths + (minor ? 3 : 0) + 1; // on the line of fifths, F at 0
  const letter = LETTERS[((position % 7) + 7) % 7];
  const accidental = ['♭♭', '♭', '', '♯', '♯♯'][Math.floor(position / 7) + 2];
  return `${letter}${accidental} ${minor ? 'minor' : 'major'}`;
}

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
 * A copy of the Standard MIDI File [bytes] whose key signatures at its start (tick 0, in every track) say [fifths] and
 * [minor]: the same length, and every other byte the same. Returns `{ bytes, was }`, was being the start's key as the
 * file had it (`{ fifths, minor }`, from the first track that has one). Throws when the file has none at its start.
 */
export function setStartKey(bytes, fifths, minor) {
  if (!Number.isInteger(fifths) || Math.abs(fifths) > 7) throw new Error(`bad key signature ${fifths}`);
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') throw new Error('not a MIDI file');
  const out = Buffer.from(bytes);
  const trackCount = u16(out, 10);
  let pos = 8 + u32(out, 4);
  let was = null;
  for (let t = 0; t < trackCount; t++) {
    if (pos + 8 > out.length || String.fromCharCode(...out.subarray(pos, pos + 4)) !== 'MTrk') {
      throw new Error(`track ${t + 1} is missing`);
    }
    const end = pos + 8 + u32(out, pos + 4);
    if (end > out.length) throw new Error(`track ${t + 1} is truncated`);
    let at = pos + 8;
    let status = 0;
    while (at < end) {
      const [delta, next] = readVarLen(out, at, end);
      if (delta > 0) break; // past the start: ticks only grow
      at = next;
      const first = out[at];
      if (first === 0xff) {
        const type = out[at + 1];
        const [length, data] = readVarLen(out, at + 2, end);
        if (type === 0x59 && length === 2) {
          was ??= { fifths: (out[data] << 24) >> 24, minor: out[data + 1] === 1 };
          out[data] = fifths & 0xff;
          out[data + 1] = minor ? 1 : 0;
        }
        at = data + length;
      } else if (first === 0xf0 || first === 0xf7) {
        const [length, data] = readVarLen(out, at + 1, end);
        at = data + length;
      } else {
        if (first & 0x80) {
          status = first;
          at += 1;
        } else if (!status) {
          throw new Error(`track ${t + 1}: running status without a status`);
        }
        const kind = status & 0xf0;
        at += kind === 0xc0 || kind === 0xd0 ? 1 : 2;
      }
    }
    pos = end;
  }
  if (!was) throw new Error('the file has no key signature at its start');
  return { bytes: out, was };
}
