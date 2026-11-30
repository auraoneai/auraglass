/* The registry data published as `aura-glass-registry@5.0.2` must work with
   this CLI as it is, with no registry flag or env:
   - `meta.auraglass.certified` is the certifying commit sha (a string) or
     null there, a boolean in older fixtures;
   - the base item's `css` is a CSS string;
   - the index lists item names and sits one level above `r/`;
   - the built-in docs host refuses registry requests, so the client reads the
     public npm copy, and says so.
   Fixtures under test/fixtures/registry-5.0.2 are copies of the published files. */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registryItemSchema, validateVendoredRegistryItem } from '../../src/registry/schema.js';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'registry-5.0.2');
const published = (name: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE, 'r', `${name}.json`), 'utf8')) as Record<string, any>;
const publishedIndex = (): { items: string[] } =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE, 'index.json'), 'utf8')) as { items: string[] };

const DOCS_R = 'https://chahal-foundation-group.gitlab.io/github-auraoneai/auraglass/r';
const CDN = 'https://cdn.jsdelivr.net/npm/aura-glass-registry';

type Route = { status?: number; body?: unknown };
let routes: Record<string, Route>;
let calls: string[];
let stderr: string[];
let stdout: string[];
let saved: Record<string, string | undefined>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refused = (status: number) => new Response('<html>sign in</html>', { status, headers: { 'content-type': 'text/html' } });

/** The npm CDN serving the fixture as aura-glass-registry@<version>. */
const cdnRoutes = (version: string, spec = version): Record<string, Route> => ({
  [`${CDN}@${spec}/package.json`]: { body: { name: 'aura-glass-registry', version } },
  [`${CDN}@${version}/r/index.json`]: { status: 404 },
  [`${CDN}@${version}/index.json`]: { body: publishedIndex() },
  ...Object.fromEntries(publishedIndex().items.map((n) => [`${CDN}@${version}/r/${n}.json`, { body: published(n) }])),
});

const tmpDirs: string[] = [];
const tmp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

/** A project directory, optionally with aura-glass installed at `aura`. */
function project(aura?: string): string {
  const dir = tmp('agreg-');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'app', dependencies: { react: '19.0.0' } }));
  if (aura) {
    fs.mkdirSync(path.join(dir, 'node_modules', 'aura-glass'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'aura-glass', 'package.json'), JSON.stringify({ name: 'aura-glass', version: aura }));
  }
  return dir;
}

/** Fresh module instances: the docs base is read from the environment at import. */
async function load() {
  jest.resetModules();
  const client = await import('../../src/registry/client.js');
  const listInfo = await import('../../src/commands/list-info.js');
  const add = await import('../../src/commands/add.js');
  return { ...client, ...listInfo, ...add };
}
const notices = () => stderr.join('').split('\n').filter(Boolean);
const printed = () => JSON.parse(stdout.join('')) as Record<string, any>;

