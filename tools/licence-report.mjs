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

// Writes reports/licensing-report.md: what is published under which licence and how each licence is met, and what
// was left out and why. Reads catalog/v1/catalog.json, sources/mutopia.json, sources/pianomidi.json and
// sources/collections.json only, so the same input gives the same report.
//
// Usage: node tools/licence-report.mjs [--check]
//   --check: exit 1 when the report on disk differs from the one the data gives (nothing is written).

import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, ROOT, readJson } from './lib/catalog.mjs';

const REPORT = path.join(ROOT, 'reports', 'licensing-report.md');
const catalog = readJson(CATALOG);
const manifest = readJson(path.join(ROOT, 'sources', 'mutopia.json'));
const collections = readJson(path.join(ROOT, 'sources', 'collections.json'));
const pianoMidiFile = path.join(ROOT, 'sources', 'pianomidi.json');
const pianomidi = fs.existsSync(pianoMidiFile) ? readJson(pianoMidiFile) : { files: [], songs: [] };
const composerNames = readJson(path.join(ROOT, 'sources', 'composers.json'));

const composers = new Map(catalog.composers.map((composer) => [composer.id, composer]));
const licences = new Map(catalog.licences.map((licence) => [licence.id, licence]));
const mutopia = catalog.sources.find((source) => source.id === 'mutopia');
const pianoMidiSource = catalog.sources.find((source) => source.id === 'pianomidi');
const mutopiaSongs = catalog.songs.filter((song) => song.source.id === 'mutopia');
const pianoMidiSongs = catalog.songs.filter((song) => song.source.id === 'pianomidi');
const entries = new Map(pianomidi.songs.map((entry) => [entry.id, entry]));
const excerpts = pianomidi.songs.filter((entry) => entry.excerpt);
const minorKeys = pianomidi.songs.filter((entry) => entry.key);
const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const short = {
  'CC-PDDC': 'Public Domain', 'CC0-1.0': 'CC0 1.0', 'CC-BY-2.5': 'CC BY 2.5', 'CC-BY-3.0': 'CC BY 3.0', 'CC-BY-4.0': 'CC BY 4.0',
  'CC-BY-SA-2.5': 'CC BY-SA 2.5', 'CC-BY-SA-3.0': 'CC BY-SA 3.0', 'CC-BY-SA-3.0-DE': 'CC BY-SA 3.0 DE', 'CC-BY-SA-4.0': 'CC BY-SA 4.0'
};
const licenceLink = (id) => `[${short[id] ?? id}](${licences.get(id)?.url ?? ''})`;

// Works: one row per Mutopia piece, its songs counted; each piano-midi.de file is a work too.
const works = new Map();
for (const song of mutopiaSongs) {
  const work = works.get(song.source.piece) ?? { song, count: 0 };
  work.count++;
  works.set(song.source.piece, work);
}
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pianoMidiFiles = new Set(pianoMidiSongs.map((song) => entries.get(song.id)?.file));
const songsBy = (id) => catalog.songs.filter((song) => song.licence === id).length;
const worksBy = (id) => [...works.values()].filter((work) => work.song.licence === id).length +
  (pianoMidiSource && id === pianomidi.licence ? pianoMidiFiles.size : 0);
const replaced = catalog.songs.flatMap((song) => (song.replaces ?? []).map((id) => ({ id, by: song })));

const lines = [];
const out = (line = '') => lines.push(line);

out('# Licensing report');
out();
out('Written by `tools/licence-report.mjs` from `catalog/v1/catalog.json` and `sources/`. Do not edit it by hand.');
out();
out('## In short');
out();
out(`- **Published:** ${catalog.songs.length} songs from ${works.size + pianoMidiFiles.size} works by ${catalog.composers.length} composers: ` +
  `${mutopiaSongs.length} from [the Mutopia Project](${mutopia.url}) at commit ` +
  `[\`${mutopia.commit.slice(0, 7)}\`](${mutopia.repository}/tree/${mutopia.commit})` +
  (pianoMidiSource ? `, and ${pianoMidiSongs.length} played by hand by ${pianoMidiSource.author}, from ` +
    `[${pianoMidiSource.name}](${pianoMidiSource.url}) (retrieved ${pianoMidiSource.retrieved}).` : '.'));
out(`- **Licences:** ${catalog.licences.map((licence) =>
  `${short[licence.id]}: ${count(songsBy(licence.id), 'song', 'songs')} (${count(worksBy(licence.id), 'work', 'works')})`).join('; ')}. ` +
  'Nothing under any other licence is published, and nothing with a non-commercial or no-derivatives clause.');
out('- **Each Mutopia file is the Mutopia Project\'s own MIDI file, unchanged.** Its SHA-256 matches the file ' +
  'mutopiaproject.org serves for that piece, byte for byte.');
