#!/usr/bin/env node
/**
 * LensIQ API client for scripts and agents (#68).
 *
 * Calls the LensIQ API through Cloudflare Access with a service token, so no
 * browser sign-in is needed. Settings come from the environment, or from a
 * gitignored `.env.automation` file at the repo root:
 *
 *   LENSIQ_URL=https://lensiq.example.com
 *   CF_ACCESS_CLIENT_ID=<service token Client ID>
 *   CF_ACCESS_CLIENT_SECRET=<service token Client Secret>
 *
 * Prints the API's JSON answer. Any non-2xx answer exits with code 1 and
 * prints the API's `error` and `message` to stderr.
 *
 * No dependencies: plain Node 22.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `Usage: node scripts/lensiq-api.mjs <command> [arguments]

Databases
  databases                         List connected databases
  database <id>                     One database with its columns (schema)
  add-database <notion-link>        Connect a Notion database
  rows <databaseId>                 A database's cached rows
  refresh <databaseId>              Reload a database from Notion

Views
  views [databaseId]                List views (of one database, or all)
  view <id>                         One view
  create-view <json>                Create a view: { databaseId, name, type, config? }
  update-view <id> <json>           Change a view: { name?, config?, position? }
  delete-view <id>                  Delete a view (and its dashboard tiles)

Dashboards
  dashboards                        List dashboards
  dashboard <id>                    One dashboard
  create-dashboard <json>           Create a dashboard: { name, tiles? }
  update-dashboard <id> <json>      Change a dashboard: { name?, tiles?, position? }
  delete-dashboard <id>             Delete a dashboard

Sidebar folders
  folders                           List folders
  create-folder <name>              Create a folder
  update-folder <id> <json>         Change a folder: { name?, position? }
  delete-folder <id>                Delete a folder (its databases move to the top level)
  move-database <id> <folderId|none>  Put a database in a folder, or none for the top level

Backup
  export                            Every view, dashboard and folder as JSON
  import <json>                     Add views, dashboards and folders from an export

Anything else
  request <METHOD> <path> [json]    Any API call, e.g. request GET /api/views

<json> is a file path, inline JSON (starting with { or [), or - for stdin.

Settings (environment or .env.automation at the repo root):
  LENSIQ_URL, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET`;

export class CliError extends Error {}

const enc = encodeURIComponent;

/** Reads KEY=value lines; ignores blanks and # comments; strips matching quotes. */
export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/** Settings from the environment, with `.env.automation` filling any gaps. */
export function loadSettings(env, envFileText) {
  const merged = { ...(envFileText ? parseEnvFile(envFileText) : {}), ...env };
  const url = (merged.LENSIQ_URL ?? '').trim().replace(/\/+$/, '');
  if (!url) throw new CliError('LENSIQ_URL is not set. Put it in the environment or in .env.automation.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new CliError('LENSIQ_URL must start with https:// (or http:// for a local server).');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  // The token's secret must never travel in clear text: plain http is for a local server only.
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new CliError('LENSIQ_URL must start with https:// (or http:// for a local server).');
  }
  const clientId = (merged.CF_ACCESS_CLIENT_ID ?? '').trim();
  const clientSecret = (merged.CF_ACCESS_CLIENT_SECRET ?? '').trim();
  if (!!clientId !== !!clientSecret) throw new CliError('Set both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET, or neither (local server only).');
  return { url, clientId, clientSecret };
}

/** Turns a JSON argument (file path, inline JSON, or - for stdin) into a value. */
export function readJsonArg(arg, { readFile, readStdin }) {
  if (arg === undefined) throw new CliError('Missing JSON argument.');
  const trimmed = arg.trim();
  let text;
  let source;
  if (trimmed === '-') {
    text = readStdin();
    source = 'stdin';
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    text = trimmed;
    source = 'the inline JSON';
  } else {
    try {
      text = readFile(arg);
    } catch {
      throw new CliError(`Can't read ${arg}.`);
    }
    source = arg;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(`${source} isn't valid JSON: ${err.message}`);
  }
}

/**
 * The API calls for a command: usually one, two for create-dashboard with
 * tiles (create it, then set its tiles, since POST takes a name only).
 * `then` builds the next call from the previous answer.
 */
