/**
 * scripts/lensiq-api.mjs (#68): argument parsing, settings, and error output,
 * against a real local Fastify server (no Cloudflare in between).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { Dashboard, View } from '@lensiq/shared';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';
import { FixtureNotionSource, JOB_SEARCH_DB_ID } from './fixtures/fixtureSource.js';

interface RunIo {
  env?: Record<string, string>;
  envFileText?: string;
  fetchImpl?: typeof fetch;
  readFile?: (p: string) => string;
  readStdin?: () => string;
  out: (s: string) => void;
  err: (s: string) => void;
}
interface CliModule {
  run: (args: string[], io: RunIo) => Promise<number>;
  parseEnvFile: (text: string) => Record<string, string>;
  loadSettings: (env: Record<string, string>, envFileText?: string) => { url: string; clientId: string; clientSecret: string };
}

// A path variable keeps TypeScript from type-checking the plain-JS script.
const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'lensiq-api.mjs');
const cli = (await import(pathToFileURL(scriptPath).href)) as CliModule;

let app: FastifyInstance;
let url: string;
let dbId: string;

beforeAll(async () => {
  app = buildServer({ store: new Store(':memory:'), notion: new FixtureNotionSource(), access: null });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
afterAll(async () => app.close());

/** Runs the CLI and collects what it printed. */
async function cliRun(args: string[], extra: Partial<RunIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await cli.run(args, {
    env: { LENSIQ_URL: url },
    readFile: () => {
      throw new Error('no files');
    },
    readStdin: () => '',
    ...extra,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join('\n'), err: err.join('\n'), json: () => JSON.parse(out.join('\n')) as unknown };
}

describe('lensiq-api script against a local server', () => {
  it('adds a database and lists it', async () => {
    const add = await cliRun(['add-database', `https://www.notion.so/${JOB_SEARCH_DB_ID}`]);
    expect(add.code).toBe(0);
    dbId = (add.json() as { id: string }).id;
    const list = await cliRun(['databases']);
    expect((list.json() as { id: string }[]).map((d) => d.id)).toContain(dbId);
  });

  it('creates a view from inline JSON and a dashboard with tiles from a file', async () => {
    const view = await cliRun(['create-view', JSON.stringify({ databaseId: dbId, name: 'Scripted', type: 'board' })]);
    expect(view.code).toBe(0);
    const created = view.json() as View;
    expect(created).toMatchObject({ name: 'Scripted', type: 'board' });

    const files: Record<string, string> = { 'dash.json': JSON.stringify({ name: 'Scripted dashboard', tiles: [{ viewId: created.id, size: 'full' }] }) };
    const dash = await cliRun(['create-dashboard', 'dash.json'], { readFile: (p) => files[p] ?? '' });
    expect(dash.code).toBe(0);
    expect(dash.json()).toMatchObject({ name: 'Scripted dashboard', tiles: [{ viewId: created.id, size: 'full' }] });

    const renamed = await cliRun(['update-view', created.id, '-'], { readStdin: () => '{"name":"Renamed"}' });
    expect(renamed.json()).toMatchObject({ name: 'Renamed' });
    const dashboards = await cliRun(['dashboards']);
    expect((dashboards.json() as Dashboard[]).map((d) => d.name)).toContain('Scripted dashboard');
  });

  it('passes any call through with request, and prints nothing for 204', async () => {
    const get = await cliRun(['request', 'get', `/api/views?databaseId=${dbId}`]);
    expect(get.code).toBe(0);
    const v = (get.json() as View[]).find((x) => x.name === 'Renamed')!;
    const del = await cliRun(['delete-view', v.id]);
    expect(del).toMatchObject({ code: 0, out: '' });
  });

  it('creates a folder, moves a database into it and out again, and deletes the folder (#79)', async () => {
    const folder = (await cliRun(['create-folder', 'Work'])).json() as { id: string; name: string };
    expect(folder.name).toBe('Work');
    const renamed = await cliRun(['update-folder', folder.id, '{"name":"Jobs"}']);
    expect(renamed.json()).toMatchObject({ name: 'Jobs' });
    expect((await cliRun(['move-database', dbId, folder.id])).json()).toMatchObject({ id: dbId, folderId: folder.id });
    expect((await cliRun(['move-database', dbId, 'none'])).json()).toMatchObject({ folderId: null });
    expect((await cliRun(['folders'])).json()).toMatchObject([{ id: folder.id }]);
    expect(await cliRun(['delete-folder', folder.id])).toMatchObject({ code: 0, out: '' });
    expect((await cliRun(['move-database', dbId])).code).toBe(1); // needs a folder or none
  });

  it('exits 1 with the API error and message on a non-2xx answer', async () => {
    const res = await cliRun(['view', 'nope']);
    expect(res.code).toBe(1);
    expect(res.err).toBe('404 view_not_found: That view no longer exists.');
    const bad = await cliRun(['create-view', '{"databaseId":"x"}']);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/^400 bad_request/);
  });
});

