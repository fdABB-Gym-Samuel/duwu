// Builds data/hsk.tsv.gz from complete-hsk-vocabulary's complete.min.json
// (https://github.com/drkameleon/complete-hsk-vocabulary, MIT).
//   node scripts/build-hsk.mjs path/to/complete.min.json
// Columns: simplified, pinyin (tone marks), meanings (; separated),
// HSK 2.0 level (0 = none), HSK 3.0 level (0 = none; 7 = levels 7-9), frequency rank.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const words = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const level = (ls, prefix) => {
	const l = ls.filter((x) => x.startsWith(prefix)).map((x) => Number(x.slice(1)));
	return l.length ? Math.min(...l) : 0;
};
const rows = words.map((w) => {
	const f = w.f[0];
	return [w.s, f.i.y, f.m.slice(0, 3).join('; ').replace(/[\t\n]/g, ' '), level(w.l, 'o'), level(w.l, 'n'), w.q ?? 0].join('\t');
});
writeFileSync('data/hsk.tsv.gz', gzipSync(rows.join('\n') + '\n', { level: 9 }));
console.log(`${rows.length} words`);