export function plan(args, io) {
  const [command, ...rest] = args;
  const need = (n, what) => {
    if (rest.length < n || rest.slice(0, n).some((a) => !a)) throw new CliError(`${command} needs ${what}.`);
  };
  const json = (i) => readJsonArg(rest[i], io);
  switch (command) {
    case 'databases':
      return [{ method: 'GET', path: '/api/databases' }];
    case 'database':
      need(1, 'a database ID');
      return [{ method: 'GET', path: `/api/databases/${enc(rest[0])}` }];
    case 'add-database':
      need(1, 'a Notion link or ID');
      return [{ method: 'POST', path: '/api/databases', body: { idOrUrl: rest[0] } }];
    case 'rows':
      need(1, 'a database ID');
      return [{ method: 'GET', path: `/api/databases/${enc(rest[0])}/rows` }];
    case 'refresh':
      need(1, 'a database ID');
      return [{ method: 'POST', path: `/api/databases/${enc(rest[0])}/refresh` }];
    case 'views':
      return [{ method: 'GET', path: rest[0] ? `/api/views?databaseId=${enc(rest[0])}` : '/api/views' }];
    case 'view':
      need(1, 'a view ID');
      return [{ method: 'GET', path: `/api/views/${enc(rest[0])}` }];
    case 'create-view':
      need(1, 'a JSON view');
      return [{ method: 'POST', path: '/api/views', body: json(0) }];
    case 'update-view':
      need(2, 'a view ID and JSON changes');
      return [{ method: 'PATCH', path: `/api/views/${enc(rest[0])}`, body: json(1) }];
    case 'delete-view':
      need(1, 'a view ID');
      return [{ method: 'DELETE', path: `/api/views/${enc(rest[0])}` }];
    case 'dashboards':
      return [{ method: 'GET', path: '/api/dashboards' }];
    case 'dashboard':
      need(1, 'a dashboard ID');
      return [{ method: 'GET', path: `/api/dashboards/${enc(rest[0])}` }];
    case 'create-dashboard': {
      need(1, 'a JSON dashboard');
      const body = json(0);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CliError('create-dashboard needs a JSON object.');
      const { tiles, ...create } = body;
      const calls = [{ method: 'POST', path: '/api/dashboards', body: create }];
      if (tiles !== undefined) calls.push({ then: (created) => ({ method: 'PATCH', path: `/api/dashboards/${enc(created.id)}`, body: { tiles } }) });
      return calls;
    }
    case 'update-dashboard':
      need(2, 'a dashboard ID and JSON changes');
      return [{ method: 'PATCH', path: `/api/dashboards/${enc(rest[0])}`, body: json(1) }];
    case 'delete-dashboard':
      need(1, 'a dashboard ID');
      return [{ method: 'DELETE', path: `/api/dashboards/${enc(rest[0])}` }];
    case 'folders':
      return [{ method: 'GET', path: '/api/folders' }];
    case 'create-folder':
      need(1, 'a folder name');
      return [{ method: 'POST', path: '/api/folders', body: { name: rest[0] } }];
    case 'update-folder':
      need(2, 'a folder ID and JSON changes');
      return [{ method: 'PATCH', path: `/api/folders/${enc(rest[0])}`, body: json(1) }];
    case 'delete-folder':
      need(1, 'a folder ID');
      return [{ method: 'DELETE', path: `/api/folders/${enc(rest[0])}` }];
    case 'move-database':
      need(2, 'a database ID and a folder ID (or none)');
      return [{ method: 'PATCH', path: `/api/databases/${enc(rest[0])}`, body: { folderId: rest[1] === 'none' ? null : rest[1] } }];
    case 'export':
      return [{ method: 'GET', path: '/api/export' }];
    case 'import':
      need(1, 'an export file');
      return [{ method: 'POST', path: '/api/import', body: json(0) }];
    case 'request': {
      need(2, 'a method and a path');
      const method = rest[0].toUpperCase();
      if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) throw new CliError(`Unknown method ${rest[0]}.`);
      if (!rest[1].startsWith('/api/')) throw new CliError('The path must start with /api/.');
      return [{ method, path: rest[1], ...(rest[2] !== undefined ? { body: json(2) } : {}) }];
    }
    default:
      throw new CliError(command ? `Unknown command "${command}".\n\n${USAGE}` : USAGE);
  }
}

/** Sends one call. Throws a CliError with the API's message for any non-2xx answer. */
async function send(call, settings, fetchImpl) {
  const headers = { Accept: 'application/json' };
  if (call.body !== undefined) headers['Content-Type'] = 'application/json';
  if (settings.clientId) {
    headers['CF-Access-Client-Id'] = settings.clientId;
    headers['CF-Access-Client-Secret'] = settings.clientSecret;
  }
  let res;
  try {
    res = await fetchImpl(settings.url + call.path, {
      method: call.method,
      headers,
      body: call.body !== undefined ? JSON.stringify(call.body) : undefined,
      redirect: 'manual',
    });
  } catch (err) {
    throw new CliError(`Couldn't reach ${settings.url}: ${err.cause?.message ?? err.message}`);
  }
  // Cloudflare Access answers a missing or refused service token with a redirect to its sign-in page.
  if (res.status >= 300 && res.status < 400) {
    throw new CliError(`${res.status}: Cloudflare Access sent a sign-in redirect. The service token is missing, wrong or revoked, or the LensIQ application has no Service Auth policy for it.`);
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = data?.error ?? 'http_error';
    const message = data?.message ?? (res.status === 403 ? 'Cloudflare Access refused the request.' : text.slice(0, 200) || res.statusText);
    throw new CliError(`${res.status} ${error}: ${message}`);
  }
  return data;
}

/** Runs a command. Returns the exit code; output goes through `out` and `err`. */
export async function run(args, { env = process.env, envFileText, fetchImpl = fetch, readFile, readStdin, out, err }) {
  try {
    if (args.length === 0 || args[0] === 'help' || args[0] === '--help' || args[0] === '-h') {
      out(USAGE);
      return 0;
    }
    const calls = plan(args, { readFile, readStdin });
    const settings = loadSettings(env, envFileText);
    let result;
    for (const call of calls) result = await send(call.then ? call.then(result) : call, settings, fetchImpl);
    if (result !== null && result !== undefined) out(JSON.stringify(result, null, 2));
    return 0;
  } catch (e) {
    if (e instanceof CliError) {
      err(e.message);
      return 1;
    }
    throw e;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env.automation');
  const code = await run(process.argv.slice(2), {
    envFileText: fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : undefined,
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    readStdin: () => fs.readFileSync(0, 'utf8'),
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
  process.exit(code);
}
