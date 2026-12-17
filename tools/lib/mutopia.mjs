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

// The Mutopia Project's own data about a piece: the string fields of the first \header block of its LilyPond
// source (title, composer, licence, maintainer, footer…), read from a clone of github.com/MutopiaProject/MutopiaProject.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const FIELD = /(\w+)\s*=\s*"((?:[^"\\]|\\.)*)"/gs;
const REFERENCE = /(\w+)\s*=\s*\\(\w+)\b/g;
const FOOTER = /Mutopia-(\d{4})\/(\d{2})\/(\d{2})-(\d+)/;

/** The string fields of the first \header block of LilyPond source [text] (the first value of a field counts). */
export function headerFields(text) {
  const start = text.indexOf('\\header');
  if (start < 0) return {};
  const brace = text.indexOf('{', start);
  if (brace < 0) return {};
  let depth = 0;
  let block = null;
  for (let i = brace; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) {
      block = text.slice(brace + 1, i);
      break;
    }
  }
  if (block === null) return {};
  const fields = {};
  for (const [, key, value] of block.matchAll(FIELD)) {
    if (!(key in fields)) fields[key] = value.replace(/\\"/g, '"').trim();
  }
  // A field naming another one (maintainer = \enteredby) takes that field's text.
  for (const [, key, other] of block.matchAll(REFERENCE)) {
    if (!(key in fields) && typeof fields[other] === 'string') fields[key] = fields[other];
  }
  return fields;
}

/** The piece's Mutopia id and publication date from its footer ("Mutopia-2017/01/19-75"), or null. */
export function footerOf(fields) {
  const match = FOOTER.exec(fields.footer ?? '');
  return match ? { id: Number(match[4]), published: `${match[1]}-${match[2]}-${match[3]}`, footer: match[0] } : null;
}

/** The piece's folder in the clone: the .ly's folder, above a multi-file piece's "<name>-lys" folder. */
export function pieceFolder(ly) {
  let folder = ly.slice(0, ly.lastIndexOf('/'));
  if (folder.endsWith('-lys')) folder = folder.slice(0, folder.lastIndexOf('/'));
  return folder;
}

/** Reads the header of [ly] (a path relative to the clone, with forward slashes) from [clone]. */
export function readPiece(clone, ly) {
  const text = fs.readFileSync(path.join(clone, ...ly.split('/')), 'utf8');
  const fields = headerFields(text);
  return { fields, footer: footerOf(fields) };
}

/**
 * The licence [ly]'s header named at [commit] (fetched into [clone]), or null when the file did not exist there (a
 * piece added later, whose licence is its first).
 */
export function licenceAt(clone, commit, ly) {
  const result = spawnSync('git', ['-C', clone, '-c', 'core.longpaths=true', 'cat-file', 'blob', `${commit}:${ly}`],
    { maxBuffer: 16 << 20 });
  if (result.status !== 0) return null;
  return headerFields(result.stdout.toString('utf8')).license ?? '';
}

/** The page of piece [id] on mutopiaproject.org. */
export const pieceUrl = (id) => `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${id}`;

/** Where mutopiaproject.org serves the MIDI of the piece whose source is [ly]: one file, or a zip of several. */
export function midiUrl(ly, multiple) {
  const folder = pieceFolder(ly);
  const name = folder.slice(folder.lastIndexOf('/') + 1);
  return `https://www.mutopiaproject.org/${folder}/${name}${multiple ? '-mids.zip' : '.mid'}`;
}
