// Merge translation outputs (/home/claude/i18n/out_*.json + seed.json) into src/i18n/locales/{te,hi}.ts
const fs = require('fs');
const dir = process.argv[2] || '/home/claude/i18n';
const merged = {};
for (const f of fs.readdirSync(dir).filter((x) => /^(out_\d+|seed)\.json$/.test(x))) Object.assign(merged, JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8')));
for (const lang of ['te', 'hi']) {
  const o = {};
  for (const [k, v] of Object.entries(merged)) if (v && v[lang] && v[lang] !== k) o[k] = v[lang];
  fs.writeFileSync(`src/i18n/locales/${lang}.ts`, 'const d: Record<string, string> = ' + JSON.stringify(o, null, 1) + ';\nexport default d;\n');
  console.log(lang, Object.keys(o).length);
}
const keys = JSON.parse(fs.readFileSync('src/i18n/keys.json', 'utf8'));
console.log('keys', keys.length, 'untranslated', keys.filter((k) => !merged[k]).length);
