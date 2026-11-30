/**
 * Package metadata for the AuraGlass CLI (PLAT-299). `PACKAGE_NAME` is the npm
 * name; `FALLBACK_PACKAGE_NAME` is the D-23 unscoped fallback set recorded in
 * `contracts/packages.json` and `docs/release/decisions/`.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const PACKAGE_NAME = 'aura-glass-cli';
export const FALLBACK_PACKAGE_NAME = 'aura-glass-cli';

/** Module-relative package root (src/meta.ts -> ../package.json; bundled into
 * dist/ the same one-level-up hits the package root). `import.meta.url` is
 * eval'd so the CJS jest transform never parses it. */
const HERE = typeof __dirname === 'undefined' ? moduleDir() : __dirname;
function moduleDir(): string {
  try {
    const req = createRequire(process.argv[1] ?? path.join(process.cwd(), 'x.js'));
    return path.dirname(req.resolve('aura-glass-cli/package.json'));
  } catch {
    return process.argv[1] ? path.dirname(process.argv[1]) : process.cwd();
  }
}
function pkgRoot(): string {
  const direct = path.join(HERE, '..', 'package.json');
  if (fs.existsSync(direct)) return path.dirname(direct);
  const pkg = path.join(HERE, 'package.json');
  if (fs.existsSync(pkg)) return HERE;
  let dir = process.cwd();
  for (let i = 0; i < 12; i += 1) {
    const pj = path.join(dir, 'package.json');
    if (fs.existsSync(pj)) {
      try {
        if ((JSON.parse(fs.readFileSync(pj, 'utf8')) as { name?: string }).name === PACKAGE_NAME) return dir;
      } catch { /* keep walking */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.dirname(direct);
}

export const PACKAGE_VERSION: string = (() => {
  try {
    return (JSON.parse(fs.readFileSync(path.join(pkgRoot(), 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
})();

/** Printed by the retired 4.x bin (`bin/aura-glass.cjs`) when invoked on 5.x. */
export const MOVED_NOTICE = 'aura-glass CLI moved: use npx aura-glass-cli <command>';

/** Built-in docs host. $CI_PAGES_URL until OD-12 (auraglass.dev) clears. */
export const DEFAULT_DOCS_BASE_URL = 'https://chahal-foundation-group.gitlab.io/github-auraoneai/auraglass/';
/** Docs host in use: AURAGLASS_DOCS_BASE_URL, else the built-in one. */
export const DOCS_BASE_URL = process.env.AURAGLASS_DOCS_BASE_URL ?? DEFAULT_DOCS_BASE_URL;

/** The registry data also ships on npm as this package (`r/<name>.json`). When
 *  the built-in docs host refuses a registry request, the client reads that
 *  public copy through this npm CDN (src/registry/client.ts). */
export const REGISTRY_PACKAGE_NAME = 'aura-glass-registry';
export const REGISTRY_CDN_BASE_URL = 'https://cdn.jsdelivr.net/npm/';

export const BIN_NAME = 'auraglass';
export const REGISTRY_INDEX = 'registry/registry.json';
export const DEPRECATIONS_PATH = 'deprecations.json';
