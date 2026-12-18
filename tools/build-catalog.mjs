#!/usr/bin/env node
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

// Builds packs/ and catalog/v1/catalog.json from:
//   sources/mutopia.json    the pieces to publish: Mutopia id, LilyPond source at the pinned commit, and each MIDI
//                           file's name, size and SHA-256 (Mutopia's own download, byte for byte);
//   sources/pianomidi.json  Bernd Krueger's MIDI files from piano-midi.de (each one's name, size and SHA-256 as the
//                           site serves it) and the songs made of them: a song is a whole file, or one piece cut out
//                           of a file that holds several ("from"/"to", ticks at bar lines). A Mutopia song that a
//                           piano-midi.de song "replaces" (the same piece, played by hand) is not published. A song in
//                           a minor key names it ("key": "A minor"): the files mark every key as major, so the key
//                           signature at the song's start is set to it (the same sharps or flats, its mode changed);
//   sources/composers.json  each composer code's display and sort names (Mutopia's codes);
//   --mutopia <clone>       a clone of github.com/MutopiaProject/MutopiaProject at that commit, with the manifest's
//                           licence commit fetched too: titles and typesetters come from each piece's own LilyPond
//                           header, its licence from the same header at the licence commit (the version it was
//                           published under; README.md, "Which licence version (Mutopia)");
//   --midi <folder>         where the MIDI files are, Mutopia's and piano-midi.de's (searched recursively; found by
//                           size and SHA-256, so names and layout do not matter); may be given more than once;
//   --download <folder>     optional: MIDI files not found under --midi are fetched from mutopiaproject.org and
//                           piano-midi.de into this new folder (one request a second) and checked by SHA-256 the same way.
// The same input gives the same output: packs are byte-identical between builds and the catalogue has no dates.
// A piece whose header names no allowed licence, or whose files are not found, stops the build.
//
// Usage: node tools/build-catalog.mjs --mutopia <clone> --midi <folder> [--midi <folder>…] [--download <folder>] [--prune]
//   --prune removes packs under packs/ that the new catalogue no longer lists.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CATALOG, LICENCES, LICENCE_IDS, MIDI_NAME, NOTICE, ROOT, SCHEMA, SEVEN_ZIP_ADD, compareIds, formatCatalog,
  readJson, sevenZip, sha256
} from './lib/catalog.mjs';
import { metreChanges, parseMidi, secondsAt, tempoMap } from './lib/midi.mjs';
import { cutMidi } from './lib/midi-cut.mjs';
import { keyName, parseKey, setStartKey } from './lib/midi-key.mjs';
import { licenceAt, midiUrl, pieceFolder, pieceUrl, readPiece } from './lib/mutopia.mjs';

const USER_AGENT = 'melody-songs-builder/1.0';

function option(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const clone = option('--mutopia');
const midiRoots = process.argv.flatMap((arg, i) => (arg === '--midi' && process.argv[i + 1] ? [process.argv[i + 1]] : []));
const downloadDir = option('--download');
const prune = process.argv.includes('--prune');
if (!clone || midiRoots.length === 0) {
  console.error('Usage: node tools/build-catalog.mjs --mutopia <clone> --midi <folder> [--download <folder>] [--prune]');
  process.exit(2);
}

const manifest = readJson(path.join(ROOT, 'sources', 'mutopia.json'));
const pianoMidiFile = path.join(ROOT, 'sources', 'pianomidi.json');
const pianomidi = fs.existsSync(pianoMidiFile) ? readJson(pianoMidiFile) : { files: [], songs: [] };
const composerNames = readJson(path.join(ROOT, 'sources', 'composers.json'));
const head = spawnSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
if (head !== manifest.commit) {
  console.error(`The Mutopia clone is at ${head || 'no commit'}, sources/mutopia.json at ${manifest.commit}.`);
  process.exit(1);
}
if (spawnSync('git', ['-C', clone, 'cat-file', '-e', `${manifest.licenceCommit}^{commit}`]).status !== 0) {
  console.error(`The clone lacks the licence commit: git -C <clone> fetch --depth 1 origin ${manifest.licenceCommit}`);
  process.exit(1);
}

// --- Finding the files: by size first (cheap), then by SHA-256. ---------------------------------------------------

const wanted = new Map(); // sha256 -> bytes
for (const piece of manifest.pieces) for (const file of piece.files) wanted.set(file.sha256, file.bytes);
for (const file of pianomidi.files) wanted.set(file.sha256, file.bytes);
const sizes = new Set(wanted.values());
const found = new Map(); // sha256 -> Buffer

function index(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      index(full);
    } else if (item.isFile() && item.name.toLowerCase().endsWith('.mid') && sizes.has(fs.statSync(full).size)) {
      const bytes = fs.readFileSync(full);
      const hash = sha256(bytes);
      if (wanted.has(hash) && !found.has(hash)) found.set(hash, bytes);
    }
  }
}
for (const root of midiRoots) index(root);

