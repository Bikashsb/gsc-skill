import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs, resolveRange, comparisonRange, toCsv, parseCsv, siteSlug } from '../skills/gsc/scripts/lib/util.mjs';
import { parseFilter, aggregate, diffRows, pullAll } from '../skills/gsc/scripts/lib/pull.mjs';
import { parseRobots, blockedBy, sitemapUrls, inspect, robots, sitemaps } from '../skills/gsc/scripts/lib/site.mjs';
import { unzip, classify, importFiles } from '../skills/gsc/scripts/lib/import.mjs';
import { analyze, cannibalization } from '../skills/gsc/scripts/lib/analyze.mjs';
import { getLanguage, setLanguage, pickClient } from '../skills/gsc/scripts/lib/auth.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-test-'));

/** Builds a deflated ZIP in memory (CRC left at 0; the reader ignores it). */
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = zlib.deflateRawSync(Buffer.from(text)), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, data); centrals.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

test('arguments, dates and slugs', () => {
  assert.deepEqual(parseArgs(['a', '--x', '1', '--x=2', '--daily']), { _: ['a'], x: ['1', '2'], daily: true });
  assert.deepEqual(resolveRange({ range: '28d' }, '2026-11-30'), { start: '2026-10-31', end: '2026-11-27' });
  assert.deepEqual(resolveRange({ range: '3m' }, '2026-11-30'), { start: '2026-08-28', end: '2026-11-27' });
  assert.deepEqual(comparisonRange({ start: '2026-10-31', end: '2026-11-27' }), { start: '2026-10-03', end: '2026-10-30' });
  assert.deepEqual(comparisonRange({ start: '2024-02-29', end: '2024-02-29' }, 'year'), { start: '2023-02-28', end: '2023-02-28' });
  assert.throws(() => resolveRange({ start: '2026-02-30', end: '2026-03-01' }), /Invalid date/);
  assert.equal(siteSlug('sc-domain:example.com'), 'example.com');
  assert.equal(siteSlug('https://www.example.com/'), 'https_www.example.com');
  assert.ok(!siteSlug('../../etc').includes('/'));
});

test('CSV round trip and formula protection', () => {
  const rows = parseCsv(toCsv([{ query: '=SUM(A1)', n: -3 }, { query: 'a, "b"\nc', n: 1 }]));
  assert.deepEqual(rows, [['query', 'n'], ["'=SUM(A1)", '-3'], ['a, "b"\nc', '1']]);
});

test('filters, aggregation and comparison', () => {
  assert.deepEqual(parseFilter('query contains red shoes'), { dimension: 'query', operator: 'contains', expression: 'red shoes' });
  assert.throws(() => parseFilter('query has x'));
  const [a] = aggregate([
    { q: 'x', clicks: 1, impressions: 10, position: 2 }, { q: 'x', clicks: 1, impressions: 30, position: 6 },
  ], ['q']);
  assert.deepEqual(a, { q: 'x', clicks: 2, impressions: 40, ctr: 0.05, position: 5 });
  const diff = diffRows([{ q: 'new', clicks: 4, impressions: 9 }], [{ q: 'old', clicks: 7, impressions: 9 }], ['q']);
  assert.deepEqual(diff.map((r) => [r.q, r.clicksChange, r.status]), [['old', -7, 'lost'], ['new', 4, 'new']]);
});

