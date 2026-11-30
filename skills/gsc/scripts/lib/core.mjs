// Pure logic shared by the local skill and the MCP server. No Node-only imports here.
export class UserError extends Error {}

// ---------- dates (Search Console reports in Pacific Time) ----------
const DAY = 86400000;
export const isoDate = (d) => d.toISOString().slice(0, 10);
export function toDate(s) {
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(+d) || isoDate(d) !== s)
    throw new UserError(`Invalid date "${s}". Use YYYY-MM-DD.`);
  return d;
}
export const addDays = (s, n) => isoDate(new Date(+toDate(s) + n * DAY));
export const dayCount = (start, end) => Math.round((toDate(end) - toDate(start)) / DAY) + 1;
export function addMonths(s, n) {
  const d = toDate(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoDate(d);
}
export function todayPT(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** Explicit --start/--end, or --range like 7d, 28d, 3m, 16m (ends 3 days ago, when data is final). */
export function resolveRange({ start, end, range = '28d' }, today = todayPT()) {
  if (start || end) {
    if (!start || !end) throw new UserError('Give both --start and --end.');
    if (toDate(start) > toDate(end)) throw new UserError('--start is after --end.');
    return { start, end };
  }
  const m = /^(\d+)([dm])$/.exec(range);
  if (!m || +m[1] < 1) throw new UserError(`Invalid --range "${range}". Examples: 7d, 28d, 3m, 16m.`);
  const last = addDays(today, -3);
  const first = m[2] === 'd' ? addDays(last, -(+m[1] - 1)) : addDays(addMonths(last, -m[1]), 1);
  return { start: first, end: last };
}

/** The period to compare against: "previous" (same length, just before) or "year" (same dates, last year). */
export function comparisonRange({ start, end }, vs = 'previous') {
  if (vs === 'previous') {
    const prevEnd = addDays(start, -1);
    return { start: addDays(prevEnd, -(dayCount(start, end) - 1)), end: prevEnd };
  }
  if (vs === 'year') return { start: addMonths(start, -12), end: addMonths(end, -12) };
  throw new UserError('--vs must be "previous" or "year".');
}

const OPERATORS = ['equals', 'notEquals', 'contains', 'notContains', 'includingRegex', 'excludingRegex'];
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** "query contains shoes" -> API filter */
export function parseFilter(text) {
  const m = /^(\w+)\s+(\w+)\s+(.+)$/.exec(String(text).trim());
  if (!m || !OPERATORS.includes(m[2]))
    throw new UserError(`Invalid --filter "${text}". Format: "<dimension> <${OPERATORS.join('|')}> <value>"`);
  return { dimension: m[1], operator: m[2], expression: m[3] };
}

export const flatten = (dims, r) => ({
  ...Object.fromEntries(dims.map((d, i) => [d, r.keys[i]])),
  clicks: r.clicks, impressions: r.impressions, ctr: round(r.ctr, 4), position: round(r.position),
});

/** Merge rows that share dimension keys. Position is weighted by impressions, as Search Console does. */
export function aggregate(rows, dims) {
  const map = new Map();
  for (const r of rows) {
    const key = JSON.stringify(dims.map((d) => r[d]));
    let a = map.get(key);
    if (!a) map.set(key, (a = { ...Object.fromEntries(dims.map((d) => [d, r[d]])), clicks: 0, impressions: 0, weight: 0 }));
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    a.weight += r.position * r.impressions;
  }
  return [...map.values()].map(({ weight, ...a }) => ({
    ...a,
    ctr: a.impressions ? round(a.clicks / a.impressions, 4) : 0,
    position: a.impressions ? round(weight / a.impressions) : 0,
  })).sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions);
}

export function diffRows(current, previous, dims) {
  const key = (r) => JSON.stringify(dims.map((d) => r[d]));
  const prev = new Map(previous.map((r) => [key(r), r]));
  const row = (c, p) => ({
    ...Object.fromEntries(dims.map((d) => [d, (c ?? p)[d]])),
    clicks: c?.clicks ?? 0, prevClicks: p?.clicks ?? 0, clicksChange: (c?.clicks ?? 0) - (p?.clicks ?? 0),
    impressions: c?.impressions ?? 0, prevImpressions: p?.impressions ?? 0,
    impressionsChange: (c?.impressions ?? 0) - (p?.impressions ?? 0),
    ctr: c?.ctr ?? null, prevCtr: p?.ctr ?? null,
    position: c?.position ?? null, prevPosition: p?.position ?? null,
    status: !p ? 'new' : !c ? 'lost' : 'both',
  });
  const out = current.map((c) => {
    const p = prev.get(key(c));
    prev.delete(key(c));
    return row(c, p);
  });
  for (const p of prev.values()) out.push(row(null, p));
  return out.sort((a, b) => a.clicksChange - b.clicksChange || a.impressionsChange - b.impressionsChange);
}

const sum = (rows, key) => rows.reduce((n, r) => n + (Number(r[key]) || 0), 0);

/** Median CTR per rounded position, taken from this site's own rows. */
export function ctrCurve(rows, minImpressions) {
  const buckets = new Map();
  for (const r of rows) {
    const pos = Math.round(r.position);
    if (r.impressions < minImpressions || pos < 1 || pos > 10) continue;
    if (!buckets.has(pos)) buckets.set(pos, []);
    buckets.get(pos).push(r.ctr);
  }
  const curve = new Map();
  for (const [pos, list] of buckets) {
    if (list.length < 5) continue;
    list.sort((a, b) => a - b);
    const mid = list.length >> 1;
    curve.set(pos, list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2);
  }
  return curve;
}

export const strikingDistance = (rows, minImpressions) =>
  rows.filter((r) => r.position >= 4 && r.position <= 20 && r.impressions >= minImpressions)
    .sort((a, b) => b.impressions - a.impressions);

export function lowCtr(rows, minImpressions) {
  const curve = ctrCurve(rows, minImpressions);
  return rows.flatMap((r) => {
    const expected = curve.get(Math.round(r.position));
    if (!expected || r.impressions < minImpressions || r.ctr >= expected * 0.6) return [];
    return [{ ...r, expectedCtr: expected, missedClicks: Math.round((expected - r.ctr) * r.impressions) }];
  }).sort((a, b) => b.missedClicks - a.missedClicks);
}

/** Queries where two or more pages each take a meaningful share of impressions. */
export function cannibalization(rows, minImpressions) {
  const byQuery = new Map();
  for (const r of rows) {
    if (!byQuery.has(r.query)) byQuery.set(r.query, []);
    byQuery.get(r.query).push(r);
  }
  return [...byQuery].flatMap(([query, list]) => {
    const total = sum(list, 'impressions');
    // #fragments and trailing-slash variants of one URL count as the same page.
    const pages = aggregate(list.map((r) => ({ ...r, page: r.page.split('#')[0].replace(/(?<=[^/])\/(?=$|\?)/, '') })), ['page'])
      .filter((p) => p.impressions / total >= 0.2).sort((a, b) => b.impressions - a.impressions);
    if (total < minImpressions || pages.length < 2) return [];
    return [{
      query, impressions: total, clicks: sum(list, 'clicks'),
      pages: pages.map((p) => `${p.page} (pos ${p.position}, ${p.clicks} clicks)`).join('<br>'),
    }];
  }).sort((a, b) => b.impressions - a.impressions);
}

export const siteOrigin = (site) =>
  site.startsWith('sc-domain:') ? `https://${site.slice(10)}` : new URL(site).origin;

export function inspectionRow(url, r = {}) {
  const i = r.indexStatusResult ?? {};
  const rich = r.richResultsResult;
  return {
    url,
    verdict: i.verdict ?? '',
    coverageState: i.coverageState ?? '',
    robotsTxtState: i.robotsTxtState ?? '',
    indexingState: i.indexingState ?? '',
    pageFetchState: i.pageFetchState ?? '',
    lastCrawlTime: i.lastCrawlTime ?? '',
    crawledAs: i.crawledAs ?? '',
    googleCanonical: i.googleCanonical ?? '',
    userCanonical: i.userCanonical ?? '',
    inSitemaps: (i.sitemap ?? []).join(' '),
    referringUrls: (i.referringUrls ?? []).slice(0, 5).join(' '),
    richResultsVerdict: rich?.verdict ?? '',
    richResultTypes: (rich?.detectedItems ?? []).map((d) => d.richResultType).join('; '),
    richResultIssues: [...new Set((rich?.detectedItems ?? [])
      .flatMap((d) => (d.items ?? []).flatMap((it) => (it.issues ?? []).map((x) => x.issueMessage))))].join('; '),
    inspectedAt: todayPT(),
  };
}

// ---------- robots.txt (matching rules follow RFC 9309 / Google) ----------
export function parseRobots(text) {
  const groups = [], sitemaps = [], unknown = [];
  let group = null, lastWasAgent = false;
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) { unknown.push({ line: i + 1, text: raw.trim() }); return; }
    const field = m[1].toLowerCase(), value = m[2].trim();
    if (field === 'user-agent') {
      if (!lastWasAgent) groups.push((group = { agents: [], rules: [] }));
      group.agents.push(value.toLowerCase());
      lastWasAgent = true;
      return;
    }
    if (field === 'sitemap') { sitemaps.push(value); return; }
    lastWasAgent = false;
    if (field === 'allow' || field === 'disallow') {
      if (!group) unknown.push({ line: i + 1, text: raw.trim() });
      else if (value) group.rules.push({ allow: field === 'allow', path: value, line: i + 1 });
    } else unknown.push({ line: i + 1, text: raw.trim() });
  });
  return { groups, sitemaps, unknown };
}

