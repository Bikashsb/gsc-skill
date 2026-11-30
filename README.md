# GSC Skill

Use Google Search Console from Claude Code, Codex, Cursor and other AI agents. Pull your data, keep it on your computer, compare periods, find problems and get a prioritized SEO plan.

Free and open source. No server, no account with us, read-only.

## Install

**Most agents** (needs Node.js 22.20+; uses the third-party [`skills`](https://github.com/vercel-labs/skills) installer):

```bash
npx skills add Bikashsb/gsc-skill -g
```

**Claude Code plugin:**

```bash
claude plugin marketplace add Bikashsb/gsc-skill
claude plugin install gsc@gsc-tool
```

**By hand:** copy the `skills/gsc` folder to `~/.claude/skills/` (Claude Code) or `~/.agents/skills/` (Codex).

The skill itself needs Node.js 18 or newer.

## Use

On first use the skill asks which language to chat in, **English, বাংলা, हिन्दी or اردو**, and remembers it. Ask to switch language any time.

Ask your agent:

- "Connect my Google Search Console"
- "Why did my traffic drop? Compare the last 28 days with the previous 28"
- "Pull 16 months of queries and pages as CSV"
- "Check which pages are not indexed and plan the fixes"
- "Audit my robots.txt, sitemaps, links and crawl stats"

## Three ways to connect

| Mode | Setup | Best for |
|---|---|---|
| Browser | None, if your agent can control your browser | Quick start and UI-only reports |
| API | Your own free Google app ID, about 10 minutes once ([guide](skills/gsc/references/api-setup.md)), then sign in and press Allow | Large data pulls and URL inspection |
| Manual | None | Any agent: export files, the skill reads them |

## What you get

| Data | API | Browser / manual |
|---|---|---|
| Performance and comparisons (web, image, video, news, Discover, Google News) | Yes | Yes, 1,000 rows per export |
| Product and merchant listing appearance | Yes | Yes |
| URL inspection, sitemaps | Yes | Browser only, by hand |
| Page indexing, crawl stats, links, generative AI report | No | Yes |
| robots.txt check (reads your live file) | Yes | Yes |

Google keeps 16 months of history and limits how many rows can be retrieved. Importing UI exports expects Search Console in English.

## Privacy

- API credentials are stored in `~/.gsc-skill/` on your computer.
- Data is saved in `gsc-data/` in your project folder. Do not commit it.
- The scripts talk only to Google and to your own website. Your AI agent does see the data it analyzes, under that provider's terms.

## Command line

```bash
node skills/gsc/scripts/gsc.mjs help
npm test
```

Not affiliated with or endorsed by Google. MIT license.
