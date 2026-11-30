// OAuth for installed apps (loopback redirect + PKCE) with the user's own Google client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { UserError } from './util.mjs';

export const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

// Secrets live in the home directory, never inside a project that might be committed.
export const configDir = () => process.env.GSC_CONFIG_DIR || path.join(os.homedir(), '.gsc-skill');
const clientFile = () => path.join(configDir(), 'client.json');
const tokenFile = () => path.join(configDir(), 'token.json');

function saveSecret(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

// ---------- user preference: chat language ----------
export const LANGUAGES = { en: 'English', bn: 'Bengali', hi: 'Hindi', ur: 'Urdu' };
const settingsFile = () => path.join(configDir(), 'settings.json');
export const getLanguage = () => readJson(settingsFile())?.language ?? null;

export function setLanguage(value) {
  const input = String(value).trim().toLowerCase();
  const code = Object.keys(LANGUAGES).find((c) => input === c || input === LANGUAGES[c].toLowerCase());
  if (!code) throw new UserError(`Supported languages: ${Object.entries(LANGUAGES).map(([c, n]) => `${c} (${n})`).join(', ')}.`);
  saveSecret(settingsFile(), { ...readJson(settingsFile()), language: code });
  return code;
}

export function readClientFile(file) {
  if (!fs.existsSync(file)) throw new UserError(`Client file not found: ${file}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const c = raw.installed;
  if (!c?.client_id || !c?.client_secret)
    throw new UserError('That is not a "Desktop app" OAuth client file. See references/api-setup.md.');
  return { client_id: c.client_id, client_secret: c.client_secret };
}

// The author's shared Google app, shipped with the skill. Desktop app client secrets are not confidential.
const sharedFile = () => process.env.GSC_SHARED_CLIENT || fileURLToPath(new URL('../../app-client.json', import.meta.url));
export const hasSharedClient = () => fs.existsSync(sharedFile());

/** --client file, else --shared, else the client used last time, else the shared app. */
export function pickClient({ client, shared } = {}) {
  if (client) return readClientFile(client);
  const saved = shared ? null : readJson(clientFile());
  if (saved) return saved;
  if (hasSharedClient()) return readClientFile(sharedFile());
  throw new UserError('No Google app ID available. Create your own (references/api-setup.md), then run: auth login --client /path/to/client_secret.json');
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (body.error === 'invalid_grant')
      throw new UserError('Google login expired or was revoked. Run: auth login. (Apps in "Testing" status expire after 7 days.)');
    throw new UserError(`Google token error: ${body.error || res.status} ${body.error_description || ''}`.trim());
  }
  return body;
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // the URL is printed too
  child.unref();
}

export async function login({ client: clientPath, shared, timeout = 300, browser = true } = {}) {
  const client = pickClient({ client: clientPath, shared });
  const verifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(16).toString('hex');
  let redirectUri;

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.searchParams.get('state') !== state) { res.writeHead(404).end(); return; }
      const got = url.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
      res.end(got ? 'Connected. You can close this tab and return to your agent.' : 'Not connected. Return to your agent.');
      clearTimeout(timer);
      server.close();
      got ? resolve(got) : reject(new UserError(`Google sign-in failed: ${url.searchParams.get('error')}`));
    });
    const timer = setTimeout(() => { server.close(); reject(new UserError('Sign-in timed out.')); }, timeout * 1000);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const url = `${AUTH_URL}?${new URLSearchParams({
        client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
        access_type: 'offline', prompt: 'consent', state,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      })}`;
      console.log(`Open this URL to connect Search Console (read-only):\n${url}\n\nWaiting for approval...`);
      if (browser) openBrowser(url);
    });
  });

  const token = await tokenRequest({
    ...client, code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  if (!token.refresh_token) throw new UserError('Google returned no refresh token. Run auth login again.');
  if (token.scope && !token.scope.split(' ').includes(SCOPE))
    throw new UserError('Search Console access was not ticked on the consent screen. Run auth login again.');
  saveSecret(clientFile(), client);
  saveSecret(tokenFile(), { ...token, expires_at: Date.now() + token.expires_in * 1000 });
}

export async function accessToken() {
  const client = readJson(clientFile());
  const token = readJson(tokenFile());
  if (!client || !token) throw new UserError('Not connected. Run: auth login');
  if (token.expires_at - 60000 > Date.now()) return token.access_token;
  const fresh = await tokenRequest({ ...client, refresh_token: token.refresh_token, grant_type: 'refresh_token' });
  saveSecret(tokenFile(), { ...token, ...fresh, expires_at: Date.now() + fresh.expires_in * 1000 });
  return fresh.access_token;
}

export const isConnected = () => Boolean(readJson(clientFile()) && readJson(tokenFile()));

export async function logout() {
  const token = readJson(tokenFile());
  if (!token) return false;
  await fetch(REVOKE_URL, { method: 'POST', body: new URLSearchParams({ token: token.refresh_token }) }).catch(() => {});
  fs.rmSync(tokenFile());
  return true;
}
