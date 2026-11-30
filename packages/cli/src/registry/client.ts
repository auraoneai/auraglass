/** Registry client (PLAT-306/307, S-46): `<registry>/<name>.json` fetch + validate.
 *
 *  Registry precedence: `--registry`, then AURAGLASS_REGISTRY, then
 *  `<docs base>r`. Only when none of those (nor AURAGLASS_DOCS_BASE_URL) chose a
 *  host, and the built-in docs host answers 401, 403 or 404, the client reads
 *  the public npm copy of the same data (`aura-glass-registry`, files under
 *  `r/`) and says so on stderr. An explicitly chosen registry never falls back. */
import fs from 'node:fs';
import path from 'node:path';
import { networkError } from '../cli/errors.js';
import { registryItemSchema, validateVendoredRegistryItem, type RegistryItem } from './schema.js';
import { DEFAULT_DOCS_BASE_URL, DOCS_BASE_URL, REGISTRY_CDN_BASE_URL, REGISTRY_PACKAGE_NAME } from '../meta.js';

export interface RegistryOptions {
  /** Project directory; the npm fallback matches the aura-glass installed there. Defaults to process.cwd(). */
  cwd?: string;
}
export type RegistryListEntry = { name: string; type: string; title?: string | undefined; description?: string };

export function defaultRegistry(): string {
  return process.env.AURAGLASS_REGISTRY ?? `${DOCS_BASE_URL}r`;
}

function isLocal(reg: string): boolean {
  return !/^https?:\/\//.test(reg);
}

/** Resolve the local fixture registry file for a name. */
function localPath(reg: string, name: string): string {
  const p = reg.startsWith('file://') ? reg.slice(7) : reg;
  const cand = [path.join(p, `${name}.json`), path.join(p, 'registry', `${name}.json`)];
  for (const c of cand) if (fs.existsSync(c)) return c;
  return cand[0]!;
}

/* ---- npm fallback for the built-in docs host -------------------------------- */

const FALLBACK_STATUS = new Set([401, 403, 404]);
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** True when nothing chose a registry host, so the built-in docs host is in use. */
function usesBuiltInHost(registry: string | undefined): boolean {
  return registry === undefined
    && process.env.AURAGLASS_REGISTRY === undefined
    && process.env.AURAGLASS_DOCS_BASE_URL === undefined
    && DOCS_BASE_URL === DEFAULT_DOCS_BASE_URL;
}