if (pianoMidiSource) {
  out(`- **Each piano-midi.de file is ${pianoMidiSource.author}'s own, unchanged,** byte for byte as the site serves it ` +
    '(its SHA-256 is in `sources/pianomidi.json`), except ' +
    `${count(excerpts.length, 'song', 'songs')} cut out of a file that holds several pieces (a prelude and its fugue, a theme ` +
    'and its variations; see "Published works"), each cut at a bar line, and ' +
    `${count(minorKeys.length, 'song', 'songs')} in a minor key, whose key signature at the start now says so: his files mark ` +
    'every key as major (A minor reads as C major, the same signature), and only that mark is changed. Nothing else is ' +
    'changed, and each changed file\'s NOTICE.txt says how.');
  out(`- **Where both collections have a piece, ${pianoMidiSource.name}'s is published:** a performance played by hand, ` +
    `with its loud and soft notes, pedalling and tempo. ${count(replaced.length, 'Mutopia song is', 'Mutopia songs are')} ` +
    'not published for that reason (see "Replaced").');
}
out('- **Each licence is the one the piece was published under:** its LilyPond header\'s `license` field at commit ' +
  `[\`${mutopia.licenceCommit.slice(0, 7)}\`](${mutopia.repository}/tree/${mutopia.licenceCommit}), which is what ` +
  'mutopiaproject.org lists for the piece (see "Which licence version" below). `node tools/verify.mjs --mutopia <clone>` ' +
  'reads every header again and refuses any song whose licence differs or is not allowed.');
if (pianoMidiSource) {
  out(`- **piano-midi.de's licence:** its [copyright page](${pianomidi.licencePage}) licenses ${pianoMidiSource.author}'s ` +
    'MIDI files under CC BY-SA 3.0 Germany: they may be used and adapted when credited with "Name: Bernd Krueger, ' +
    'Source: http://www.piano-midi.de", and shared only under the same licence.');
}
out('- **No encryption and no locks.** CC BY and CC BY-SA do not allow technical measures that restrict what the licence ' +
  'allows, and there is nothing to protect in public-domain files. Each pack has a SHA-256 in the catalogue instead, so the app can ' +
  'tell a damaged or altered download.');
out();
out('## What each licence asks, and how it is met');
out();
out('| Licence | Songs | What it asks | How it is met |');
out('|---|---:|---|---|');
const publicDomain = ['Nothing: the typesetter gave up every right.', 'Credit is given anyway, as for the others.'];
const by = [
  'Credit the creator (here the typesetter) and the title, give the licence (its link) and the source\'s link, keep any ' +
    'notices, say whether the file was changed, and add no technical restrictions.',
  'NOTICE.txt in each pack and the song\'s page in the app give the title, the typesetter, the licence with its link and ' +
    'the Mutopia page. The files are unchanged. The packs are not encrypted.'
];
const bySa = [`${by[0]} A changed version may only be shared under the same licence.`, `${by[1]} They are shared under their own licence.`];
const bySaDe = [
  'Credit the author and the source as the licensor asks ("Name: Bernd Krueger, Source: http://www.piano-midi.de"), give ' +
    'the licence (its link), keep any notices, credit an adaptation as one, add no technical restrictions, and share the ' +
    'file or an adaptation only under the same licence.',
  'NOTICE.txt in each pack and the song\'s page in the app give the title, Bernd Krueger, piano-midi.de and the licence ' +
    'with its link; the files keep their own copyright texts. The changed files (the excerpts, and the minor keys named in ' +
    'their key signature) say in their NOTICE.txt what was changed. Everything is shared under the same licence, and the ' +
    'packs are not encrypted.'
];
const asks = {
  'CC-PDDC': publicDomain, 'CC0-1.0': publicDomain, 'CC-BY-2.5': by, 'CC-BY-3.0': by, 'CC-BY-4.0': by,
  'CC-BY-SA-2.5': bySa, 'CC-BY-SA-3.0': bySa, 'CC-BY-SA-3.0-DE': bySaDe, 'CC-BY-SA-4.0': bySa
};
for (const licence of catalog.licences) {
  out(`| ${licenceLink(licence.id)} | ${songsBy(licence.id)} | ${asks[licence.id][0]} | ${asks[licence.id][1]} |`);
}
out();
out('### Which licence version');
out();
out('On 2026-12-12 the Mutopia Project changed the `license` field of its sources in bulk: every CC BY and CC BY-SA ' +
  'piece to version 4.0, and every Public Domain piece to CC0 1.0 (commits `718edf3` and `cf3a576`). Those commits give ' +
  'no record of the typesetters agreeing, and a copy of a work keeps the licence its author gave it. So each song here ' +
  `keeps the licence it was published under: the header at commit \`${mutopia.licenceCommit.slice(0, 7)}\`, which only ` +
  'renamed the licences to SPDX ids. That is also the licence mutopiaproject.org shows on each piece\'s page. Titles, ' +
  `typesetters and file paths come from the later commit \`${mutopia.commit.slice(0, 7)}\`; the MIDI files are the ` +
  'site\'s own, which the source changes after publication do not alter.');
