# Browser mode

Use the browser tool that runs in the user's own signed-in browser (for example Claude in Chrome, or your agent's browser extension).
Google usually refuses sign-in inside a freshly automated browser. If a sign-in page appears, ask the user to sign in themselves.

Set the Search Console language to English (append `&hl=en`); the importer reads English headers.

## Report pages

Replace `P` with the URL-encoded property, e.g. `sc-domain%3Aexample.com`.
Base: `https://search.google.com/search-console`

| Report | Path | Export |
|---|---|---|
| Performance | `/performance/search-analytics?resource_id=P` | Export > Download CSV (ZIP with all tabs) |
| Discover / News | Sidebar | Same |
| Generative AI performance | Sidebar, under Performance | Export, once per tab if needed |
| Page indexing | `/index?resource_id=P` | Export the summary; open each reason and export its URL list |
| Sitemaps | `/sitemaps?resource_id=P` | Read the table |
| Crawl stats | `/settings/crawl-stats?resource_id=P` | Export; open response, file type, purpose and Googlebot rows too |
| Links | `/links?resource_id=P` | "Export external links" and each table's export |
| robots.txt | `/settings/robots-txt?resource_id=P` | Read the table; also run the `robots` command |
| Core Web Vitals, rich results, merchant reports | Sidebar | Export if available |

If a path does not load, navigate from the sidebar. If a report is absent, the property does not have it: say so.

## Dates, filters, comparisons

Use the date filter at the top of the report (preset, Custom, or Compare). Search type, query, page, country,
device and search appearance filters are beside it. Check the chips show what was asked before exporting.

## After each export

Import it immediately, with the dates you selected:

```bash
node <skill folder>/scripts/gsc.mjs import ~/Downloads/<file>.zip --site <property> --start YYYY-MM-DD --end YYYY-MM-DD
```

- Generative AI exports: add `--report generative-ai`.
- Crawl stats exports: add `--report crawl-stats`.
- Filtered or non-web exports: add `--type <type>`, and keep them in a separate `--out` folder if filtered.
- A page indexing URL list imported without a detected issue: add `--issue "<reason>"`.
- Check `detectedAs` in the output. If it says `other`, read the saved file and use it directly.

## Limits

- Read and export only. Do not press Request indexing, Validate fix, Submit, Remove, or change settings.
- Exports stop at 1,000 rows. To get more, filter (by directory, country or date) and export several times, or use API mode.
- If the screen does not match this guide, take a screenshot, adapt, and tell the user if you cannot continue.
