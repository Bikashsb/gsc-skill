#!/usr/bin/env node
import { parseArgs, UserError } from './lib/util.mjs';
import { login, logout, isConnected, accessToken, configDir, getLanguage, setLanguage, hasSharedClient } from './lib/auth.mjs';
import { listSites } from './lib/api.mjs';
import { pull, compare, pullAll } from './lib/pull.mjs';
import { inspect, sitemaps, robots } from './lib/site.mjs';
import { importFiles } from './lib/import.mjs';
import { analyze } from './lib/analyze.mjs';

const HELP = `Usage: node gsc.mjs <command> [options]

  status                          Connection status and chat language
  language en|bn|hi|ur            Save the chat language (English, Bengali, Hindi, Urdu)
  auth login [--shared | --client file.json] [--no-browser]
  auth logout                     Revoke and delete the saved token
  sites                           List properties (API)
  pull      --site S [--dim query,page] [--range 28d | --start D --end D]
            [--type web|image|video|news|discover|googleNews]
            [--filter "query contains x"]... [--daily] [--max-rows N]
  compare   same as pull, plus [--vs previous|year | --vs-start D --vs-end D]
  pull-all  --site S [--range 3m]  Everything analyze needs
  inspect   --site S (--url U | --urls file | --sitemap U | --top) [--limit 100] [--refresh]
  sitemaps  --site S
  robots    --site S [--origin https://host]
  import    <zip|csv|folder> --site S [--report name] [--issue "reason"] [--start D --end D]
  analyze   --site S [--type web] [--min-impressions 50] [--top 25]

Common: --format csv,json,md (default csv; JSON is always saved)   --out <data folder, default ./gsc-data>`;

const commands = {
  async status() {
    return { language: getLanguage(), apiConnected: isConnected(), sharedApp: hasSharedClient(), configDir: configDir(), node: process.version };
  },
  async language(args) {
    return { language: setLanguage(args._[0] ?? '') };
  },
  async auth(args) {
    const sub = args._[0];
    if (sub === 'login') {
      await login({ client: args.client, shared: args.shared, browser: !args['no-browser'] });
      return { connected: true, sites: (await listSites()).map((s) => s.siteUrl) };
    }
    if (sub === 'logout') return { loggedOut: await logout() };
    if (sub === 'status') { await accessToken(); return { connected: true }; }
    throw new UserError('Use: auth login | auth logout | auth status');
  },
  async sites() { return listSites(); },
  async pull(args) { return pull(args); },
  async compare(args) { return compare(args); },
  async 'pull-all'(args) { return pullAll(args); },
  async inspect(args) { return inspect(args); },
  async sitemaps(args) { return sitemaps(args); },
  async robots(args) { return robots(args); },
  async import(args) { return importFiles(args); },
  async analyze(args) { return analyze(args); },
};

const [name, ...rest] = process.argv.slice(2);
if (!name || name === 'help' || name === '--help') console.log(HELP);
else if (!Object.hasOwn(commands, name)) {
  console.error(`Unknown command "${name}".\n\n${HELP}`);
  process.exitCode = 1;
} else if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error('Node.js 18 or newer is required.');
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(await commands[name](parseArgs(rest)), null, 2));
  } catch (e) {
    console.error(e instanceof UserError ? `Error: ${e.message}` : e.stack);
    process.exitCode = 1;
  }
}
