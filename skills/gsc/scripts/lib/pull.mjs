import { searchAnalytics } from './api.mjs';
import { UserError, addDays, comparisonRange, resolveRange, requireSite, saveDataset, siteDir } from './util.mjs';
import { parseFilter, flatten, aggregate, diffRows } from './core.mjs';

export { parseFilter, aggregate, diffRows } from './core.mjs';

const toDims = (dim) => String(dim).split(',').map((d) => d.trim()).filter(Boolean);

function buildQuery(args, { start, end }, dims) {
  const type = args.type || 'web';
  const filters = [].concat(args.filter ?? []).map(parseFilter);
  const query = { startDate: start, endDate: end, dimensions: dims, type };
  if (filters.length) query.dimensionFilterGroups = [{ groupType: 'and', filters }];
  if (args['data-state']) query.dataState = args['data-state'];
  if (dims.includes('hour')) query.dataState = 'hourly_all';
  return query;
}

/** Fetch one dimension set. --daily queries each day separately to get past the per-request-range row cap. */
export async function fetchRows(args, range, dims) {
  const site = requireSite(args);
  const max = args['max-rows'] ? Number(args['max-rows']) : Infinity;
  if (!(max > 0)) throw new UserError('--max-rows must be a positive number.');
  if (!args.daily) return (await searchAnalytics(site, buildQuery(args, range, dims), max)).map((r) => flatten(dims, r));

  const rows = [];
  for (let day = range.start; day <= range.end; day = addDays(day, 1)) {
    const got = await searchAnalytics(site, buildQuery(args, { start: day, end: day }, dims), max);
    for (const r of got) rows.push(flatten(dims, r));
    process.stderr.write(`\r${day}: ${rows.length} rows`);
  }
  process.stderr.write('\n');
  return aggregate(rows, dims);
}

export async function pull(args, dims = toDims(args.dim || 'query'), range = resolveRange(args)) {
  const rows = await fetchRows(args, range, dims);
  const type = args.type || 'web';
  const filters = [].concat(args.filter ?? []);
  const tag = filters.length ? `__filtered-${filters.join('+')}` : '';
  const meta = { kind: 'performance', source: 'api', site: args.site, dims, type, filters, daily: Boolean(args.daily), ...range };
  const files = saveDataset(siteDir(args), 'performance',
    `${range.start}_${range.end}__${dims.join('+') || 'total'}__${type}${tag}`, meta, rows, args.format);
  return { rows: rows.length, ...range, dims, files };
}

export async function compare(args, dims = toDims(args.dim || 'query'), range = resolveRange(args)) {
  if (dims.includes('date') || dims.includes('hour')) throw new UserError('Compare cannot use the date or hour dimension.');
  const previous = args['vs-start'] || args['vs-end']
    ? resolveRange({ start: args['vs-start'], end: args['vs-end'] })
    : comparisonRange(range, args.vs);
  const rows = diffRows(await fetchRows(args, range, dims), await fetchRows(args, previous, dims), dims);
  const type = args.type || 'web';
  const filters = [].concat(args.filter ?? []);
  const tag = filters.length ? `__filtered-${filters.join('+')}` : '';
  const meta = { kind: 'compare', source: 'api', site: args.site, dims, type, filters, ...range, previous };
  const files = saveDataset(siteDir(args), 'compare',
    `${range.start}_${range.end}__vs__${previous.start}_${previous.end}__${dims.join('+')}__${type}${tag}`, meta, rows, args.format);
  return { rows: rows.length, current: range, previous, files };
}

/** Everything analyze needs, in one command. */
export async function pullAll(args) {
  const range = resolveRange({ ...args, range: args.range || '3m' });
  const results = [];
  const step = async (label, fn) => {
    try { results.push({ step: label, ...(await fn()) }); }
    catch (e) {
      if (e.status === 401 || e.status === 403) throw e;
      results.push({ step: label, error: e.message });
    }
  };
  for (const dims of [['date'], ['query'], ['page'], ['query', 'page'], ['device'], ['country'], ['searchAppearance']])
    await step(`pull ${dims.join('+')}`, () => pull(args, dims, range));
  for (const dims of [['query'], ['page']])
    await step(`compare ${dims[0]}`, () => compare(args, dims, range));
  return results.map(({ files, ...r }) => r);
}
