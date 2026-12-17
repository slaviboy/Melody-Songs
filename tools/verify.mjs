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

// Checks the published collection before it is pushed:
//   - catalog/v1/catalog.json follows the schema: unique ids, known composers, plain file names, pack paths;
//   - every song has one of the allowed licences (refused otherwise), and attribution where the licence asks for it;
//   - every pack has the catalogue's size and SHA-256, passes `7z t`, is not encrypted and holds exactly the
//     catalogue's MIDI files plus NOTICE.txt (no folders, no other files), each with the catalogue's size and SHA-256;
//   - every .7z under packs/ is in the catalogue;
//   - with --mutopia <clone>: the clone is at the catalogue's commit and each piece's own header, at the licence
//     commit, names the catalogue's licence.
//
// Usage: node tools/verify.mjs [--mutopia <MutopiaProject clone>]
// Exit code 0 when everything passes; otherwise every problem is listed and the exit code is 1.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CATALOG, LICENCES, LICENCE_IDS, MAX_FILE_BYTES, MIDI_NAME, NOTICE, PACK_PATH, PUBLIC_DOMAIN, ROOT, SCHEMA, SONG_ID,
  compareIds, formatCatalog, listPack, readEntry, readJson, sevenZip, sha256
} from './lib/catalog.mjs';
import { licenceAt, readPiece } from './lib/mutopia.mjs';

const args = process.argv.slice(2);
const mutopiaAt = args.indexOf('--mutopia');
const clone = mutopiaAt >= 0 ? args[mutopiaAt + 1] : null;

const problems = [];
const problem = (where, what) => problems.push(`${where}: ${what}`);

const text = fs.readFileSync(CATALOG, 'utf8');
const catalog = JSON.parse(text);
if (formatCatalog(catalog) !== text) problem('catalog', 'not in the canonical layout (run build-catalog.mjs)');
if (catalog.schema !== SCHEMA) problem('catalog', `schema ${catalog.schema}, expected ${SCHEMA}`);

// Licences: exactly the allowed ones, with their canonical names and links.
const licences = new Map((catalog.licences ?? []).map((licence) => [licence.id, licence]));
for (const licence of catalog.licences ?? []) {
  const known = LICENCES.find((allowed) => allowed.id === licence.id);
  if (!known) problem(`licence ${licence.id}`, 'not an allowed licence');
  else if (known.url !== licence.url || known.name !== licence.name) problem(`licence ${licence.id}`, 'name or link differs');
}

for (const licence of catalog.licences ?? []) {
  if (!(catalog.songs ?? []).some((song) => song.licence === licence.id)) problem(`licence ${licence.id}`, 'listed but unused');
}