test('robots.txt matching', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private/\nAllow: /private/ok$\nDisallow: /*?sort=\n\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://e.com/s.xml');
  assert.ok(blockedBy(r, 'https://e.com/private/x'));
  assert.equal(blockedBy(r, 'https://e.com/private/ok'), null);
  assert.ok(blockedBy(r, 'https://e.com/list?sort=1'));
  assert.equal(blockedBy(r, 'https://e.com/'), null);
  assert.ok(blockedBy(r, 'https://e.com/', 'GPTBot'));
  assert.deepEqual(r.sitemaps, ['https://e.com/s.xml']);
});

test('cannibalization ignores URL fragments', () => {
  const row = (page) => ({ query: 'q', page, clicks: 1, impressions: 100, position: 5 });
  assert.equal(cannibalization([row('https://e.com/a'), row('https://e.com/a#x')], 50).length, 0);
  assert.equal(cannibalization([row('https://e.com/a'), row('https://e.com/a/')], 50).length, 0);
  assert.equal(cannibalization([row('https://e.com/a'), row('https://e.com/b')], 50).length, 1);
});

test('imports UI exports from a ZIP and analyzes them', () => {
  const dir = tmp();
  const zip = path.join(dir, 'example-Performance.zip');
  fs.writeFileSync(zip, makeZip({
    'Queries.csv': 'Top queries,Clicks,Impressions,CTR,Position\nshoes,5,"1,000",0.5%,8.2\n',
    'Pages.csv': 'Top pages,Clicks,Impressions,CTR,Position\nhttps://e.com/,0,200,0%,12\n',
  }));
  assert.equal(unzip(fs.readFileSync(zip)).length, 2);
  const out = path.join(dir, 'data');
  const res = importFiles({ _: [zip], site: 'sc-domain:e.com', out });
  assert.deepEqual(res.imported.map((i) => i.detectedAs), ['performance', 'performance']);
  const report = fs.readFileSync(analyze({ site: 'sc-domain:e.com', out }).report, 'utf8');
  assert.match(report, /Striking distance[\s\S]*shoes \| 5 \| 1000 \| 0\.50%/);
  assert.throws(() => analyze({ site: 'sc-domain:empty.com', out }), /No data/);
});

test('classifies other exports', () => {
  const kind = (text, context = '') => classify('t.csv', parseCsv(text), context).kind;
  assert.equal(kind('Reason,Source,Validation,Pages\nSoft 404,Website,Failed,3\n'), 'indexing-issues');
  assert.equal(kind('URL,Last crawled\nhttps://e.com/,2026-11-01\n'), 'indexing-urls');
  assert.equal(kind('Target page,Incoming links,Linking sites\nhttps://e.com/,4,2\n'), 'links');
  assert.equal(kind('Date,Total crawl requests,Average response time (ms)\n2026-11-01,5,200\n'), 'crawl');
  assert.equal(kind('Top pages,Impressions\nhttps://e.com/,4\n', 'generative-ai'), 'ai');
  const cmp = classify('Queries.csv', parseCsv('Top queries,Last 28 days Clicks,Previous 28 days Clicks,Last 28 days Impressions,Previous 28 days Impressions\nx,2,9,10,20\n'));
  assert.equal(cmp.rows[0].clicksChange, -7);
});

test('chat language is saved', () => {
  process.env.GSC_CONFIG_DIR = tmp();
  assert.equal(getLanguage(), null);
  assert.equal(setLanguage('Bengali'), 'bn');
  assert.equal(getLanguage(), 'bn');
  assert.equal(setLanguage('Hindi'), 'hi');
  assert.equal(setLanguage('ur'), 'ur');
  assert.equal(setLanguage('en'), 'en');
  assert.throws(() => setLanguage('fr'), /Supported languages/);
});

test('chooses between own and shared Google app', () => {
  const dir = tmp();
  process.env.GSC_CONFIG_DIR = path.join(dir, 'config');
  process.env.GSC_SHARED_CLIENT = path.join(dir, 'shared.json');
  assert.throws(() => pickClient(), /No Google app ID/);
  const make = (name) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify({ installed: { client_id: name, client_secret: 's' } }));
    return file;
  };
  make('shared.json');
  assert.equal(pickClient().client_id, 'shared.json');
  assert.equal(pickClient({ client: make('own.json') }).client_id, 'own.json');
  fs.mkdirSync(process.env.GSC_CONFIG_DIR);
  fs.writeFileSync(path.join(process.env.GSC_CONFIG_DIR, 'client.json'), '{"client_id":"saved","client_secret":"s"}');
  assert.equal(pickClient().client_id, 'saved');
  assert.equal(pickClient({ shared: true }).client_id, 'shared.json');
});

test('API pipeline with a fake Google', async () => {
  const dir = tmp();
  process.env.GSC_CONFIG_DIR = path.join(dir, 'config');
  process.env.GSC_MAX_RETRIES = '0';
  fs.mkdirSync(process.env.GSC_CONFIG_DIR);
  fs.writeFileSync(path.join(process.env.GSC_CONFIG_DIR, 'client.json'), '{"client_id":"a","client_secret":"b"}');
  fs.writeFileSync(path.join(process.env.GSC_CONFIG_DIR, 'token.json'), JSON.stringify({ access_token: 't', expires_at: Date.now() + 3600000 }));
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/searchAnalytics/query')) {
      const q = JSON.parse(init.body);
      const key = { query: 'shoes', page: 'https://e.com/p', date: q.startDate, device: 'MOBILE', country: 'usa', searchAppearance: 'PRODUCT_SNIPPETS' };
      return json({ rows: [{ keys: q.dimensions.map((d) => key[d]), clicks: 3, impressions: 300, ctr: 0.01, position: 7 }] });
    }
    if (u.includes('urlInspection')) return json({ inspectionResult: { indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed' } } });
    if (u.endsWith('/sitemaps')) return json({ sitemap: [{ path: 'https://e.com/s.xml', errors: '1' }] });
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /p\n');
    if (u.endsWith('/s.xml')) return new Response('<sitemapindex><sitemap><loc>https://e.com/c.xml</loc></sitemap></sitemapindex>');
    if (u.endsWith('/c.xml')) return new Response('<urlset><url><loc>https://e.com/p?a=1&amp;b=2</loc></url></urlset>');
    return json({ error: { message: 'unexpected' } }, 404);
  };
  try {
    const args = { site: 'sc-domain:e.com', out: path.join(dir, 'data'), _: [] };
    const steps = await pullAll(args);
    assert.equal(steps.length, 9);
    assert.ok(steps.every((s) => !s.error), JSON.stringify(steps));
    assert.deepEqual(await sitemapUrls('https://e.com/s.xml'), ['https://e.com/p?a=1&b=2']);
    assert.equal((await inspect({ ...args, sitemap: 'https://e.com/s.xml' })).inspected, 1);
    assert.equal((await inspect({ ...args, sitemap: 'https://e.com/s.xml' })).alreadyDone, 1);
    assert.equal((await sitemaps(args)).sitemaps[0].errors, 1);
    assert.ok((await robots(args)).findings.some((f) => /impressions are now blocked/.test(f.issue)));
    const report = fs.readFileSync(analyze(args).report, 'utf8');
    for (const heading of ['Totals', 'Striking distance', 'URL Inspection', 'Sitemaps', 'robots.txt']) assert.match(report, new RegExp(heading));
  } finally { globalThis.fetch = realFetch; }
});