async function download(piece) {
  const multiple = piece.files.length > 1;
  const url = midiUrl(piece.ly, multiple);
  const target = path.join(downloadDir, `${piece.id}${multiple ? '-mids.zip' : '.mid'}`);
  if (!fs.existsSync(target)) {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  }
  const members = multiple ? piece.files.map((file) => sevenZip(['e', '-so', '-bd', '-tzip', target, file.name])) : [fs.readFileSync(target)];
  for (const bytes of members) {
    const hash = sha256(bytes);
    if (wanted.has(hash) && !found.has(hash)) found.set(hash, bytes);
  }
}

/** piano-midi.de's file [file], from the site as its own page links it. */
async function downloadPianoMidi(file) {
  const target = path.join(downloadDir, `pianomidi-${file.name}`);
  if (!fs.existsSync(target)) {
    const url = `${pianomidi.download}${file.path}`;
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Referer: `${pianomidi.download}${file.page}` } });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  }
  const bytes = fs.readFileSync(target);
  const hash = sha256(bytes);
  if (wanted.has(hash) && !found.has(hash)) found.set(hash, bytes);
}

const missing = manifest.pieces.filter((piece) => piece.files.some((file) => !found.has(file.sha256)));
const missingPianoMidi = pianomidi.files.filter((file) => !found.has(file.sha256));
if ((missing.length > 0 || missingPianoMidi.length > 0) && downloadDir) {
  fs.mkdirSync(downloadDir, { recursive: true });
  for (const piece of missing) await download(piece);
  for (const file of missingPianoMidi) await downloadPianoMidi(file);
}
const stillMissing = [
  ...manifest.pieces.flatMap((piece) =>
    piece.files.filter((file) => !found.has(file.sha256)).map((file) => `${piece.id} ${file.name}`)),
  ...pianomidi.files.filter((file) => !found.has(file.sha256)).map((file) => `piano-midi.de ${file.name}`)
];
if (stillMissing.length > 0) {
  console.error(`${stillMissing.length} MIDI file(s) not found (by size and SHA-256):`);
  for (const line of stillMissing.slice(0, 40)) console.error(`  ${line}`);
  process.exit(1);
}

// --- Pieces, packs and songs. ----------------------------------------------------------------------------------------

const licenceOf = new Map(LICENCES.map((licence) => [licence.id, licence]));
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
const errors = [];

/** The most specific of the header's titles: the longer one when one extends the other, else the Mutopia title. */
function titleOf(fields) {
  const short = (fields.mutopiatitle ?? '').trim();
  const long = (fields.title ?? '').trim();
  if (!short) return long;
  if (long.length > short.length && long.toLowerCase().startsWith(short.toLowerCase())) return long;
  return short;
}

const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

function noticeOf(piece, fields, footer, composer, licence) {
  const lines = [
    titleOf(fields),
    [composer.name, clean(fields.mutopiaopus || fields.opus)].filter(Boolean).join(', '),
    '',
    `Source: The Mutopia Project, piece ${piece.id} (${footer.footer})`,
    pieceUrl(piece.id)
  ];
  if (clean(fields.maintainer)) lines.push(`Typeset by ${clean(fields.maintainer)}${clean(fields.source) ? ` from ${clean(fields.source)}` : ''}.`);
  lines.push(
    '',
    `Licence: ${licence.name}`,
    licence.url,
    '',
    'The MIDI file(s) in this archive are the Mutopia Project\'s own, unchanged: generated with LilyPond from the',
    'piece\'s source, which its typesetter published under the licence above.',
    'Packed for the Learn Songs section of the MelodyBand app: https://github.com/slaviboy/Melody-Songs',
    ''
  );
  return lines.join('\n');
}

