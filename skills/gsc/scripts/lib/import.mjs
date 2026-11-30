// Reads files exported from the Search Console web UI (browser and manual modes).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { UserError, parseCsv, saveDataset, siteDir, todayPT } from './util.mjs';
import { diffRows } from './pull.mjs';

const MAX_UNZIPPED = 200 * 1024 * 1024;

/** Minimal ZIP reader (stored and deflate). Entries are read into memory, never written to paths. */
export function unzip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new UserError('Not a valid ZIP file.');
  const entries = [];
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new UserError('Damaged ZIP file.');
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (!name.endsWith('/')) {
      if (method !== 0 && method !== 8) throw new UserError(`Unsupported ZIP compression in ${name}.`);
      entries.push({ name, data: method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED }) : raw });
    }
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

const DIM_HEADERS = {
  'top queries': 'query', queries: 'query', query: 'query',
  'top pages': 'page', pages: 'page', page: 'page',
  country: 'country', countries: 'country',
  device: 'device', devices: 'device',
  date: 'date', 'search appearance': 'searchAppearance',
};
const METRICS = ['clicks', 'impressions', 'ctr', 'position'];

export function toNumber(v) {
  const s = String(v ?? '').trim();
  if (!s || s === '-' || s === '~') return null;
  const pct = s.endsWith('%');
  const n = Number(s.replace(/[,%\s]/g, ''));
  return Number.isNaN(n) ? null : pct ? Math.round(n * 1000) / 100000 : n;
}

const camel = (h) => h.trim().toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')) || 'column';
const objects = (header, body) => body.map((r) => Object.fromEntries(header.map((h, i) => {
  const v = (r[i] ?? '').replace(/^'(?=[=+@\t\r-])/, '');
  return [camel(h), /^-?[\d,]*\.?\d+%?$/.test(v.trim()) ? toNumber(v) : v];
})));

/** Decide what a CSV is from its headers (English UI). `context` is the ZIP or folder name. */
export function classify(name, table, context = '') {
  const [header = [], ...body] = table;
  const h = header.map((x) => x.trim().toLowerCase());
  const has = (...names) => names.every((n) => h.includes(n));
  const hint = `${context} ${name}`.toLowerCase();
  const generative = /generative|gen.?ai|ai.?(overview|mode|performance|feature)/.test(hint);
  const dim = DIM_HEADERS[h[0]];

  if (dim && h.includes('impressions') && generative)
    return { folder: 'ai', kind: 'ai', dims: [dim], rows: objects(header, body).map((r) => ({ [dim]: Object.values(r)[0], impressions: r.impressions })) };

  if (dim && h.includes('clicks') && h.includes('impressions'))
    return {
      folder: 'performance', kind: 'performance', dims: [dim],
      rows: body.map((r) => ({
        [dim]: r[0].replace(/^'(?=[=+@\t\r-])/, ''),
        ...Object.fromEntries(METRICS.map((m) => [m, toNumber(r[h.indexOf(m)]) ?? 0])),
      })),
    };

  // Comparison exports have two columns per metric, e.g. "Last 28 days Clicks", "Previous 28 days Clicks".
  const pairs = METRICS.map((m) => h.map((x, i) => (x.endsWith(` ${m}`) && !x.endsWith('difference') ? i : -1)).filter((i) => i >= 0));
  if (dim && pairs[0].length === 2 && pairs[1].length === 2) {
    const side = (n) => body.map((r) => ({
      [dim]: r[0], ...Object.fromEntries(METRICS.map((m, k) => [m, toNumber(r[pairs[k][n]]) ?? 0])),
    })).filter((r) => r.impressions > 0);
    return { folder: 'compare', kind: 'compare', dims: [dim], rows: diffRows(side(0), side(1), [dim]) };
  }

  const rows = objects(header, body);
  const report = (type) => ({ folder: type, kind: type, rows });
  if (has('reason', 'pages')) return report('indexing-issues');
  if (has('url', 'last crawled') && !/crawl.?stats|crawl requests/.test(hint)) return report('indexing-urls');
  if (has('property', 'value')) return report('indexing-meta');
  if (/crawl/.test(hint) || h.some((x) => /crawl requests|response time|download size/.test(x))) return report('crawl');
  if (h.some((x) => /incoming links|linking pages|linking sites|linking page|link text|target pages?$/.test(x))) return report('links');
  if (generative) return report('ai');
  if (/index|coverage/.test(hint) && has('date')) return report('indexing-trend');
  return report('other');
}

function collect(input) {
  const stat = fs.statSync(input);
  if (stat.isDirectory())
    return fs.readdirSync(input).filter((f) => !f.startsWith('.')).flatMap((f) => collect(path.join(input, f)));
  if (/\.zip$/i.test(input))
    return unzip(fs.readFileSync(input)).filter((e) => /\.(csv|tsv)$/i.test(e.name))
      .map((e) => ({ name: path.basename(e.name), context: path.basename(input, path.extname(input)), text: e.data.toString('utf8') }));
  if (/\.(csv|tsv)$/i.test(input))
    return [{ name: path.basename(input), context: path.basename(path.dirname(input)), text: fs.readFileSync(input, 'utf8') }];
  return [];
}

export function importFiles(args) {
  const input = args._[0];
  const dir = siteDir(args);
  if (!input || !fs.existsSync(input)) throw new UserError('Usage: import <file.zip | file.csv | folder> --site <site>');
  const files = collect(input);
  if (!files.length) throw new UserError('No CSV or ZIP files found. In Search Console choose Export > Download CSV.');

  // Drill-down exports name their issue in Metadata.csv; attach it to the URL list.
  const parsed = files.map((f) => ({ ...f, ...classify(f.name, parseCsv(f.text), args.report ? `${args.report} ${f.context}` : f.context) }));
  const issueFor = new Map(parsed.filter((p) => p.kind === 'indexing-meta')
    .map((p) => [p.context, p.rows.find((r) => /issue/i.test(r.property))?.value]));

  const imported = parsed.map((p, n) => {
    const issue = p.kind === 'indexing-urls' ? args.issue || issueFor.get(p.context) || '' : undefined;
    const meta = {
      kind: p.kind, source: 'import', site: args.site, dims: p.dims, type: args.type || 'web',
      start: args.start || '', end: args.end || todayPT(), file: p.name, export: p.context, issue,
    };
    saveDataset(dir, p.folder, `${meta.end}__${p.context}__${path.basename(p.name, path.extname(p.name))}__${n}`, meta, p.rows, args.format);
    return { file: p.name, detectedAs: p.kind, rows: p.rows.length, ...(issue !== undefined && { issue: issue || 'unknown, re-import with --issue "<reason>"' }) };
  });
  return { imported };
}