out();

out('## Published works');
out();
out('### From the Mutopia Project');
out();
out('Sorted by composer. "Parts" is the number of songs a work gives: one per MIDI file, in the order of the work.');
out();
out('| Mutopia | Title | Composer | Licence | Typeset by | Parts |');
out('|---:|---|---|---|---|---:|');
const sorted = [...works.values()].sort((a, b) =>
  composers.get(a.song.composer).sortName.localeCompare(composers.get(b.song.composer).sortName, 'en') ||
  a.song.title.localeCompare(b.song.title, 'en') || a.song.source.piece - b.song.source.piece);
for (const { song, count } of sorted) {
  out(`| [${song.source.piece}](${song.source.url}) | ${cell(song.title)} | ${cell(composers.get(song.composer).name)} | ` +
    `${short[song.licence]} | ${cell(song.source.typesetter) || '—'} | ${count} |`);
}
out();

if (pianoMidiSource) {
  out('### From piano-midi.de');
  out();
  out(`Every file is ${pianoMidiSource.author}'s, under [CC BY-SA 3.0 DE](${licences.get(pianomidi.licence)?.url ?? ''}). ` +
    'Sorted by composer; the file links to the page that lists it.');
  out();
  out('| File | Song | Composer | Changed |');
  out('|---|---|---|---|');
  const rows = pianoMidiSongs.map((song) => ({ song, entry: entries.get(song.id) })).sort((a, b) =>
    composers.get(a.song.composer).sortName.localeCompare(composers.get(b.song.composer).sortName, 'en') ||
    a.entry.file.localeCompare(b.entry.file, 'en') || (a.entry.from ?? 0) - (b.entry.from ?? 0));
  for (const { song, entry } of rows) {
    out(`| [${entry.file}](${song.source.url}) | ${cell(song.title)} | ${cell(composers.get(song.composer).name)} | ` +
      `${[entry.excerpt && `Cut: ${cell(entry.excerpt)} only`, entry.key && `Key: ${entry.key}`].filter(Boolean).join('; ') || 'No'} |`);
  }
  out();
  out('## Replaced');
  out();
  out(`These Mutopia songs are not published: ${pianoMidiSource.name} plays the same piece, by hand, and its song is ` +
    'published instead. The app opens the new song for one of these when it was played lately (`replaces` in the catalogue).');
  out();
  out('| Mutopia | Replaced by |');
  out('|---:|---|');
  const piece = (id) => Number(id.split('-')[1]);
  for (const { id, by } of [...replaced].sort((a, b) => piece(a.id) - piece(b.id) || a.id.localeCompare(b.id, 'en'))) {
    const part = id.split('-')[2];
    out(`| [${piece(id)}](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${piece(id)})${part ? `, part ${part}` : ''} | ` +
      `${cell(by.title)} (${cell(composers.get(by.composer).name)}) |`);
  }
  out();
}

out('## Left out');
out();
out('### Mutopia keyboard pieces not published');
out();
const why = {
  'no-licence': 'Its header names no licence.',
  'part-order': 'Several MIDI files whose order in the work is not clear from their names (or the same parts twice, for two paper sizes).',
  'no-midi': 'mutopiaproject.org serves no MIDI file for it.'
};
out(`${manifest.excluded.length} of Mutopia's ${manifest.counts.keyboard} solo keyboard pieces are not published:`);
out();
out('| Mutopia | Title | Composer | Why |');
out('|---:|---|---|---|');
for (const piece of manifest.excluded) {
  const composer = composerNames[piece.composer]?.name ?? piece.composer;
  out(`| [${piece.id}](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${piece.id}) | ${cell(piece.title)} | ${cell(composer)} | ` +
    `${why[piece.reason] ?? piece.reason} |`);
}
out();
out('### Other Mutopia pieces');
out();
out(`The other ${manifest.counts.pieces - manifest.counts.keyboard} of Mutopia's ${manifest.counts.pieces} pieces are for ` +
  'other instruments or for several players (voice and piano, piano duet, guitar, strings, choir…). They are not in this ' +
  'version, which teaches solo keyboard.');
out();
out('### Other collections');
out();
out('These sources were looked at and are not published:');
out();
out('| Collection | Licence | Why not |');
out('|---|---|---|');
for (const collection of collections) {
  out(`| [${cell(collection.name)}](${collection.url}) | ${cell(collection.licence)} | ${cell(collection.reason)} |`);
}
out();

const report = `${lines.join('\n')}`;
if (process.argv.includes('--check')) {
  const current = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8') : '';
  if (current !== report) {
    console.error('reports/licensing-report.md is out of date: run node tools/licence-report.mjs');
    process.exit(1);
  }
  console.log('The licensing report is up to date.');
} else {
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, report);
  console.log(`Wrote reports/licensing-report.md: ${works.size} works, ${manifest.excluded.length} keyboard pieces left out.`);
}