beforeEach(() => {
  saved = { AURAGLASS_REGISTRY: process.env.AURAGLASS_REGISTRY, AURAGLASS_DOCS_BASE_URL: process.env.AURAGLASS_DOCS_BASE_URL };
  delete process.env.AURAGLASS_REGISTRY;
  delete process.env.AURAGLASS_DOCS_BASE_URL;
  routes = {};
  calls = [];
  stderr = [];
  stdout = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected request: ${url}`);
    const status = route.status ?? 200;
    return status >= 400 ? refused(status) : json(route.body, status);
  }) as never);
  jest.spyOn(process.stderr, 'write').mockImplementation(((s: unknown) => { stderr.push(String(s)); return true; }) as never);
  jest.spyOn(process.stdout, 'write').mockImplementation(((s: unknown) => { stdout.push(String(s)); return true; }) as never);
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('registry item schema accepts the published data', () => {
  const item = (auraglass: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    name: 'kanban', type: 'registry:item',
    files: [{ path: 'index.tsx', type: 'registry:item', content: 'export const K = 1;\n' }],
    meta: { auraglass }, ...extra,
  });

  it.each([
    ['a boolean', true],
    ['the certifying commit sha', '63486a11beac864f9e9473b54bd98e15cdc8f4c5'],
    ['null', null],
  ])('meta.auraglass.certified as %s', (_label, certified) => {
    const raw = item({ certified, client: true });
    expect(validateVendoredRegistryItem(raw)).toEqual([]);
    const parsed = registryItemSchema.safeParse(raw);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.meta?.auraglass?.certified).toBe(certified);
  });

  it('certified stays strict otherwise: a number or an object is rejected', () => {
    expect(registryItemSchema.safeParse(item({ certified: 1 })).success).toBe(false);
    expect(registryItemSchema.safeParse(item({ certified: { sha: 'abc1234' } })).success).toBe(false);
  });

  it('the string form of css on an item is accepted; the object form still validates', () => {
    const css = '@import "aura-glass/styles.css" layer(ag);';
    expect(validateVendoredRegistryItem(item({}, { css }))).toEqual([]);
    expect(registryItemSchema.safeParse(item({}, { css })).success).toBe(true);
    expect(validateVendoredRegistryItem(item({}, { css: { '@layer ag': { '.x': { color: 'red' } } } }))).toEqual([]);
  });

  it('css stays strict otherwise: a number or an array is rejected, and a string css hides no other error', () => {
    expect(validateVendoredRegistryItem(item({}, { css: 3 })).join('\n')).toContain('$.css');
    expect(validateVendoredRegistryItem(item({}, { css: ['a'] })).join('\n')).toContain('$.css');
    const errors = validateVendoredRegistryItem({ ...item({}, { css: 'a{}' }), type: 'components' });
    expect(errors.length).toBeGreaterThan(0);
  });

  it.each(['auraglass', 'kanban', 'app-frame'])('published r/%s.json passes both validators unmodified', (name) => {
    const raw = published(name);
    expect(validateVendoredRegistryItem(raw)).toEqual([]);
    expect(registryItemSchema.safeParse(raw).success).toBe(true);
  });

  it('the fixtures carry the shapes that used to fail', () => {
    expect(typeof published('auraglass').css).toBe('string');
    expect(published('kanban').meta.auraglass.certified).toMatch(/^[0-9a-f]{40}$/);
    expect(publishedIndex().items.every((i) => typeof i === 'string')).toBe(true);
  });
});

describe('list reads both index shapes', () => {
  const REG = 'https://registry.example.test/v5/r';

  it('item objects beside the items: no item is fetched', async () => {
    routes[`${REG}/index.json`] = { body: { items: [
      { name: 'kanban', type: 'registry:item', title: 'Kanban board', description: 'A board' },
      { name: 'auth', type: 'registry:block', title: 'Auth' },
    ] } };
    const { listItems } = await load();
    expect(await listItems(REG)).toEqual([
      { name: 'kanban', type: 'registry:item', title: 'Kanban board', description: 'A board' },
      { name: 'auth', type: 'registry:block', title: 'Auth' },
    ]);
    expect(calls).toEqual([`${REG}/index.json`]);
  });

  it('the published names-only index one level up: each name resolves to its item file', async () => {
    routes[`${REG}/index.json`] = { status: 404 };
    routes['https://registry.example.test/v5/index.json'] = { body: publishedIndex() };
    for (const n of publishedIndex().items) routes[`${REG}/${n}.json`] = { body: published(n) };
    const { listItems } = await load();
    const items = await listItems(`${REG}/`);
    expect(items.map((i) => `${i.name} ${i.type}`)).toEqual([
      'app-frame registry:block', 'auraglass registry:base', 'kanban registry:item',
    ]);
    expect(items.find((i) => i.name === 'kanban')).toEqual({
      name: 'kanban', type: 'registry:item', title: published('kanban').title, description: published('kanban').description,
    });
    expect(calls.slice(0, 2)).toEqual([`${REG}/index.json`, 'https://registry.example.test/v5/index.json']);
    expect(notices()).toEqual([]);
  });

  it('a names-only index beside the items resolves the same way', async () => {
    routes[`${REG}/index.json`] = { body: { items: ['kanban'] } };
    routes[`${REG}/kanban.json`] = { body: published('kanban') };
    const { listItems } = await load();
    expect((await listItems(REG)).map((i) => i.name)).toEqual(['kanban']);
  });

  it('no index at either level is a registry error that names both URLs', async () => {
    routes[`${REG}/index.json`] = { status: 404 };
    routes['https://registry.example.test/v5/index.json'] = { status: 404 };
    const { listItems } = await load();
    await expect(listItems(REG)).rejects.toMatchObject({
      code: 4,
      message: `registry index 404: ${REG}/index.json (also tried https://registry.example.test/v5/index.json: 404)`,
    });
  });

  it('a listed name whose item file is missing fails instead of being skipped', async () => {
    routes[`${REG}/index.json`] = { body: { items: ['kanban', 'gone'] } };
    routes[`${REG}/kanban.json`] = { body: published('kanban') };
    routes[`${REG}/gone.json`] = { status: 404 };
    const { listItems } = await load();
    await expect(listItems(REG)).rejects.toMatchObject({ code: 4, message: expect.stringContaining(`registry fetch 404: ${REG}/gone.json`) });
  });

  it('an index entry that is not a plain item name is refused, never turned into a request', async () => {
    routes[`${REG}/index.json`] = { body: { items: ['../../secret'] } };
    const { listItems } = await load();
    await expect(listItems(REG)).rejects.toMatchObject({ code: 4, message: expect.stringContaining('invalid item name') });
    expect(calls).toEqual([`${REG}/index.json`]);
  });

  it('a local registry directory ignores the index.json beside its items', async () => {
    const dir = tmp('agreg-local-');
    fs.writeFileSync(path.join(dir, 'kanban.json'), JSON.stringify(published('kanban')));
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ name: 'auraglass', type: 'registry:item', items: [{ name: 'kanban', type: 'registry:item' }] }));
    const { listItems } = await load();
    expect((await listItems(dir)).map((i) => i.name)).toEqual(['kanban']);
    expect(calls).toEqual([]);
  });
});

