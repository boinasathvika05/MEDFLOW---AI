// One-off codemod: wraps static English UI text in t("...") and writes src/i18n/keys.json.
// Usage: node scripts/i18n-wrap.cjs [--dry]
const ts = require(process.env.TS_PATH || 'typescript');
const fs = require('fs');
const path = require('path');
const DRY = process.argv.includes('--dry');
const ATTRS = new Set(['placeholder', 'label', 'title', 'aria-label', 'alt', 'subtitle', 'description', 'caption', 'hint', 'helper', 'heading', 'eyebrow']);
const PROPS = new Set(['label', 'title', 'subtitle', 'description', 'desc', 'tagline', 'hint', 'caption', 'heading', 'eyebrow']);
const files = [];
(function w(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) { if (p.includes(path.join('components', 'demo'))) continue; w(p); }
    else if (p.endsWith('.tsx')) files.push(p);
  }
})('src/components');
files.push('src/App.tsx', 'src/context/MediFlowContext.tsx');
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&nbsp;': ' ' };
const keys = new Set();
let wrapped = 0;
const hasWords = (s) => /[A-Za-z]{2,}/.test(s);
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (src.includes("i18n'") && src.includes('import { t }')) continue;
  const ctxOnly = f.endsWith('MediFlowContext.tsx');
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  const add = (start, end, text) => edits.push({ start, end, text });
  const lit = (s) => JSON.stringify(s);
  (function v(n) {
    if (!ctxOnly) {
      if (ts.isJsxText(n)) {
        const raw = n.getText();
        let ok = true;
        const decoded = raw.replace(/&[#\w]+;/g, (m) => { if (ENT[m] !== undefined) return ENT[m]; ok = false; return m; });
        const collapsed = decoded.replace(/\s+/g, ' ').trim();
        if (ok && hasWords(collapsed) && !/[{}<>]/.test(collapsed)) {
          const lead = /^[ \t]+/.test(raw) && !/^\s*\n/.test(raw);
          const trail = /[ \t]+$/.test(raw) && !/\n\s*$/.test(raw);
          const out = (lead ? "{' '}" : '') + '{t(' + lit(collapsed) + ')}' + (trail ? "{' '}" : '');
          const lws = raw.match(/^\s*/)[0];
          const tws = raw.match(/\s*$/)[0];
          add(n.getStart() + lws.length, n.getEnd() - tws.length, out);
          keys.add(collapsed); wrapped++;
        }
      }
      if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && ATTRS.has(n.name.getText())) {
        const val = n.initializer.text.trim();
        if (hasWords(val) && !/[\\]/.test(val)) {
          add(n.initializer.getStart(), n.initializer.getEnd(), '{t(' + lit(n.initializer.text) + ')}');
          keys.add(n.initializer.text); wrapped++;
        }
      }
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && PROPS.has(n.name.text) &&
          (ts.isStringLiteral(n.initializer) || ts.isNoSubstitutionTemplateLiteral(n.initializer))) {
        const val = n.initializer.text;
        if (hasWords(val)) {
          add(n.initializer.getStart(), n.initializer.getEnd(), 't(' + lit(val) + ')');
          keys.add(val); wrapped++;
        }
      }
    }
    if (ts.isCallExpression(n) && n.expression.getText().endsWith('notifyToast')) {
      const a = n.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && hasWords(a.text)) {
        add(a.getStart(), a.getEnd(), 't(' + lit(a.text) + ')');
        keys.add(a.text); wrapped++;
      }
    }
    ts.forEachChild(n, v);
  })(sf);
  if (!edits.length) continue;
  // drop nested edits (outer wins is not needed here; none overlap by construction)
  edits.sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  let last = 0;
  sf.statements.forEach((s) => { if (ts.isImportDeclaration(s)) last = s.getEnd(); });
  let rel = path.relative(path.dirname(f), 'src/i18n').split(path.sep).join('/');
  if (!rel.startsWith('.')) rel = './' + rel;
  const imp = "\nimport { t } from '" + rel + "';";
  const shift = edits.filter((e) => e.start < last).reduce((a, e) => a + e.text.length - (e.end - e.start), 0);
  out = out.slice(0, last + shift) + imp + out.slice(last + shift);
  if (!DRY) fs.writeFileSync(f, out);
}
if (!DRY) fs.writeFileSync('src/i18n/keys.json', JSON.stringify([...keys].sort(), null, 1));
console.log('wrapped', wrapped, 'unique keys', keys.size);
