import { accessToken } from './auth.mjs';
import { UserError } from './util.mjs';

const WEBMASTERS = 'https://www.googleapis.com/webmasters/v3';
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
export const PAGE_SIZE = 25000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function request(url, { method = 'GET', body } = {}, attempt = 0) {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken()}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (res.ok) return res.status === 204 ? {} : res.json();
  const err = (await res.json().catch(() => ({}))).error ?? {};
  const rateLimited = res.status === 429 || (res.status === 403 && /rate|quota/i.test(err.message || ''));
  if ((rateLimited || res.status >= 500) && attempt < Number(process.env.GSC_MAX_RETRIES ?? 4)) {
    await sleep(2000 * 2 ** attempt);
    return request(url, { method, body }, attempt + 1);
  }
  const hint = res.status === 403 ? ' Check that this Google account has access to the property and that the Search Console API is enabled.' : '';
  const e = new UserError(`Search Console API ${res.status}: ${err.message || res.statusText}.${hint}`);
  e.status = res.status;
  e.rateLimited = rateLimited;
  throw e;
}

export const listSites = async () => (await request(`${WEBMASTERS}/sites`)).siteEntry ?? [];

export const listSitemaps = async (site) =>
  (await request(`${WEBMASTERS}/sites/${encodeURIComponent(site)}/sitemaps`)).sitemap ?? [];

/** All rows for one query, paging until the API runs out or maxRows is reached. */
export async function searchAnalytics(site, query, maxRows = Infinity) {
  const url = `${WEBMASTERS}/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const rows = [];
  while (rows.length < maxRows) {
    const rowLimit = Math.min(PAGE_SIZE, maxRows - rows.length);
    const page = (await request(url, { method: 'POST', body: { ...query, rowLimit, startRow: rows.length } })).rows ?? [];
    for (const r of page) rows.push(r);
    if (page.length < rowLimit) break;
  }
  return rows;
}

export const inspectUrl = async (site, inspectionUrl) =>
  (await request(INSPECT, { method: 'POST', body: { siteUrl: site, inspectionUrl, languageCode: 'en-US' } })).inspectionResult;