// --- piano-midi.de ---------------------------------------------------------------------------------------------------

/** A text of the file (a track's name), as UTF-8 when it is valid UTF-8, else as Latin-1 (as most files write it). */
function fileText(latin1) {
  const bytes = Buffer.from(latin1, 'latin1');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return latin1;
  }
}

function pianoMidiNotice(entry, file, composer, licence, copyright, keyChange) {
  const lines = [
    entry.title,
    [composer.name, entry.opus].filter(Boolean).join(', '),
    '',
    `MIDI file by ${pianomidi.author}${copyright ? ` (${copyright})` : ''}`,
    `Source: ${pianomidi.name}, ${pianomidi.url}${file.page} (${file.name}, ${file.date})`,
    '',
    `Licence: ${licence.name}`,
    licence.url,
    ''
  ];
  const key = keyChange &&
    `its key signature at the start says ${keyChange.to}, where his file says ${keyChange.from} (the same sharps or ` +
    'flats: his files mark every key as major).';
  if (entry.excerpt) {
    lines.push(
      `Adapted from ${pianomidi.author}'s ${file.name}, which holds more: this file is ${entry.excerpt} only.`,
      'It was cut at a bar line, with the tempo, instrument and pedal settings it starts with carried to its start.',
      ...(key ? [`And ${key}`] : []),
      'Nothing else was changed. It is shared under the same licence.'
    );
  } else if (key) {
    lines.push(
      `Adapted from ${pianomidi.author}'s ${file.name}: ${key}`,
      'Nothing else was changed. It is shared under the same licence.'
    );
  } else {
    lines.push(`The MIDI file in this archive is ${pianomidi.author}'s own, unchanged.`);
  }
  lines.push('Packed for the Learn Songs section of the MelodyBand app: https://github.com/slaviboy/Melody-Songs', '');
  return lines.join('\n');
}

