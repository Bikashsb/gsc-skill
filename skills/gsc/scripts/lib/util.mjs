import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './core.mjs';

export { UserError, isoDate, toDate, addDays, dayCount, addMonths, todayPT, resolveRange, comparisonRange } from './core.mjs';

/** --key value, --key=value, --flag. Repeated keys become arrays. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    let key = a.slice(2), val = true;
    const eq = key.indexOf('=');
    if (eq >= 0) { val = key.slice(eq + 1); key = key.slice(0, eq); }
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) val = argv[++i];
    if (key in out) out[key] = [].concat(out[key], val);
    else out[key] = val;
  }
  return out;
}

// ---------- CSV ----------
// Cells that a spreadsheet would run as a formula get a leading apostrophe.
const FORMULA = /^[=+@\t\r]|^-(?![\d.])/;
export function toCsv(rows, columns = Object.keys(rows[0] ?? {})) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && FORMULA.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns, ...rows.map((r) => columns.map((c) => r[c]))]
    .map((line) => line.map(cell).join(',')).join('\n') + '\n';
}

/** Returns an array of string arrays. Handles quotes, BOM, CRLF, and tab-separated files. */
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0);
  const sep = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}

export function mdTable(rows, columns = Object.keys(rows[0] ?? {})) {
  if (!rows.length) return '_No rows._\n';
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
  return [
    `| ${columns.join(' | ')} |`,
    `|${columns.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${columns.map((c) => esc(r[c])).join(' | ')} |`),
  ].join('\n') + '\n';
}

// ---------- storage ----------
export const dataRoot = (args = {}) => path.resolve(args.out || process.env.GSC_DATA_DIR || 'gsc-data');

export function siteSlug(site) {
  const slug = String(site)
    .replace(/^sc-domain:/, '')
    .replace(/^(https?):\/\//, '$1_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._]+|_+$/g, '');
  if (!slug) throw new UserError(`Invalid site "${site}".`);
  return slug;
}

export function requireSite(args) {
  if (typeof args.site !== 'string')
    throw new UserError('Missing --site, e.g. --site sc-domain:example.com or --site https://www.example.com/');
  return args.site;
}

export const siteDir = (args) => path.join(dataRoot(args), siteSlug(requireSite(args)));

export function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

/** Saves a dataset as JSON (always, used by analyze) plus any requested CSV / Markdown copy. */
export function saveDataset(dir, folder, name, meta, rows, format = 'csv') {
  const base = path.join(dir, folder, name.replace(/[^a-zA-Z0-9._+-]+/g, '-').slice(0, 180));
  const files = [writeFile(`${base}.json`, JSON.stringify({ meta: { ...meta, savedAt: new Date().toISOString() }, rows }))];
  const formats = String(format).split(',').map((f) => f.trim());
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (formats.includes('csv')) files.push(writeFile(`${base}.csv`, toCsv(rows, columns)));
  if (formats.includes('md')) files.push(writeFile(`${base}.md`, mdTable(rows, columns)));
  return files;
}

export function listDatasets(dir, folder) {
  const full = path.join(dir, folder);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith('.json')).map((f) => {
    const data = JSON.parse(fs.readFileSync(path.join(full, f), 'utf8'));
    return { ...data, file: path.join(full, f) };
  });
}