const sources = new Map((catalog.sources ?? []).map((source) => [source.id, source]));
for (const source of catalog.sources ?? []) {
  if (!/^https:\/\//.test(source.url ?? '')) problem(`source ${source.id}`, 'no https link');
  if (!/^[0-9a-f]{40}$/.test(source.commit ?? '')) problem(`source ${source.id}`, 'no pinned commit');
  if (!/^[0-9a-f]{40}$/.test(source.licenceCommit ?? '')) problem(`source ${source.id}`, 'no licence commit');
}

const composers = new Map();
for (const composer of catalog.composers ?? []) {
  if (composers.has(composer.id)) problem(`composer ${composer.id}`, 'listed twice');
  if (!composer.name || !composer.sortName) problem(`composer ${composer.id}`, 'no name');
  composers.set(composer.id, composer);
}

// Songs.
const ids = new Set();
const packs = new Map(); // pack path -> { pack, files: Map(name -> file) }
let previous = null;
for (const song of catalog.songs ?? []) {
  const where = `song ${song.id}`;
  if (!SONG_ID.test(song.id ?? '')) problem(where, 'bad id');
  if (ids.has(song.id)) problem(where, 'id listed twice');
  ids.add(song.id);
  if (previous !== null && compareIds(previous, song.id) >= 0) problem(where, 'songs not in id order');
  previous = song.id;
  if (typeof song.title !== 'string' || song.title.trim() === '') problem(where, 'no title');
  if (!composers.has(song.composer)) problem(where, `unknown composer ${song.composer}`);
  for (const key of ['opus', 'style', 'instrument']) {
    if (typeof song[key] !== 'string') problem(where, `${key} is not text`);
  }
  if ((song.part === undefined) !== (song.parts === undefined)) problem(where, 'part without parts');
  if (song.part !== undefined && !(Number.isInteger(song.part) && song.part >= 1 && song.part <= song.parts)) {
    problem(where, 'bad part number');
  }
  if (!(song.seconds > 0 && song.seconds < 7200)) problem(where, `odd length ${song.seconds} s`);
  if (!(Number.isInteger(song.notes) && song.notes > 0)) problem(where, 'no notes');
  if (!(Number.isInteger(song.tracks) && song.tracks >= 1)) problem(where, 'no tracks with notes');
  if (typeof song.tempoChanges !== 'boolean' || typeof song.metreChanges !== 'boolean') problem(where, 'flags missing');
  // The licence: one of the allowed ones; attribution for those that ask for it.
  if (!LICENCE_IDS.has(song.licence) || !licences.has(song.licence)) problem(where, `licence ${song.licence} refused`);
  const source = song.source ?? {};
  if (!sources.has(source.id)) problem(where, `unknown source ${source.id}`);
  if (!/^https:\/\//.test(source.url ?? '')) problem(where, 'no source link');
  if (!PUBLIC_DOMAIN.has(song.licence) && !(source.typesetter ?? '').trim()) problem(where, 'no attribution for its licence');
  // The file and its pack.
  const file = song.file ?? {};
  if (!MIDI_NAME.test(file.name ?? '')) problem(where, `bad file name ${file.name}`);
  if (!(file.bytes > 0 && file.bytes <= MAX_FILE_BYTES)) problem(where, `bad file size ${file.bytes}`);
  if (!/^[0-9a-f]{64}$/.test(file.sha256 ?? '')) problem(where, 'no file SHA-256');
  const pack = song.pack ?? {};
  if (!PACK_PATH.test(pack.path ?? '')) {
    problem(where, `bad pack path ${pack.path}`);
    continue;
  }
  const entry = packs.get(pack.path) ?? { pack, files: new Map(), songs: [] };
  if (entry.pack.bytes !== pack.bytes || entry.pack.sha256 !== pack.sha256) problem(where, 'pack differs from its other songs');
  if (entry.files.has(file.name)) problem(where, `file ${file.name} listed twice in ${pack.path}`);
  entry.files.set(file.name, file);
  entry.songs.push(song.id);
  packs.set(pack.path, entry);
}

// Packs: bytes, hash, 7z t, exact contents.
for (const [packPath, { pack, files }] of packs) {
  const where = packPath;
  const absolute = path.join(ROOT, ...packPath.split('/'));
  if (!fs.existsSync(absolute)) {
    problem(where, 'missing');
    continue;
  }
  const bytes = fs.readFileSync(absolute);
  if (bytes.length !== pack.bytes) problem(where, `${bytes.length} bytes, catalogue says ${pack.bytes}`);
  if (sha256(bytes) !== pack.sha256) problem(where, 'SHA-256 differs from the catalogue');
  try {
    sevenZip(['t', '-bd', absolute]); // stdin is empty: an encrypted pack fails instead of waiting for a password
  } catch (error) {
    problem(where, `7z t failed: ${error.message}`);
    continue;
  }
  const entries = listPack(absolute);
  const names = new Set();
  for (const item of entries) {
    if (item.folder) problem(where, `holds a folder ${item.path}`);
    if (item.encrypted) problem(where, `${item.path} is encrypted`);
    if (item.path !== NOTICE && !files.has(item.path)) problem(where, `holds ${item.path}, which the catalogue does not list`);
    if (item.size > MAX_FILE_BYTES) problem(where, `${item.path} is too big`);
    names.add(item.path);
  }
  if (!names.has(NOTICE)) problem(where, `no ${NOTICE}`);
  for (const [name, file] of files) {
    if (!names.has(name)) {
      problem(where, `${name} is missing`);
      continue;
    }
    const data = readEntry(absolute, name);
    if (data.length !== file.bytes) problem(where, `${name}: ${data.length} bytes, catalogue says ${file.bytes}`);
    if (sha256(data) !== file.sha256) problem(where, `${name}: SHA-256 differs from the catalogue`);
    if (data.subarray(0, 4).toString('latin1') !== 'MThd') problem(where, `${name} is not a MIDI file`);
  }
}

// No pack outside the catalogue.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  const full = path.join(dir, item.name);
  return item.isDirectory() ? walk(full) : [full];
});
const packsDir = path.join(ROOT, 'packs');
if (fs.existsSync(packsDir)) {
  for (const file of walk(packsDir)) {
    const relative = path.relative(ROOT, file).split(path.sep).join('/');
    if (!packs.has(relative)) problem(relative, 'not in the catalogue');
  }
}

// The licences against Mutopia's own data, at the pinned commit.
if (clone) {
  const mutopia = sources.get('mutopia');
  const head = spawnSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  if (head !== mutopia?.commit) problem('mutopia', `the clone is at ${head}, the catalogue at ${mutopia?.commit}`);
  const manifest = readJson(path.join(ROOT, 'sources', 'mutopia.json'));
  const lyOf = new Map(manifest.pieces.map((piece) => [piece.id, piece.ly]));
  for (const song of catalog.songs ?? []) {
    if (song.source?.id !== 'mutopia') continue;
    const ly = lyOf.get(song.source.piece);
    if (!ly) {
      problem(`song ${song.id}`, 'its piece is not in sources/mutopia.json');
      continue;
    }
    const { fields, footer } = readPiece(clone, ly);
    const published = licenceAt(clone, mutopia.licenceCommit, ly) ?? fields.license;
    if (published !== song.licence) problem(`song ${song.id}`, `Mutopia says ${published}, the catalogue ${song.licence}`);
    if (footer?.id !== song.source.piece) problem(`song ${song.id}`, `the source's footer names piece ${footer?.id}`);
  }
}

const songCount = (catalog.songs ?? []).length;
if (problems.length > 0) {
  console.error(`${problems.length} problem(s):`);
  for (const line of problems) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`OK: ${songCount} songs in ${packs.size} packs${clone ? ', licences checked against Mutopia' : ''}.`);