describe('default docs host refused: fall back to the public npm copy', () => {
  it('403 from the default host, then success from the copy that matches the installed aura-glass', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    Object.assign(routes, cdnRoutes('5.0.2'));
    const { fetchItem } = await load();
    const item = await fetchItem('kanban', undefined, { cwd: project('5.0.2') });
    expect(item.name).toBe('kanban');
    expect(item.meta?.auraglass?.certified).toBe(published('kanban').meta.auraglass.certified);
    expect(calls).toEqual([`${DOCS_R}/kanban.json`, `${CDN}@5.0.2/package.json`, `${CDN}@5.0.2/r/kanban.json`]);
    expect(notices()).toEqual([
      `registry: ${DOCS_R}/kanban.json answered 403; using the public npm copy ${CDN}@5.0.2/r (matches the installed aura-glass)`,
    ]);
  });

  it.each([401, 404])('%s from the default host falls back too', async (status) => {
    routes[`${DOCS_R}/kanban.json`] = { status };
    Object.assign(routes, cdnRoutes('5.0.2'));
    const { fetchItem } = await load();
    expect((await fetchItem('kanban', undefined, { cwd: project('5.0.2') })).name).toBe('kanban');
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain(`answered ${status}`);
  });

  it('no installed aura-glass: npm latest, resolved to its version', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    Object.assign(routes, cdnRoutes('5.0.2', 'latest'));
    const { fetchItem } = await load();
    await fetchItem('kanban', undefined, { cwd: project() });
    expect(calls).toEqual([`${DOCS_R}/kanban.json`, `${CDN}@latest/package.json`, `${CDN}@5.0.2/r/kanban.json`]);
    expect(notices()).toEqual([
      `registry: ${DOCS_R}/kanban.json answered 403; using the public npm copy ${CDN}@5.0.2/r (npm latest; no installed aura-glass found)`,
    ]);
  });

  it('installed aura-glass with no registry release of that version: npm latest, and the line says why', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    routes[`${CDN}@5.0.1/package.json`] = { status: 404 };
    Object.assign(routes, cdnRoutes('5.0.2', 'latest'));
    const { fetchItem } = await load();
    await fetchItem('kanban', undefined, { cwd: project('5.0.1') });
    expect(calls).toEqual([`${DOCS_R}/kanban.json`, `${CDN}@5.0.1/package.json`, `${CDN}@latest/package.json`, `${CDN}@5.0.2/r/kanban.json`]);
    expect(notices()).toEqual([
      `registry: ${DOCS_R}/kanban.json answered 403; using the public npm copy ${CDN}@5.0.2/r (npm latest; aura-glass-registry@5.0.1 for the installed aura-glass is not published)`,
    ]);
  });

  it('add --dry-run resolves the item and its registry dependencies through the fallback, with one notice', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    Object.assign(routes, cdnRoutes('5.0.2'));
    const { addCommand } = await load();
    const cwd = project('5.0.2');
    const code = await addCommand(['kanban'], { cwd, 'dry-run': true, json: true });
    expect(code).toBe(0);
    const out = printed();
    expect(out.dryRun).toBe(true);
    expect(out.files).toEqual(expect.arrayContaining(['lib/auraglass.ts', 'components/aura/kanban/index.tsx']));
    expect(out.install).toContain('@dnd-kit/core@^6.3.1');
    // once the default host has refused, it is not asked again for the dependency
    expect(calls).toEqual([`${DOCS_R}/kanban.json`, `${CDN}@5.0.2/package.json`, `${CDN}@5.0.2/r/kanban.json`, `${CDN}@5.0.2/r/auraglass.json`]);
    expect(notices()).toHaveLength(1);
    expect(fs.existsSync(path.join(cwd, 'components'))).toBe(false);
  });

  it('list falls back and reads the names-only index one level above r/', async () => {
    routes[`${DOCS_R}/index.json`] = { status: 403 };
    Object.assign(routes, cdnRoutes('5.0.2'));
    const { listCommand } = await load();
    expect(await listCommand([], { cwd: project('5.0.2'), json: true })).toBe(0);
    expect(printed().items.map((i: { name: string; type: string }) => `${i.name} ${i.type}`)).toEqual([
      'app-frame registry:block', 'auraglass registry:base', 'kanban registry:item',
    ]);
    expect(calls.slice(0, 4)).toEqual([`${DOCS_R}/index.json`, `${CDN}@5.0.2/package.json`, `${CDN}@5.0.2/r/index.json`, `${CDN}@5.0.2/index.json`]);
    expect(notices()).toHaveLength(1);
  });

  it('the item still has to exist in the copy: a missing name reports the fallback URL', async () => {
    routes[`${DOCS_R}/nope.json`] = { status: 403 };
    Object.assign(routes, cdnRoutes('5.0.2'));
    routes[`${CDN}@5.0.2/r/nope.json`] = { status: 404 };
    const { fetchItem } = await load();
    await expect(fetchItem('nope', undefined, { cwd: project('5.0.2') })).rejects.toMatchObject({
      code: 4, message: `registry fetch 404: ${CDN}@5.0.2/r/nope.json`,
    });
  });

  it('a 500 from the default host is reported, not papered over', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 500 };
    const { fetchItem } = await load();
    await expect(fetchItem('kanban', undefined, { cwd: project('5.0.2') })).rejects.toMatchObject({
      code: 4, message: `registry fetch 500: ${DOCS_R}/kanban.json`,
    });
    expect(calls).toEqual([`${DOCS_R}/kanban.json`]);
    expect(notices()).toEqual([]);
  });

  it('when the npm copy cannot be resolved the error names the refused URL and what was tried', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    routes[`${CDN}@latest/package.json`] = { status: 404 };
    const { fetchItem } = await load();
    await expect(fetchItem('kanban', undefined, { cwd: project() })).rejects.toMatchObject({
      code: 4,
      message: `registry fetch 403: ${DOCS_R}/kanban.json (npm fallback unavailable: ${CDN}@latest/package.json (404))`,
    });
    expect(notices()).toEqual([]);
  });
});

