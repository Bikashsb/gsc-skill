# Playbooks

Read the sections that match the findings.

## Traffic drop
1. Date the drop from daily data (`--dim date`, 16 months). Sudden and gradual drops have different causes.
2. Compare with the same period last year to rule out seasonality.
3. Split by search type, device, country, search appearance, then page and query. Find where the loss concentrates.
4. Read the pattern:
   - Impressions and position down: ranking loss. Check update dates on the Google Search Status Dashboard (look them up; do not rely on memory), competitors, content, links.
   - Impressions flat, CTR down: SERP layout, AI answers, titles or lost rich results.
   - Impressions down, position stable: lower demand or fewer ranking queries.
   - Many URLs gone at once: indexing, robots.txt, noindex, redirects, server errors, hacked pages, migration.
5. Also check Manual actions and Security issues in the UI.

## Striking distance
Group queries by the ranking page. Check the page answers that intent; add missing subtopics, improve title and headings, add internal links from relevant strong pages. Skip queries that do not fit the business.

## Low CTR
Search the query and look at the real results. Then fix what applies: title, meta description, structured data eligibility, intent mismatch. If an ad, local pack or AI answer takes the clicks, say a rewrite is unlikely to help.

## Cannibalization
For each pair, decide: merge and 301, differentiate intent, adjust internal links, or leave it. Never recommend merging on this data alone.

## Content decay
Pages losing clicks over several months: check outdated facts, new competitors, and intent change. Refresh, consolidate or retire.

## Page indexing

Inspection shows Google's last crawl. Request each "not indexed" URL live first: if it now redirects, it is usually stale data, not a problem.

| Reason | Check, then fix |
|---|---|
| Server error (5xx) | Logs, hosting, timeouts. Highest priority. |
| Redirect error | Loops and chains; point to the final URL. |
| Blocked by robots.txt / noindex | Intended? If not, remove it. A noindex page must be crawlable to be seen. |
| Soft 404 | Add real content, return 404/410, or redirect to a true equivalent. |
| Not found (404) | Redirect URLs with links or traffic; remove internal links to the rest. |
| 401 / 403 | Make public pages reachable to Googlebot. |
| Duplicate, Google chose a different canonical | Align canonical, internal links, sitemap and redirects, or make content distinct. |
| Alternate page with proper canonical / Page with redirect | Usually fine. Keep them out of sitemaps. |
| Crawled, currently not indexed | Quality, duplication, weak internal links. Improve or prune. |
| Discovered, currently not indexed | Crawl priority: internal links, sitemap, server speed, fewer low-value URLs. |

Report only URLs that should be indexed as problems.

## Sitemaps
Include only canonical, indexable, 200 URLs. Fix errors and stale `lastmod`. Split large sites by section so indexing can be measured.

## robots.txt
Fix findings in severity order. robots.txt controls crawling, not indexing. Show the proposed full file as a diff and let the user apply it. Blocking AI crawlers is a business choice: explain it. Google-Extended does not control AI Overviews or AI Mode in Search.

## Crawl stats
Look for: 5xx or 429 shares, rising response time, many 404 or 301 responses, crawl spent on parameters or other low-value URLs, hosts with availability problems, and little discovery crawl while new pages wait. Crawl budget mainly matters for very large or fast-changing sites.

## Links
Compare linked pages with traffic data. Fix: important pages with few internal links, external links pointing to 404s (redirect them), generic or over-optimized anchors. Do not recommend disavow unless there is a manual action for links or clear evidence of paid link schemes.

## Rich results and product listings
Fix structured data errors from inspection, then warnings that unlock features. Markup must match visible content. For merchant listings also check price, availability, shipping, returns and Merchant Center status.

## Discover
Large, high-quality images (at least 1200px wide, `max-image-preview:large`), accurate headlines, timely and original content. Traffic is volatile; do not promise it.

## Generative AI (AI Overviews, AI Mode)
Impressions only. Find which pages and countries appear and the trend; do not infer clicks. Improve pages that rank well but rarely appear: direct answers, clear structure, original facts, crawlability and snippet eligibility. Label such advice as a hypothesis to measure.