describe('lensiq-api script: arguments and settings', () => {
  it('sends the service token headers and reports a Cloudflare sign-in redirect', async () => {
    let seen: Headers | undefined;
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      seen = new Headers(init.headers);
      return new Response(null, { status: 302, headers: { Location: 'https://team.cloudflareaccess.com/login' } });
    }) as unknown as typeof fetch;
    const res = await cliRun(['databases'], { env: { LENSIQ_URL: 'https://lensiq.example.com/', CF_ACCESS_CLIENT_ID: 'id.access', CF_ACCESS_CLIENT_SECRET: 's3cret' }, fetchImpl: fakeFetch });
    expect(seen?.get('cf-access-client-id')).toBe('id.access');
    expect(seen?.get('cf-access-client-secret')).toBe('s3cret');
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/^302: Cloudflare Access sent a sign-in redirect/);
  });

  it('reports a 401 from LensIQ and a 403 from Cloudflare', async () => {
    const reply = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;
    const unauthorized = await cliRun(['databases'], { fetchImpl: reply(401, '{"error":"unauthorized","message":"Invalid Cloudflare Access token."}') });
    expect(unauthorized.err).toBe('401 unauthorized: Invalid Cloudflare Access token.');
    const forbidden = await cliRun(['databases'], { fetchImpl: reply(403, '<html>Forbidden</html>') });
    expect(forbidden.err).toBe('403 http_error: Cloudflare Access refused the request.');
  });

  it('rejects unknown commands, missing arguments and bad JSON before sending anything', async () => {
    const neverFetch = (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch;
    for (const [args, message] of [
      [['frobnicate'], /^Unknown command "frobnicate"/],
      [['view'], /^view needs a view ID\.$/],
      [['update-view', 'abc'], /^update-view needs a view ID and JSON changes\.$/],
      [['create-view', '{nope'], /^the inline JSON isn't valid JSON/],
      [['create-view', 'missing.json'], /^Can't read missing\.json\.$/],
      [['request', 'TRACE', '/api/views'], /^Unknown method TRACE\.$/],
      [['request', 'GET', '/etc/passwd'], /^The path must start with \/api\/\.$/],
    ] as const) {
      const res = await cliRun([...args], { fetchImpl: neverFetch });
      expect(res.code).toBe(1);
      expect(res.err).toMatch(message);
    }
  });

  it('prints usage for help', async () => {
    const res = await cliRun(['--help']);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/^Usage: node scripts\/lensiq-api\.mjs/);
  });

  it('reads settings from .env.automation, with the environment winning', () => {
    const file = '# LensIQ\nLENSIQ_URL="https://from-file.example.com/"\nCF_ACCESS_CLIENT_ID=file-id\nCF_ACCESS_CLIENT_SECRET=\'file-secret\'\n\nBROKEN\n';
    expect(cli.parseEnvFile(file)).toEqual({ LENSIQ_URL: 'https://from-file.example.com/', CF_ACCESS_CLIENT_ID: 'file-id', CF_ACCESS_CLIENT_SECRET: 'file-secret' });
    expect(cli.loadSettings({ CF_ACCESS_CLIENT_ID: 'env-id' }, file)).toEqual({ url: 'https://from-file.example.com', clientId: 'env-id', clientSecret: 'file-secret' });
  });

  it('requires a URL and both halves of the token', () => {
    expect(() => cli.loadSettings({})).toThrow(/LENSIQ_URL is not set/);
    expect(() => cli.loadSettings({ LENSIQ_URL: 'lensiq.example.com' })).toThrow(/must start with https:\/\//);
    // Plain http would send the token's secret in clear text: only a local server may use it.
    expect(() => cli.loadSettings({ LENSIQ_URL: 'http://lensiq.example.com' })).toThrow(/must start with https:\/\//);
    expect(cli.loadSettings({ LENSIQ_URL: 'http://127.0.0.1:3000' }).url).toBe('http://127.0.0.1:3000');
    expect(cli.loadSettings({ LENSIQ_URL: 'http://localhost:3000/' }).url).toBe('http://localhost:3000');
    expect(() => cli.loadSettings({ LENSIQ_URL: 'https://x.example.com', CF_ACCESS_CLIENT_ID: 'only-id' })).toThrow(/Set both/);
  });
});