describe('an explicit registry never falls back', () => {
  const EXPLICIT = 'https://registry.example.test/r';

  it('--registry: a 403 is the error, and the npm copy is not contacted', async () => {
    routes[`${EXPLICIT}/kanban.json`] = { status: 403 };
    const { addCommand } = await load();
    await expect(addCommand(['kanban'], { cwd: project('5.0.2'), registry: EXPLICIT, 'dry-run': true, json: true }))
      .rejects.toMatchObject({ code: 4, message: `registry fetch 403: ${EXPLICIT}/kanban.json` });
    expect(calls).toEqual([`${EXPLICIT}/kanban.json`]);
    expect(notices()).toEqual([]);
  });

  it('--registry pointing at the default docs URL itself does not fall back either', async () => {
    routes[`${DOCS_R}/kanban.json`] = { status: 403 };
    const { fetchItem } = await load();
    await expect(fetchItem('kanban', DOCS_R, { cwd: project('5.0.2') })).rejects.toMatchObject({ code: 4 });
    expect(calls).toEqual([`${DOCS_R}/kanban.json`]);
    expect(notices()).toEqual([]);
  });

  it('AURAGLASS_REGISTRY: a 403 is the error', async () => {
    process.env.AURAGLASS_REGISTRY = EXPLICIT;
    routes[`${EXPLICIT}/kanban.json`] = { status: 403 };
    routes[`${EXPLICIT}/index.json`] = { status: 403 };
    const { fetchItem, listItems } = await load();
    await expect(fetchItem('kanban', undefined, { cwd: project('5.0.2') })).rejects.toMatchObject({
      code: 4, message: `registry fetch 403: ${EXPLICIT}/kanban.json`,
    });
    await expect(listItems(undefined, { cwd: project('5.0.2') })).rejects.toMatchObject({
      code: 4, message: `registry index 403: ${EXPLICIT}/index.json`,
    });
    expect(calls).toEqual([`${EXPLICIT}/kanban.json`, `${EXPLICIT}/index.json`]);
    expect(notices()).toEqual([]);
  });

  it('AURAGLASS_DOCS_BASE_URL: a 404 from that docs host is the error', async () => {
    process.env.AURAGLASS_DOCS_BASE_URL = 'https://docs.example.test/';
    routes['https://docs.example.test/r/kanban.json'] = { status: 404 };
    const { fetchItem } = await load();
    await expect(fetchItem('kanban', undefined, { cwd: project('5.0.2') })).rejects.toMatchObject({
      code: 4, message: 'registry fetch 404: https://docs.example.test/r/kanban.json',
    });
    expect(calls).toEqual(['https://docs.example.test/r/kanban.json']);
    expect(notices()).toEqual([]);
  });

  it('precedence is unchanged: --registry, then AURAGLASS_REGISTRY, then the docs base', async () => {
    process.env.AURAGLASS_REGISTRY = 'https://env.example.test/r';
    routes[`${EXPLICIT}/kanban.json`] = { body: published('kanban') };
    routes['https://env.example.test/r/kanban.json'] = { body: published('kanban') };
    const { fetchItem, defaultRegistry } = await load();
    await fetchItem('kanban', EXPLICIT);
    await fetchItem('kanban');
    expect(calls).toEqual([`${EXPLICIT}/kanban.json`, 'https://env.example.test/r/kanban.json']);
    delete process.env.AURAGLASS_REGISTRY;
    expect(defaultRegistry()).toBe(DOCS_R);
  });
});
