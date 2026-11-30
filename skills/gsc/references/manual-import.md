# Manual mode

Tell the user which reports are needed and ask them to export and drop the files into `gsc-data/imports/`.

Give these instructions (Search Console language: English):

1. Go to https://search.google.com/search-console and select the property.
2. **Performance**: choose the dates (use Compare for a comparison), then **Export > Download CSV**.
3. **Indexing > Pages**: Export. Then click each "Why pages aren't indexed" reason that matters and export it.
4. **Settings > Crawl stats > Open report**: Export.
5. **Links**: use the export buttons.
6. **Generative AI performance** (under Performance, if shown): Export.
7. Do not rename or unzip the files.

Then import. Import different report types separately so options apply to the right files:

```bash
node <skill folder>/scripts/gsc.mjs import <file or folder> --site <property> --start YYYY-MM-DD --end YYYY-MM-DD
```

Add `--report generative-ai` or `--report crawl-stats` for those exports.
Ask the user for the date range they selected; do not guess it.
Check `detectedAs` for every file. Exports are limited to 1,000 rows.