/** Version of the aura-glass installed in `cwd` or a parent directory; null when none resolves. */
function installedAuraVersion(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (let depth = 0; depth < 32; depth += 1) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', 'aura-glass', 'package.json'), 'utf8')) as { name?: unknown; version?: unknown };
      if (pkg.name === 'aura-glass' && typeof pkg.version === 'string' && SEMVER.test(pkg.version)) return pkg.version;
    } catch { /* not installed at this level */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** The fallback base this process switched to (one probe, one notice). */
let fallbackBase: Promise<string> | null = null;

async function httpGet(url: string, what: string): Promise<Response> {
  try {
    return await fetch(url);
  } catch (e) {
    throw networkError(`${what} failed: ${url} (${String(e)})`);
  }
}

/** Pick `aura-glass-registry@<version>` on the npm CDN: the installed aura-glass
 *  version when that registry version is published, npm `latest` otherwise.
 *  Prints the one line that says the fallback is in use and from where. */
async function resolveFallback(cwd: string, refusedUrl: string, status: number): Promise<string> {
  const installed = installedAuraVersion(cwd);
  const tried: string[] = [];
  for (const spec of installed ? [installed, 'latest'] : ['latest']) {
    const probe = `${REGISTRY_CDN_BASE_URL}${REGISTRY_PACKAGE_NAME}@${spec}/package.json`;
    const res = await httpGet(probe, 'registry fallback');
    if (!res.ok) { tried.push(`${probe} (${res.status})`); continue; }
    let version: unknown;
    try { version = ((await res.json()) as { version?: unknown }).version; } catch { version = undefined; }
    if (typeof version !== 'string' || !SEMVER.test(version)) { tried.push(`${probe} (no version)`); continue; }
    const base = `${REGISTRY_CDN_BASE_URL}${REGISTRY_PACKAGE_NAME}@${version}/r`;
    const why = spec !== 'latest' ? 'matches the installed aura-glass'
      : installed ? `npm latest; ${REGISTRY_PACKAGE_NAME}@${installed} for the installed aura-glass is not published`
        : 'npm latest; no installed aura-glass found';
    process.stderr.write(`registry: ${refusedUrl} answered ${status}; using the public npm copy ${base} (${why})\n`);
    return base;
  }
  throw networkError(`registry fetch ${status}: ${refusedUrl} (npm fallback unavailable: ${tried.join(', ')})`);
}

interface Source {
  /** Registry base without a trailing slash. */
  base: string;
  /** The built-in docs host is in use, so a refusal may switch to the npm copy. */
  mayFallBack: boolean;
  cwd: string;
}

function sourceFor(registry: string | undefined, reg: string, opts: RegistryOptions): Source {
  return { base: reg.replace(/\/$/, ''), mayFallBack: usesBuiltInHost(registry), cwd: opts.cwd ?? process.cwd() };
}

/** GET `<base>/<file>`. Returns the response with the base that served it. */
async function registryGet(src: Source, file: string, what: string): Promise<{ res: Response; url: string; base: string }> {
  let base = src.mayFallBack && fallbackBase ? await fallbackBase : src.base;
  let url = `${base}/${file}`;
  let res = await httpGet(url, what);
  if (src.mayFallBack && !fallbackBase && FALLBACK_STATUS.has(res.status)) {
    const pending = resolveFallback(src.cwd, url, res.status);
    fallbackBase = pending;
    try {
      base = await pending;
    } catch (e) {
      fallbackBase = null;
      throw e;
    }
    url = `${base}/${file}`;
    res = await httpGet(url, what);
  }
  return { res, url, base };
}

/* ---- items ------------------------------------------------------------------ */

function validateItem(name: string, raw: unknown): RegistryItem {
  /* REQ-PLAT-87: validate against the vendored shadcn v4 registry-item
     schema first, then the zod meta.auraglass check. */
  const vendoredErrors = validateVendoredRegistryItem(raw);
  if (vendoredErrors.length) {
    throw networkError(`registry item ${name} failed vendored registry-item schema validation: ${vendoredErrors.slice(0, 3).join('; ')}`);
  }
  const parsed = registryItemSchema.safeParse(raw);
  if (!parsed.success) throw networkError(`registry item ${name} failed schema validation: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
  return parsed.data;
}

export async function fetchItem(name: string, registry?: string, opts: RegistryOptions = {}): Promise<RegistryItem> {
  const reg = registry ?? defaultRegistry();
  let raw: unknown;
  if (isLocal(reg)) {
    const file = localPath(reg, name);
    if (!fs.existsSync(file)) throw networkError(`registry item not found: ${name} (${reg})`);
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } else {
    const { res, url } = await registryGet(sourceFor(registry, reg, opts), `${name}.json`, 'registry fetch');
    if (!res.ok) throw networkError(`registry fetch ${res.status}: ${url}`);
    raw = await res.json();
  }
  return validateItem(name, raw);
}

/* ---- index ------------------------------------------------------------------ */

const entryOf = (item: { name: string; type: string; title?: string | undefined; description?: string | undefined }): RegistryListEntry => ({
  name: item.name,
  type: item.type,
  title: item.title,
  ...(item.description === undefined ? {} : { description: item.description }),
});

/** `https://host/a/r` -> `https://host/a`; null at the origin. */
function parentUrl(base: string): string | null {
  const url = new URL(base);
  const segments = url.pathname.split('/').filter(Boolean);
  if (!segments.length) return null;
  segments.pop();
  url.pathname = `/${segments.join('/')}`;
  return url.toString().replace(/\/$/, '');
}

const INDEX_NAME = /^[A-Za-z0-9@._-]+(?:\/[A-Za-z0-9@._-]+)*$/;
const INDEX_FETCHES = 8;

/** An index lists item objects (`name`, `type`, `title`, `description`) or
 *  bare names; a name is resolved to its item file beside the other items. */
async function resolveIndex(entries: unknown[], base: string, indexUrl: string): Promise<RegistryListEntry[]> {
  const out = new Array<RegistryListEntry>(entries.length);
  const names: Array<[number, string]> = [];
  entries.forEach((entry, i) => {
    if (typeof entry === 'string') {
      if (!INDEX_NAME.test(entry) || entry.includes('..')) throw networkError(`registry index ${indexUrl} lists an invalid item name: ${JSON.stringify(entry)}`);
      names.push([i, entry]);
      return;
    }
    const obj = entry as { name?: unknown; type?: unknown; title?: unknown; description?: unknown } | null;
    if (!obj || typeof obj.name !== 'string' || typeof obj.type !== 'string') {
      throw networkError(`registry index ${indexUrl} has an entry that is neither an item name nor an item with name and type`);
    }
    out[i] = entryOf({
      name: obj.name, type: obj.type,
      title: typeof obj.title === 'string' ? obj.title : undefined,
      description: typeof obj.description === 'string' ? obj.description : undefined,
    });
  });
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < names.length) {
      const [i, name] = names[next]!;
      next += 1;
      const url = `${base}/${name}.json`;
      const res = await httpGet(url, 'registry fetch');
      if (!res.ok) throw networkError(`registry fetch ${res.status}: ${url} (listed in ${indexUrl})`);
      out[i] = entryOf(validateItem(name, await res.json()));
    }
  };
  await Promise.all(Array.from({ length: Math.min(INDEX_FETCHES, names.length) }, worker));
  return out;
}

export async function listItems(registry?: string, opts: RegistryOptions = {}): Promise<RegistryListEntry[]> {
  const reg = registry ?? defaultRegistry();
  if (isLocal(reg)) {
    const p = reg.startsWith('file://') ? reg.slice(7) : reg;
    const items: RegistryListEntry[] = [];
    for (const dir of [p, path.join(p, 'items'), path.join(p, 'blocks')]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (f === 'index.json') continue; /* the index beside the items is not an item */
        const itemFile = f.endsWith('.json') ? path.join(dir, f) : path.join(dir, f, 'registry-item.json');
        if (!fs.existsSync(itemFile)) continue;
        try {
          const item = registryItemSchema.safeParse(JSON.parse(fs.readFileSync(itemFile, 'utf8')));
          if (item.success) items.push(entryOf(item.data));
        } catch { /* skip unreadable */ }
      }
    }
    return items;
  }
  /* The index sits beside the items (`<base>/index.json`, item objects) or, as
     in the published aura-glass-registry package, one level up
     (`<base>/../index.json`, item names). */
  let indexUrl = `${reg.replace(/\/$/, '')}/index.json`;
  try {
    const first = await registryGet(sourceFor(registry, reg, opts), 'index.json', 'registry index fetch');
    let { res } = first;
    indexUrl = first.url;
    if (res.status === 404) {
      const parent = parentUrl(first.base);
      if (parent) {
        const up = await httpGet(`${parent}/index.json`, 'registry index fetch');
        if (!up.ok) throw networkError(`registry index 404: ${first.url} (also tried ${parent}/index.json: ${up.status})`);
        res = up;
        indexUrl = `${parent}/index.json`;
      }
    }
    if (!res.ok) throw networkError(`registry index ${res.status}: ${indexUrl}`);
    const raw = (await res.json()) as { items?: unknown };
    return await resolveIndex(Array.isArray(raw.items) ? raw.items : [], first.base, indexUrl);
  } catch (e) {
    if (e instanceof Error && 'code' in e) throw e;
    throw networkError(`registry index fetch failed: ${indexUrl}`);
  }
}
