// Turns saved datasets into findings. The agent reads this report instead of raw data.
import path from 'node:path';
import { UserError, listDatasets, mdTable, siteDir, todayPT, writeFile } from './util.mjs';
import { aggregate, ctrCurve, strikingDistance, lowCtr, cannibalization } from './core.mjs';

export { ctrCurve, strikingDistance, lowCtr, cannibalization } from './core.mjs';

const pct = (n) => (n === null || n === undefined ? '' : `${(n * 100).toFixed(2)}%`);
const sum = (rows, key) => rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);
const newest = (sets) => sets.sort((a, b) =>
  (b.meta.end || '').localeCompare(a.meta.end || '') || b.meta.savedAt.localeCompare(a.meta.savedAt))[0];

export function analyze(args) {
  const dir = siteDir(args);
  const min = Number(args['min-impressions'] ?? 50);
  const top = Number(args.top ?? 25);
  const type = args.type || 'web';
  const unfiltered = (folder) => listDatasets(dir, folder).filter((d) => !d.meta.filters?.length && (d.meta.type || 'web') === type);
  const perf = unfiltered('performance');
  const comp = unfiltered('compare');
  const pick = (sets, dims) => newest(sets.filter((d) => d.meta.dims?.join() === dims));
  const out = [`# Search Console analysis: ${args.site}`, `Generated ${todayPT()} (search type: ${type}).`, ''];
  const missing = [];
  const section = (title, set, rows, note) => {
    const period = set?.meta.start ? ` (${set.meta.start} to ${set.meta.end})` : '';
    out.push(`## ${title}${period}`, ...(note ? [note, ''] : []),
      mdTable(rows.slice(0, top).map((r) => ({
        ...r,
        ...('ctr' in r && { ctr: pct(r.ctr) }), ...('prevCtr' in r && { prevCtr: pct(r.prevCtr) }),
        ...('expectedCtr' in r && { expectedCtr: pct(r.expectedCtr) }),
      }))),
      rows.length > top ? `_${rows.length - top} more rows in the saved data._\n` : '');
  };

  const dates = pick(perf, 'date');
  if (dates) {
    const t = aggregate(dates.rows.map((r) => ({ ...r, all: 'total' })), ['all']);
    section('Totals', dates, t.map(({ all, ...r }) => r));
  } else missing.push('date totals');

  for (const dim of ['device', 'country', 'searchAppearance']) {
    const set = pick(perf, dim);
    if (set) section(`By ${dim}`, set, [...set.rows].sort((a, b) => b.impressions - a.impressions));
  }

  for (const dim of ['query', 'page']) {
    const set = pick(comp, dim);
    if (!set) { missing.push(`${dim} comparison`); continue; }
    const cols = ({ ctr, prevCtr, impressionsChange, ...r }) => r;
    const vs = set.meta.previous ? `Compared with ${set.meta.previous.start} to ${set.meta.previous.end}. ` : '';
    section(`Biggest ${dim} losses`, set, set.rows.filter((r) => r.clicksChange < 0).map(cols),
      `${vs}"lost" can also mean the row fell below the export or API row limit.`);
    section(`Biggest ${dim} gains`, set, set.rows.filter((r) => r.clicksChange > 0).reverse().map(cols));
  }

  const queries = pick(perf, 'query');
  const pages = pick(perf, 'page');
  if (queries) {
    section('Striking distance queries (position 4-20)', queries, strikingDistance(queries.rows, min));
    section('Queries with low CTR for their position', queries, lowCtr(queries.rows, min),
      "Expected CTR is this site's median at that position. Check the live results page before rewriting titles: SERP features and AI answers also lower CTR.");
  } else missing.push('query data');
  if (pages) {
    section('Pages with low CTR for their position', pages, lowCtr(pages.rows, min));
    section('Pages with impressions but no clicks', pages,
      pages.rows.filter((r) => !r.clicks && r.impressions >= min).sort((a, b) => b.impressions - a.impressions));
  } else missing.push('page data');

  const qp = pick(perf, 'query,page');
  if (qp) section('Possible cannibalization', qp, cannibalization(qp.rows, min),
    'Several pages can legitimately rank for one query. Compare search intent before merging.');
  else missing.push('query+page data (API mode only)');

  const inspections = listDatasets(dir, 'inspection');
  if (inspections.length) {
    const latest = new Map();
    for (const d of inspections.sort((a, b) => a.meta.savedAt.localeCompare(b.meta.savedAt)))
      for (const r of d.rows) if (!r.error) latest.set(r.url, r);
    const groups = new Map();
    for (const r of latest.values()) {
      if (r.verdict === 'PASS') continue;
      const key = r.coverageState || r.verdict;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r.url);
    }
    const all = [...latest.values()];
    section(`URL Inspection: not indexed (${sum([...groups.values()].map((g) => ({ n: g.length })), 'n')} of ${all.length} inspected)`, null,
      [...groups].sort((a, b) => b[1].length - a[1].length).map(([reason, urls]) => ({ reason, urls: urls.length, examples: urls.slice(0, 5).join('<br>') })));
    section('Canonical mismatches', null, all.filter((r) => r.googleCanonical && r.userCanonical && r.googleCanonical !== r.userCanonical)
      .map((r) => ({ url: r.url, userCanonical: r.userCanonical, googleCanonical: r.googleCanonical })));
    section('Rich result problems', null, all.filter((r) => r.richResultIssues)
      .map((r) => ({ url: r.url, types: r.richResultTypes, issues: r.richResultIssues })));
  } else missing.push('URL inspections');

  const sitemapSet = newest(listDatasets(dir, 'sitemaps'));
  if (sitemapSet) section('Sitemaps', null, sitemapSet.rows);
  else missing.push('sitemaps');

  const robotsSet = newest(listDatasets(dir, 'robots'));
  if (robotsSet) section('robots.txt', null, robotsSet.rows, `HTTP ${robotsSet.meta.status}. AI crawler access: ${
    Object.entries(robotsSet.meta.aiAccess).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  else missing.push('robots.txt check');

  // Imported UI reports: newest copy of each exported table.
  for (const [folder, title] of [['indexing-issues', 'Page indexing reasons'], ['indexing-urls', 'Page indexing example URLs'],
    ['crawl', 'Crawl stats'], ['links', 'Links'], ['ai', 'Generative AI performance (impressions)']]) {
    const sets = listDatasets(dir, folder);
    if (!sets.length) { missing.push(title.toLowerCase()); continue; }
    const byTable = new Map();
    for (const s of sets.sort((a, b) => a.meta.savedAt.localeCompare(b.meta.savedAt)))
      byTable.set(`${s.meta.file}|${s.meta.issue ?? ''}|${s.rows.length && Object.keys(s.rows[0]).join()}`, s);
    for (const s of byTable.values())
      section(`${title}: ${s.meta.issue || path.basename(s.meta.file, path.extname(s.meta.file))}`, null, s.rows);
  }

  if (!perf.length && !comp.length && !inspections.length && missing.length >= 8 && !robotsSet && !sitemapSet)
    throw new UserError('No data to analyze yet. Run pull-all (API mode) or import (browser/manual mode) first.');
  out.push('## Not covered (no data)', missing.length ? missing.map((m) => `- ${m}`).join('\n') : '_Nothing missing._', '');

  const file = writeFile(path.join(dir, 'reports', `analysis-${todayPT()}-${type}.md`), out.join('\n'));
  return { report: file, missing };
}