function pathMatches(pattern, target) {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}${anchored ? '$' : ''}`).test(target);
}

/** The rule blocking a URL for a crawler, or null if allowed. */
export function blockedBy(robots, url, agent = 'googlebot') {
  const u = new URL(url);
  const target = u.pathname + u.search;
  let matching = robots.groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  if (!matching.length) matching = robots.groups.filter((g) => g.agents.includes('*'));
  const hits = matching.flatMap((g) => g.rules).filter((r) => pathMatches(r.path, target))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return hits[0] && !hits[0].allow ? hits[0] : null;
}



/** Findings that depend only on the robots.txt response. */
export function robotsFindings(origin, status, text) {
  const ok = status >= 200 && status < 300;
  const parsed = parseRobots(ok ? text : '');
  const findings = [];
  const add = (severity, issue, fix) => findings.push({ severity, issue, fix });

  if (status >= 500 || status === 429) add('critical', `robots.txt returns HTTP ${status}; Google may stop crawling the site.`, 'Make robots.txt return 200.');
  else if (status >= 400) add('low', `robots.txt returns HTTP ${status}; Google treats the site as fully crawlable.`, 'Add a robots.txt that lists the sitemap.');
  if (ok && /<html[\s>]/i.test(text)) add('high', 'robots.txt returns an HTML page.', 'Serve a plain text file.');
  if (ok && new TextEncoder().encode(text).length > 500 * 1024) add('high', 'File is over 500 KiB; Google ignores the rest.', 'Shorten the file.');
  if (blockedBy(parsed, `${origin}/`)) add('critical', 'The homepage is blocked for Googlebot.', 'Remove the rule that blocks "/".');
  if (ok && !parsed.sitemaps.length) add('medium', 'No Sitemap line.', `Add "Sitemap: ${origin}/sitemap.xml" using the real sitemap URL.`);
  for (const u of parsed.unknown) add('low', `Line ${u.line} is not a directive Google supports: ${u.text}`, 'Remove or correct it.');
  for (const g of parsed.groups)
    for (const r of g.rules)
      if (!r.allow && /\.(css|js)\b|\/(wp-includes|assets|static|_next)\b/i.test(r.path))
        add('high', `Line ${r.line} may block CSS or JavaScript needed for rendering: ${r.path}`, 'Allow rendering resources.');

  return { ok, parsed, findings };
}

export const AI_AGENTS = ['Google-Extended', 'GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'CCBot'];
export const aiAccess = (parsed, origin) =>
  Object.fromEntries(AI_AGENTS.map((a) => [a, blockedBy(parsed, `${origin}/`, a) ? 'blocked' : 'allowed']));
