// Puts a folder of MP3s into the game's soundtrack. Needs ffmpeg and ffprobe.
//   node tools/add-tracks.mjs <folder with mp3s> [--cover picture.jpg] [--album "Coral: original soundtrack"]
// Writes assets/music/: each song under a plain web name (the same audio, bit for bit; the picture inside is taken out so it starts faster), its picture as a
// small JPEG, and tracks.json, which src/life/soundtrack.js reads. Names, artist and pictures come from the tags in the files. Order: track number, then the
// title track (named like the game), then A to Z. The list in tracks.json can be reordered by hand. The folder it reads from is never changed.
import { execFileSync, spawnSync } from 'child_process'; import fs from 'fs'; import path from 'path';
const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf('--' + n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const cover = opt('cover'), album = opt('album', 'Coral: original soundtrack'), src = args[0], out = path.resolve(import.meta.dirname, '../assets/music'), LOUD = -14.5; // LOUD: every song is levelled to this (LUFS) while playing
if (!src) { console.log('node tools/add-tracks.mjs <folder with mp3s> [--cover picture] [--album name]'); process.exit(1); }
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]), slug = (s) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track'; fs.mkdirSync(out, { recursive: true });
const songs = fs.readdirSync(src).filter((f) => /\.mp3$/i.test(f)).map((f) => { const file = path.join(src, f), p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file])), g = Object.fromEntries(Object.entries(p.format.tags || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const m = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr, lufs = +(m.match(/I:\s+(-?[\d.]+) LUFS(?![\s\S]*I:\s)/)?.[1] ?? LOUD);
  return { file, title: (g.title || path.basename(f, path.extname(f)).replace(/[_-]+/g, ' ')).trim(), artist: (g.artist || '').trim(), date: g.date, n: parseInt(g.track) || 0, seconds: Math.round(+p.format.duration), lufs, pic: p.streams.some((s) => s.codec_type === 'video') }; });
const lead = (s) => (s.title.toLowerCase() === 'coral' ? 0 : 1); songs.sort((a, b) => (a.n || 999) - (b.n || 999) || lead(a) - lead(b) || a.title.localeCompare(b.title));
const seen = new Set(), tracks = songs.map((s, i) => { let id = slug(s.title); while (seen.has(id)) id += '-2'; seen.add(id); const mp3 = path.join(out, id + '.mp3');
  ff('-i', s.file, '-map', '0:a:0', '-c', 'copy', '-map_metadata', '-1', '-id3v2_version', '3', '-metadata', 'title=' + s.title, '-metadata', 'artist=' + s.artist, '-metadata', 'album=' + album, '-metadata', 'track=' + (i + 1), ...(s.date ? ['-metadata', 'date=' + s.date] : []), mp3);
  const t = { id, title: s.title, artist: s.artist, file: id + '.mp3', seconds: s.seconds }; const gain = +(10 ** ((LOUD - s.lufs) / 20)).toFixed(3); if (Math.abs(gain - 1) > 0.02) t.gain = gain;
  if (s.pic) { t.art = id + '.jpg'; ff('-i', s.file, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=480:-2:flags=lanczos', '-q:v', '4', path.join(out, t.art)); } console.log(String(i + 1).padStart(2), s.title.padEnd(26), s.seconds + ' s', s.lufs + ' LUFS', (fs.statSync(mp3).size / 1e6).toFixed(1) + ' MB'); return t; });
const by = [...new Set(tracks.map((t) => t.artist).filter(Boolean))], old = fs.existsSync(path.join(out, 'tracks.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'tracks.json'))) : {}, data = { album, by: by.length === 1 ? by[0] : '', cover: old.cover };
if (cover) { data.cover = 'cover.jpg'; ff('-i', cover, '-vf', 'scale=900:900:flags=lanczos', '-q:v', '3', path.join(out, 'cover.jpg')); }
fs.writeFileSync(path.join(out, 'tracks.json'), JSON.stringify({ ...data, tracks }, null, 1) + '\n');