/** The piano-midi.de songs: one pack each (NOTICE.txt and the song's file). */
function buildPianoMidi(staging) {
  const files = new Map(pianomidi.files.map((file) => [file.name, file]));
  const licence = LICENCES.find((known) => known.id === pianomidi.licence);
  if (pianomidi.songs.length > 0 && !licence) errors.push(`piano-midi.de: licence ${pianomidi.licence} is not allowed`);
  for (const entry of pianomidi.songs) {
    const where = `song ${entry.id}`;
    const file = files.get(entry.file);
    const composer = composerNames[entry.composer];
    const name = entry.name ?? entry.file;
    if (!file) {
      errors.push(`${where}: file ${entry.file} is not in sources/pianomidi.json`);
      continue;
    }
    if (!composer) {
      errors.push(`${where}: composer ${entry.composer} is not in sources/composers.json`);
      continue;
    }
    if (!MIDI_NAME.test(name) || !/^pianomidi-[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.id) || !licence) {
      errors.push(`${where}: a bad id or file name`);
      continue;
    }
    const original = found.get(file.sha256);
    let bytes;
    let midi;
    let keyChange = null;
    try {
      const cut = entry.from !== undefined || entry.to !== undefined;
      bytes = cut ? cutMidi(original, entry.from ?? 0, entry.to ?? Infinity) : original;
      if (entry.key !== undefined) {
        const key = parseKey(entry.key);
        if (!key) throw new Error(`key "${entry.key}" is not a key's name, such as "A minor" or "C♯ minor"`);
        const changed = setStartKey(bytes, key.fifths, key.minor);
        const was = keyName(changed.was.fifths, changed.was.minor);
        if (changed.was.fifths !== key.fifths) throw new Error(`key ${entry.key} has other sharps or flats than the file's ${was}`);
        if (changed.was.minor === key.minor) throw new Error(`key ${entry.key} is what the file says already`);
        bytes = changed.bytes;
        keyChange = { to: entry.key, from: was };
      }
      midi = parseMidi(bytes);
    } catch (error) {
      errors.push(`${where}: ${error.message}`);
      continue;
    }
    usedComposers.add(entry.composer);
    const copyright = parseMidi(original).tracks.map((track) => fileText(track.name ?? '')).find((text) => /copyright/i.test(text));
    const short = entry.id.slice('pianomidi-'.length);
    const packPath = `packs/pianomidi/${slug(entry.composer)}/${short}.7z`;
    const dir = path.join(staging, `pianomidi-${short}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, NOTICE),
      pianoMidiNotice(entry, file, composer, licence, copyright?.trim().replace(/\.$/, ''), keyChange));
    fs.writeFileSync(path.join(dir, name), bytes);
    const built = path.join(staging, `pianomidi-${short}.7z`);
    sevenZip([...SEVEN_ZIP_ADD, built, NOTICE, name], { cwd: dir });
    const packBytes = fs.readFileSync(built);
    const target = path.join(ROOT, ...packPath.split('/'));
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(packBytes)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, packBytes);
    }
    packPaths.add(packPath);
    const played = midi.tracks.filter((track) => track.notes > 0);
    const song = {
      id: entry.id,
      title: entry.title,
      composer: entry.composer,
      opus: entry.opus ?? '',
      style: entry.style ?? '',
      instrument: entry.instrument ?? '',
      seconds: Math.round(secondsAt(midi, midi.endTick) * 10) / 10,
      notes: played.reduce((sum, track) => sum + track.notes, 0),
      tracks: played.length,
      tempoChanges: tempoMap(midi).length > 1,
      metreChanges: metreChanges(midi),
      file: { name, bytes: bytes.length, sha256: sha256(bytes) },
      pack: { path: packPath, bytes: packBytes.length, sha256: sha256(packBytes) },
      licence: licence.id,
      source: { id: 'pianomidi', url: `${pianomidi.url}${file.page}`, author: pianomidi.author, published: file.date }
    };
    if (entry.replaces?.length) song.replaces = entry.replaces;
    songs.push(song);
  }
}

// The Mutopia songs piano-midi.de's replace: each named once, and each a song the Mutopia manifest gives.
const replaced = new Map(); // Mutopia song id -> the piano-midi.de song that replaces it
for (const entry of pianomidi.songs) {
  for (const id of entry.replaces ?? []) {
    if (replaced.has(id)) errors.push(`${id} is replaced twice (${replaced.get(id)}, ${entry.id})`);
    replaced.set(id, entry.id);
  }
}
const mutopiaIds = (piece) => piece.files.map((file, i) => (piece.files.length > 1 ? `mutopia-${piece.id}-${i + 1}` : `mutopia-${piece.id}`));
const knownIds = new Set(manifest.pieces.flatMap(mutopiaIds));
for (const [id, by] of replaced) if (!knownIds.has(id)) errors.push(`${by} replaces ${id}, which sources/mutopia.json does not give`);

const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'melody-songs-'));
const songs = [];
const usedComposers = new Set();
const packPaths = new Set();
try {
  for (const piece of manifest.pieces) {
    // A work whose every song piano-midi.de replaces is not published (its pack goes with --prune).
    if (mutopiaIds(piece).every((id) => replaced.has(id))) continue;
    const { fields, footer } = readPiece(clone, piece.ly);
    const where = `piece ${piece.id}`;
    if (!footer || footer.id !== piece.id) {
      errors.push(`${where}: the source's footer names piece ${footer?.id}`);
      continue;
    }
    // The licence it was published under; a piece added after the licence commit has only its first.
    const licenceId = licenceAt(clone, manifest.licenceCommit, piece.ly) ?? fields.license;
    if (!LICENCE_IDS.has(licenceId)) {
      errors.push(`${where}: licence "${licenceId ?? ''}" is not allowed`);
      continue;
    }
    // The ftp/<Code>/ folder's code; the manifest names the composer where Mutopia filed a piece under another one.
    const code = piece.composer ?? piece.ly.split('/')[1];
    const composer = composerNames[code];
    if (!composer) {
      errors.push(`${where}: composer ${code} is not in sources/composers.json`);
      continue;
    }
    if (piece.files.some((file) => !MIDI_NAME.test(file.name))) {
      errors.push(`${where}: a file name is not plain`);
      continue;
    }
    usedComposers.add(code);
    const licence = licenceOf.get(licenceId);
    const folder = pieceFolder(piece.ly);
    const packPath = `packs/mutopia/${slug(code)}/${piece.id}-${slug(folder.slice(folder.lastIndexOf('/') + 1))}.7z`;
    // Pack: NOTICE.txt and the MIDI files under their Mutopia names, in a fresh folder.
    const dir = path.join(staging, String(piece.id));
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, NOTICE), noticeOf(piece, fields, footer, composer, licence));
    for (const file of piece.files) fs.writeFileSync(path.join(dir, file.name), found.get(file.sha256));
    const names = [NOTICE, ...piece.files.map((file) => file.name).sort()];
    const built = path.join(staging, `${piece.id}.7z`);
    sevenZip([...SEVEN_ZIP_ADD, built, ...names], { cwd: dir });
    const packBytes = fs.readFileSync(built);
    const target = path.join(ROOT, ...packPath.split('/'));
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(packBytes)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, packBytes);
    }
    packPaths.add(packPath);
    const pack = { path: packPath, bytes: packBytes.length, sha256: sha256(packBytes) };
    // One song per MIDI file, in LilyPond's order (the manifest's).
    piece.files.forEach((file, i) => {
      const bytes = found.get(file.sha256);
      let midi;
      try {
        midi = parseMidi(bytes);
      } catch (error) {
        errors.push(`${where}: ${file.name}: ${error.message}`);
        return;
      }
      const played = midi.tracks.filter((track) => track.notes > 0);
      const id = mutopiaIds(piece)[i];
      if (replaced.has(id)) return; // the work's other songs stay
      const song = {
        id,
        title: titleOf(fields),
        composer: code,
        opus: clean(fields.mutopiaopus || fields.opus),
        style: clean(fields.style),
        instrument: clean(fields.mutopiainstrument || fields.instrument)
      };
      if (piece.files.length > 1) {
        song.part = i + 1;
        song.parts = piece.files.length;
      }
      Object.assign(song, {
        seconds: Math.round(secondsAt(midi, midi.endTick) * 10) / 10,
        notes: played.reduce((sum, track) => sum + track.notes, 0),
        tracks: played.length,
        tempoChanges: tempoMap(midi).length > 1,
        metreChanges: metreChanges(midi),
        file: { name: file.name, bytes: bytes.length, sha256: file.sha256 },
        pack,
        licence: licence.id,
        source: {
          id: 'mutopia',
          piece: piece.id,
          url: pieceUrl(piece.id),
          typesetter: clean(fields.maintainer),
          edition: clean(fields.source),
          published: footer.published
        }
      });
      songs.push(song);
    });
  }
  buildPianoMidi(staging);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}

