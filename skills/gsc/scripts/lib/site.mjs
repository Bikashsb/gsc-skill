// URL Inspection, sitemaps and robots.txt.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { inspectUrl, listSitemaps } from './api.mjs';
import { UserError, listDatasets, requireSite, saveDataset, siteDir, stamp, todayPT, writeFile } from './util.mjs';
import { siteOrigin, inspectionRow, parseRobots, blockedBy, robotsFindings, aiAccess } from './core.mjs';

export { siteOrigin, inspectionRow, parseRobots, blockedBy } from './core.mjs';
import path from 'node:path';

const AGENT = 'gsc-skill';
async function getText(url) {
  const res = await fetch(url, { headers: { 'user-agent': AGENT }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const buf = Buffer.from(await res.arrayBuffer());
  const gzipped = buf[0] === 0x1f && buf[1] === 0x8b;
  return { status: res.status, finalUrl: res.url || url, text: (gzipped ? zlib.gunzipSync(buf) : buf).toString('utf8') };
}

const unescapeXml = (s) => s.replace(/^<!\[CDATA\[|\]\]>$/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** URLs from a sitemap or sitemap index. */
export async function sitemapUrls(url, limit = 50000, seen = new Set()) {
  if (seen.has(url) || seen.size >= 200) return [];
  seen.add(url);
  const { status, text } = await getText(url);
  if (status !== 200) throw new UserError(`Sitemap ${url} returned HTTP ${status}.`);
  const locs = [...text.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/g)].map((m) => unescapeXml(m[1]));
  if (!/<sitemapindex[\s>]/.test(text)) return locs.slice(0, limit);
  const out = [];
  for (const child of locs) {
    if (out.length >= limit) break;
    for (const u of await sitemapUrls(child, limit - out.length, seen)) out.push(u);
  }
  return out;
}

async function candidateUrls(args) {
  if (args.url) return [].concat(args.url);
  if (args.urls) return fs.readFileSync(args.urls, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l));
  if (args.sitemap) return sitemapUrls(args.sitemap);
  if (args.top) {
    const pages = listDatasets(siteDir(args), 'performance')
      .filter((d) => d.meta.dims.join() === 'page').sort((a, b) => b.meta.end.localeCompare(a.meta.end))[0];
    if (!pages) throw new UserError('No page data yet. Run: pull --dim page');
    return pages.rows.map((r) => r.page);
  }
  throw new UserError('Choose URLs with --url, --urls file.txt, --sitemap <url>, or --top.');
}

/** Inspects URLs (2,000/day per property). Already inspected URLs are skipped unless --refresh. */
export async function inspect(args) {
  const site = requireSite(args);
  const limit = Number(args.limit ?? 100);
  if (!(limit > 0)) throw new UserError('--limit must be a positive number.');
  const done = new Set(args.refresh ? [] :
    listDatasets(siteDir(args), 'inspection').flatMap((d) => d.rows.filter((r) => !r.error).map((r) => r.url)));
  const all = [...new Set(await candidateUrls(args))];
  const todo = all.filter((u) => !done.has(u));
  const batch = todo.slice(0, Math.min(limit, 2000));
  const rows = [];
  let stopped;
  for (const url of batch) {
    try { rows.push(inspectionRow(url, await inspectUrl(site, url))); }
    catch (e) {
      if (e.rateLimited || e.status === 401 || e.status === 403) {
        if (!rows.length) throw e;
        stopped = e.message;
        break;
      }
      rows.push({ url, error: e.message });
    }
    process.stderr.write(`\rInspected ${rows.length}/${batch.length}`);
  }
  if (batch.length) process.stderr.write('\n');
  const files = rows.length
    ? saveDataset(siteDir(args), 'inspection', `inspection-${stamp()}`, { kind: 'inspection', source: 'api', site }, rows, args.format)
    : [];
  return { inspected: rows.length, alreadyDone: all.length - todo.length, remaining: todo.length - rows.length, stopped, files };
}

export async function sitemaps(args) {
  const rows = (await listSitemaps(requireSite(args))).map((s) => ({
    path: s.path, type: s.type ?? '', isIndex: Boolean(s.isSitemapsIndex), pending: Boolean(s.isPending),
    lastSubmitted: s.lastSubmitted ?? '', lastDownloaded: s.lastDownloaded ?? '',
    errors: Number(s.errors ?? 0), warnings: Number(s.warnings ?? 0),
    submittedUrls: (s.contents ?? []).reduce((n, c) => n + Number(c.submitted ?? 0), 0),
  }));
  const files = saveDataset(siteDir(args), 'sitemaps', `sitemaps-${todayPT()}`,
    { kind: 'sitemaps', source: 'api', site: args.site }, rows, args.format);
  return { sitemaps: rows, files };
}

export async function robots(args) {
  const site = requireSite(args);
  const origin = args.origin || siteOrigin(site);
  const { status, finalUrl, text } = await getText(`${origin}/robots.txt`);
  const { ok, parsed, findings } = robotsFindings(origin, status, text);
  const add = (severity, issue, fix) => findings.push({ severity, issue, fix });

  const pages = listDatasets(siteDir(args), 'performance').filter((d) => d.meta.dims.join() === 'page').flatMap((d) => d.rows);
  const blockedPages = [...new Set(pages.map((r) => r.page))].filter((p) => {
    try { return new URL(p).origin === new URL(finalUrl).origin && blockedBy(parsed, p); } catch { return false; }
  });
  if (blockedPages.length)
    add('high', `${blockedPages.length} pages with search impressions are now blocked, e.g. ${blockedPages.slice(0, 5).join(', ')}`, 'Confirm each block is intended.');

  const result = { url: finalUrl, status, sitemaps: parsed.sitemaps, aiAccess: aiAccess(parsed, origin), findings };
  const dir = siteDir(args);
  if (ok) writeFile(path.join(dir, 'robots', `robots-${todayPT()}.txt`), text);
  saveDataset(dir, 'robots', `robots-check-${todayPT()}`, { kind: 'robots', source: 'live', site, ...result }, findings, 'json');
  return result;
}
