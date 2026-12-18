# Melody Songs

MIDI songs for the **Learn Songs** section of the MelodyBand app: keyboard works (piano, harpsichord, organ) from
[the Mutopia Project](https://www.mutopiaproject.org/), and piano pieces played by hand by Bernd Krueger, from
[piano-midi.de](http://www.piano-midi.de/), each with its own MIDI file. Every song is in the public domain or under a
Creative Commons licence that lets anyone share it, also commercially.
[reports/licensing-report.md](reports/licensing-report.md) lists every work, its licence and its typesetter, and
everything that was left out and why.

## What is here

| Path | What it is |
|---|---|
| `catalog/v1/catalog.json` | The song list the app reads: titles, composers, licences, lengths, and where each song's pack is. |
| `packs/mutopia/<composer>/<id>-<work>.7z` | One pack per work: its MIDI file(s), unchanged, and `NOTICE.txt` with the title, the typesetter, the licence and the source. 7z, LZMA2, not encrypted. |
| `packs/pianomidi/<composer>/<song>.7z` | One pack per piano-midi.de song: its MIDI file and `NOTICE.txt` with the title, Bernd Krueger, the licence and the source. |
| `sources/mutopia.json` | Mutopia's part: each work's Mutopia id, its LilyPond source in the Mutopia repository, and each MIDI file's name, size and SHA-256. |
| `sources/pianomidi.json` | piano-midi.de's part: each MIDI file's name, page, date, size and SHA-256 as the site serves it, and the songs made of them (title, composer, opus, the Mutopia songs each replaces, where a file holding several pieces is cut, and the key of a piece in a minor key). |
| `sources/composers.json` | Composer names, by Mutopia's composer code. |
| `sources/collections.json` | Other collections that were looked at and are not published, and why. |
| `tools/` | The scripts that build, check and report on all of the above. |
| `reports/licensing-report.md` | What is published under which licence and how each licence is met; what was left out and why. |
| `LICENSES.md` | The licences in short. |

## How the app uses it

1. It downloads `catalog/v1/catalog.json` from
   `https://raw.githubusercontent.com/slaviboy/Melody-Songs/main/catalog/v1/catalog.json`, or from the jsDelivr copy
   of this repository (`https://cdn.jsdelivr.net/gh/slaviboy/Melody-Songs@main/catalog/v1/catalog.json`) when GitHub
   cannot be reached.
2. When you open a song, it downloads that work's pack the same way and checks the pack's size and SHA-256 against
   the catalogue; that checksum covers everything in the pack, `NOTICE.txt` too. It then unpacks only the listed
   `.mid` files, each checked again by its own size and SHA-256, and `NOTICE.txt`.
3. The player's Options → About This Song shows the composer, who typeset the piece or made its MIDI file, the
   licence with a link to it, and the source: a link to the piece's Mutopia page, or piano-midi.de by name (the site
   has no https address, and the app opens only https links).
4. A song played lately that the catalogue no longer lists, because a new song `replaces` it, is found under the new
   song (Continue opens that one, from its start).

## The catalogue

`catalog/v1/catalog.json` has one song per line, so a change shows as a small diff.

| Field | Meaning |
|---|---|
| `schema` | 1. A change that older apps cannot read gets a new `catalog/vN/`. |
| `sources[]` | Where the songs come from. Mutopia: name, link, repository, `commit` (titles, typesetters, files) and `licenceCommit` (licences, see below). piano-midi.de: name, link, `author` and `retrieved` (the day its files were downloaded; `sources/pianomidi.json` pins each file by its SHA-256). |
| `licences[]` | The licences songs use: SPDX `id`, `name`, `url`. |
| `composers[]` | `id` (Mutopia's composer code), `name` ("Johann Sebastian Bach") and `sortName` ("Bach, Johann Sebastian"). |
| `songs[].id` | Stable id: `mutopia-<piece>`, or `mutopia-<piece>-<part>` for a work with several MIDI files; `pianomidi-<file>`, or `pianomidi-<file>-<piece>` for a piece cut out of a file. |
| `songs[].title`, `composer`, `opus`, `style`, `instrument` | Mutopia's from the piece's own LilyPond header; piano-midi.de's from its pages, checked by hand. `composer` is a `composers[].id`. |
| `songs[].part`, `parts` | Only for a work with several MIDI files: this song's place in the work (from 1) and their number. |
| `songs[].seconds`, `notes`, `tracks` | Length at the written tempo, number of notes, number of tracks with notes. |
| `songs[].tempoChanges`, `metreChanges` | Whether the tempo or the time signature changes during the song. |
| `songs[].file` | The MIDI file inside the pack: `name`, `bytes`, `sha256`. |
| `songs[].pack` | The pack: `path` in this repository, `bytes`, `sha256`. Several songs of one work share a pack. |
| `songs[].licence` | A `licences[].id`. |
| `songs[].source` | Mutopia: `id` ("mutopia"), `piece` (Mutopia's id), `url` (its page), `typesetter`, `edition` (what it was typeset from), `published` (date). piano-midi.de: `id` ("pianomidi"), `url` (the composer's page), `author` (who made the MIDI file), `published` (the file's date there). |
| `songs[].replaces` | Optional: the ids of songs this one replaces (the same piece; they are no longer listed). |

## Licences

Each song keeps its own licence: the catalogue's `licence` field and its pack's `NOTICE.txt` say which.
[LICENSES.md](LICENSES.md) explains them in short. Only public-domain, CC BY and CC BY-SA songs are published: no
non-commercial or no-derivatives licences, and no song without a licence.

### piano-midi.de

Bernd Krueger licenses his MIDI files under
[CC BY-SA 3.0 Germany](https://creativecommons.org/licenses/by-sa/3.0/de/) (his
[copyright page](http://www.piano-midi.de/copy.htm)): they may be used and adapted when credited with "Name: Bernd
Krueger, Source: http://www.piano-midi.de", and shared only under the same licence. Each file here is his, unchanged,
except in two ways, and the changed files' `NOTICE.txt` says how:

- The pieces cut out of a file that holds several (a prelude and its fugue, a theme and its variations) are cut at a
  bar line.
- A piece in a minor key has its key signature at the start marked minor. His files mark every key as major, so Für
  Elise's says C major (the same signature as A minor), and an app that names notes by the key would write its G♯ and
  D♯ as A♭ and E♭. The song's `key` in `sources/pianomidi.json` names its key; the build checks that it has the file's
  sharps or flats, so only the major/minor mark changes.

Where both collections have a piece, piano-midi.de's is published: it is played by hand, with loud and soft notes,
pedalling and a living tempo, where Mutopia's files are made from the printed score and play every note alike.

### Which licence version (Mutopia)

On 2026-12-12 the Mutopia Project changed the licence field of its sources in bulk: every CC BY and CC BY-SA piece to
version 4.0, and every public-domain piece to CC0 1.0. Those changes give no record of the typesetters agreeing, and
a copy of a work keeps the licence its author gave it. So every song here keeps the licence it was published under:
the header at `licenceCommit` (the commit that only renamed the licences to SPDX ids), which is also what
mutopiaproject.org shows on each piece's page.

The scripts in `tools/` are not under these licences: they carry their own copyright notice.

## Building and checking

Needs Node.js 20 or later, [7-Zip](https://www.7-zip.org/) (`7z` on the PATH, or its path in `SEVEN_ZIP`) and git.

```sh
# Mutopia's sources at the two commits sources/mutopia.json names
git init mutopia
git -C mutopia remote add origin https://github.com/MutopiaProject/MutopiaProject
git -C mutopia fetch --depth 1 origin <licenceCommit>
git -C mutopia fetch --depth 1 origin <commit>
git -C mutopia -c core.longpaths=true checkout FETCH_HEAD

node tools/build-catalog.mjs --mutopia mutopia --midi <folder with the MIDI files> --download <new folder> --prune
node tools/verify.mjs --mutopia mutopia
node tools/licence-report.mjs
```

- The build finds each MIDI file under `--midi` by its size and SHA-256, so names and folders do not matter.
  `--download` fetches the files it did not find from mutopiaproject.org and piano-midi.de (one request a second) and
  checks them the same way, so the whole collection can be rebuilt from the two sites alone.
- A piano-midi.de song with `from` and `to` (ticks, at bar lines) is cut out of its file: what was set before the cut
  (tempo, time and key signatures, each channel's instrument, controllers and pedals) carries to its start.
- The same input gives byte-identical packs and the same catalogue: no dates, times or file attributes are stored.
- `verify.mjs` re-hashes every pack, tests it with 7-Zip, checks that it holds exactly the catalogue's files, checks
  the catalogue's fields, and refuses any licence that is not allowed or that differs from Mutopia's header.
- `licence-report.mjs --check` fails when `reports/licensing-report.md` is out of date.

## Adding a song

1. From Mutopia: find the piece on mutopiaproject.org; its page must name a public-domain, CC BY or CC BY-SA licence.
   Add it to `sources/mutopia.json`: its Mutopia id, the path of the LilyPond file whose `\header` has its `footer`,
   and each MIDI file's name, size and SHA-256 (of the file mutopiaproject.org serves), in the order of the work.
2. From piano-midi.de: add the file to `files` of `sources/pianomidi.json` (its name, path on the site, page, date,
   size and SHA-256) and a song to `songs` (id, title, composer, opus, style, instrument, `replaces` when Mutopia
   has the same piece, and `key` when the piece is in a minor key, such as `"A minor"`).
3. Add its composer to `sources/composers.json` if it is new.
4. Build, verify, write the report, and commit everything together.

## Thanks

To the Mutopia Project and its volunteer typesetters, who made these editions free for everyone, and to Bernd
Krueger, who played and shared the pieces of piano-midi.de.