if (errors.length > 0) {
  console.error(`${errors.length} problem(s); nothing written to the catalogue:`);
  for (const line of errors) console.error(`  ${line}`);
  process.exit(1);
}

songs.sort((a, b) => compareIds(a.id, b.id));
const composers = [...usedComposers]
  .map((code) => ({ id: code, name: composerNames[code].name, sortName: composerNames[code].sortName }))
  .sort((a, b) => a.sortName.localeCompare(b.sortName, 'en') || a.id.localeCompare(b.id, 'en'));
const catalog = {
  schema: SCHEMA,
  sources: [{
    id: 'mutopia',
    name: 'The Mutopia Project',
    url: 'https://www.mutopiaproject.org/',
    repository: manifest.repository,
    commit: manifest.commit,
    licenceCommit: manifest.licenceCommit
  }, ...(pianomidi.songs.length > 0 ? [{
    id: 'pianomidi',
    name: pianomidi.name,
    url: pianomidi.url,
    author: pianomidi.author,
    retrieved: pianomidi.retrieved
  }] : [])],
  licences: LICENCES.filter((licence) => songs.some((song) => song.licence === licence.id)),
  composers,
  songs
};
fs.mkdirSync(path.dirname(CATALOG), { recursive: true });
fs.writeFileSync(CATALOG, formatCatalog(catalog));

// Packs the catalogue no longer lists.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  const full = path.join(dir, item.name);
  return item.isDirectory() ? walk(full) : [full];
});
const stale = walk(path.join(ROOT, 'packs'))
  .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
  .filter((relative) => !packPaths.has(relative));
for (const relative of stale) {
  if (prune) fs.rmSync(path.join(ROOT, ...relative.split('/')));
  console.log(`${prune ? 'removed' : 'not in the catalogue (use --prune)'}: ${relative}`);
}
const fromPianoMidi = songs.filter((song) => song.source.id === 'pianomidi').length;
console.log(`${songs.length} songs (${songs.length - fromPianoMidi} from Mutopia, ${fromPianoMidi} from piano-midi.de, which ` +
  `replace ${replaced.size}) in ${packPaths.size} packs; ${composers.length} composers.`);
