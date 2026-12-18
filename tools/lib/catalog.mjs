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

// What the catalogue may hold: shared by build-catalog.mjs (which writes it), verify.mjs (which checks it) and
// licence-report.mjs (which explains it).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CATALOG = path.join(ROOT, 'catalog', 'v1', 'catalog.json');
export const SCHEMA = 1;

/**
 * The only licences a song may have: each lets anyone copy and share the file, also commercially, with no technical
 * locks. A song keeps the version its author published it under (see README.md, "Which licence version (Mutopia)").
 */
export const LICENCES = [
  { id: 'CC-PDDC', name: 'Public Domain (Creative Commons Public Domain Dedication)', url: 'https://creativecommons.org/licenses/publicdomain/' },
  { id: 'CC0-1.0', name: 'CC0 1.0 Universal (public domain dedication)', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { id: 'CC-BY-2.5', name: 'Creative Commons Attribution 2.5 Generic', url: 'https://creativecommons.org/licenses/by/2.5/' },
  { id: 'CC-BY-3.0', name: 'Creative Commons Attribution 3.0 Unported', url: 'https://creativecommons.org/licenses/by/3.0/' },
  { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0 International', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'CC-BY-SA-2.5', name: 'Creative Commons Attribution-ShareAlike 2.5 Generic', url: 'https://creativecommons.org/licenses/by-sa/2.5/' },
  { id: 'CC-BY-SA-3.0', name: 'Creative Commons Attribution-ShareAlike 3.0 Unported', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  { id: 'CC-BY-SA-3.0-DE', name: 'Creative Commons Attribution-ShareAlike 3.0 Germany', url: 'https://creativecommons.org/licenses/by-sa/3.0/de/' },
  { id: 'CC-BY-SA-4.0', name: 'Creative Commons Attribution-ShareAlike 4.0 International', url: 'https://creativecommons.org/licenses/by-sa/4.0/' }
];
/** Licences that ask for nothing: the typesetter gave up every right. */
export const PUBLIC_DOMAIN = new Set(['CC-PDDC', 'CC0-1.0']);
export const LICENCE_IDS = new Set(LICENCES.map((licence) => licence.id));

/** A song's id: lower-case words joined by hyphens ("mutopia-804-1"). */
export const SONG_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A file inside a pack: a plain MIDI file name, never a path. */
export const MIDI_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.mid$/;
/** A pack: packs/<collection>/<composer>/<work>.7z. */
export const PACK_PATH = /^packs\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9][a-z0-9._-]{0,99}\.7z$/;
/** The text file each pack carries next to its MIDI files. */
export const NOTICE = 'NOTICE.txt';
/** No MIDI file of the collection comes near this; the app refuses bigger entries too. */
export const MAX_FILE_BYTES = 4 << 20;

export const SEVEN_ZIP = process.env.SEVEN_ZIP ?? (process.platform === 'win32' ? 'C:\\Program Files\\7-Zip\\7z.exe' : '7z');

/** Packs the same input to the same bytes: LZMA2 with a 1 MB dictionary, one thread, no times or attributes. */
export const SEVEN_ZIP_ADD = ['a', '-t7z', '-m0=LZMA2:d=1m', '-mx=9', '-mmt=1', '-ms=on', '-mhc=on', '-mhe=off',
  '-mtm=off', '-mtc=off', '-mta=off', '-mtr=off', '-bd', '-bso0', '-bsp0'];

export const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** Runs 7-Zip with [argv]; throws with its output when it fails. */
export function sevenZip(argv, options = {}) {
  const result = spawnSync(SEVEN_ZIP, argv, { maxBuffer: 64 << 20, input: '', ...options });
  if (result.error) throw new Error(`7-Zip could not run (${SEVEN_ZIP}): ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`7-Zip failed (${argv.slice(0, 2).join(' ')}): ${String(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout;
}

/** The entries of pack [file] as 7-Zip lists them: [{ path, size, folder, encrypted }]. */
export function listPack(file) {
  const text = sevenZip(['l', '-slt', '-ba', file]).toString('utf8');
  const entries = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const fields = Object.fromEntries(block.split(/\r?\n/).map((line) => {
      const i = line.indexOf(' = ');
      return i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 3)];
    }));
    if (fields.Path === undefined) continue;
    entries.push({
      path: fields.Path,
      size: Number(fields.Size ?? 0),
      folder: fields.Folder === '+' || (fields.Attributes ?? '').startsWith('D'),
      encrypted: fields.Encrypted === '+'
    });
  }
  return entries;
}

/** The bytes of entry [name] of pack [file]. */
export const readEntry = (file, name) => sevenZip(['e', '-so', '-bd', file, name]);

/** Writes [value] as the catalogue's JSON: one song per line, so a change shows as a one-line diff. */
export function formatCatalog(value) {
  const { songs, ...rest } = value;
  const head = JSON.stringify(rest, null, 2);
  const lines = songs.map((song) => `    ${JSON.stringify(song)}`);
  return `${head.slice(0, -2)},\n  "songs": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

/** Natural order of song ids: "mutopia-5" before "mutopia-75" before "mutopia-804-1". */
export function compareIds(a, b) {
  const pa = a.split('-');
  const pb = b.split('-');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = /^\d+$/.test(pa[i]);
    const nb = /^\d+$/.test(pb[i]);
    if (na && nb && Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) - Number(pb[i]);
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** Reads a JSON file of this repository. */
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
