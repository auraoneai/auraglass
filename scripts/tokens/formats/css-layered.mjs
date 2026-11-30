// MAT-026/MAT-070: dist/tokens.css emitter — layered :root + axis blocks,
// scheme-paired light-dark(), shadcn bridge, @supports fallbacks.
import { colorToCss, gamutMapOklch, oklchToSrgb, clampSrgb, srgbToHex } from '../color.mjs';
import { compileSpring } from '../transforms/motion-spring.mjs';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { die, dim, renderValue, prettierFormat, HEADER_CSS, LAYER_ORDER, SHADCN_MAP, AXIS_ORDER } from './_shared.mjs';
import { PRESET_IDS, presetOverrides, presetDecls, presetThemeSelector } from './preset-css.mjs';
export { HEADER_CSS, LAYER_ORDER };

/** Selector of the ConcentricFrame part (REQ-MAT-26): disambiguates the frame's
    data-ag-radius from a surface's fallbackRadius data-ag-radius. */
export const CONCENTRIC_FRAME_PART = 'concentric-frame';

/**
 * REQ-MAT-26 (FIN D.3-17): structural attribute -> var mapping rules, generated
 * from the emitted space/radius scales so every SpaceToken / RadiusToken has a
 * rule and no value is hand-copied.
 *  - SurfaceGroup  [data-ag-group][data-ag-spacing=N]   -> --_ag-group-spacing: var(--ag-space-N)
 *  - ConcentricFrame [data-ag-part=concentric-frame][data-ag-radius=r] -> --ag-radius-outer: var(--ag-radius-r)
 *  - ConcentricFrame [data-ag-part=concentric-frame][data-ag-inset=N]  -> --ag-inset: var(--ag-space-N)
 *  - surface fallbackRadius [data-ag-radius=r] outside the frame part  -> --_ag-fallback-radius: var(--ag-radius-r);
 *    a concentric surface with no fallbackRadius gets the md default (REQ-MAT-26 "default md").
 * The group gap and the out-of-frame concentric radius are applied by
 * material.css reading these vars (REQ-FIN-02 clause transfer).
 * @param {Array<{cssVar?: string}>} cells
 * @returns {string[]} rule lines (two-space indent, inside @layer ag.tokens)
 */
export function structuralMappingRules(cells) {
  const keys = (re) => [...new Set(cells.map((c) => c.cssVar && re.exec(c.cssVar)?.[1]).filter(Boolean))];
  const space = keys(/^--ag-space-(\d+)$/).sort((a, b) => Number(a) - Number(b));
  const radius = keys(/^--ag-radius-(xs|sm|md|lg|xl|full)$/);
  if (!space.length) die('structural mapping: no --ag-space-* tokens emitted');
  if (!radius.length) die('structural mapping: no --ag-radius-* tokens emitted');
  if (!radius.includes('md')) die('structural mapping: fallback default --ag-radius-md is not emitted');
  const frame = `[data-ag-part="${CONCENTRIC_FRAME_PART}"]`;
  const rule = (sel, decl) => ['', `  ${sel} {`, `    ${decl};`, '  }'];
  return [
    '',
    '  /* REQ-MAT-26 structural mapping (generated; scripts/tokens/formats/css-layered.mjs) */',
    ...space.flatMap((n) => rule(`[data-ag-group][data-ag-spacing="${n}"]`, `--_ag-group-spacing: var(--ag-space-${n})`)),
    ...radius.flatMap((r) => rule(`${frame}[data-ag-radius="${r}"]`, `--ag-radius-outer: var(--ag-radius-${r})`)),
    ...space.flatMap((n) => rule(`${frame}[data-ag-inset="${n}"]`, `--ag-inset: var(--ag-space-${n})`)),
    ...radius.flatMap((r) => rule(`[data-ag-radius="${r}"]:not(${frame})`, `--_ag-fallback-radius: var(--ag-radius-${r})`)),
    ...rule('[data-ag-shape="concentric"]:not([data-ag-radius])', '--_ag-fallback-radius: var(--ag-radius-md)'),
  ];
}

/** REQ-MAT-20 / OD-16 C-2: the shadcn-authoritative direction keys on this attribute. */
export const SHADCN_SOURCE_ATTR = 'data-ag-shadcn-source';
const MATERIAL_CONTRACT = fileURLToPath(new URL('../../../src/contracts/material.ts', import.meta.url));

/** True when the attribute registry (contract S-01 AG_ATTRIBUTES) registers
 *  data-ag-shadcn-source. Until contract C-2 (OD-16) adds it, the
 *  `:root[data-ag-shadcn-source]` block is not emitted (REQ-MAT-20 fallback):
 *  dist/ must not key on an unregistered data-ag-* attribute. Reads the real
 *  registry object (transpiled to CJS with the TypeScript compiler, evaluated
 *  in-process; works under jest's CJS runtime where dynamic import() does not,
 *  and in jsdom test environments, where esbuild's Buffer/Uint8Array realm
 *  invariant fails). The contract's imports are type-only, so a single-file
 *  transpile is the whole module. */
export function shadcnSourceRegistered(contractPath = MATERIAL_CONTRACT) {
  const req = createRequire(import.meta.url);
  const ts = req('typescript');
  const { outputText } = ts.transpileModule(readFileSync(contractPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: contractPath,
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputText)(mod, mod.exports, req);
  const registry = mod.exports.AG_ATTRIBUTES;
  if (!registry || typeof registry !== 'object') die(`shadcn bridge: AG_ATTRIBUTES not found in ${contractPath}`);
  return Object.hasOwn(registry, SHADCN_SOURCE_ATTR);
}

/** Throws/dies on a var() cycle in the emitted declaration graph of one mode.
 *  `decls` is the ordered list of `--name: value` pairs that apply in that mode
 *  (later entries override earlier ones, as in the cascade). */
export function assertShadcnAcyclic(decls, mode) {
  const values = new Map();
  for (const [name, value] of decls) values.set(name, value);
  const edges = new Map();
  for (const [name, value] of values)
    edges.set(name, [...value.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)].map((m) => m[1]));
  const seen = new Set();
  const stack = new Set();
  const visit = (n, path) => {
    if (stack.has(n)) die(`shadcn bridge: var cycle in ${mode} mode: ${[...path, n].join(' -> ')}`);
    if (seen.has(n)) return;
    stack.add(n);
    for (const m of edges.get(n) ?? []) visit(m, [...path, n]);
    stack.delete(n);
    seen.add(n);
  };
  for (const n of edges.keys()) visit(n, []);
}

/** Emit dist/tokens.css (MAT-026).
 *  opts.shadcnMap    shadcn <-> ag pairs (default SHADCN_MAP; injectable for the cycle fixture)
 *  opts.shadcnSource emit the `:root[data-ag-shadcn-source]` block (default: the
 *                    attribute is registered in AG_ATTRIBUTES, see shadcnSourceRegistered) */
export async function emitTokensCss(cells, axisDefs, records, resolved, opts = {}) {
  const shadcnMap = opts.shadcnMap ?? SHADCN_MAP;
  const emitShadcnSource = opts.shadcnSource ?? shadcnSourceRegistered();
  const base = [];                       // decls for :root
  const axisBlocks = new Map();          // `${axis}=${axisValue}` -> decls
  const darkFallback = [];               // decls for scheme=dark fallback block
  const lightFallback = [];              // decls for the light branch inside @supports fallback :root
  const springVars = [];                 // --ag-spring-* vars (linear() fallback block)

  const pushAxis = (axis, axisValue, cssVar, decl) => {
    const key = `${axis}=${axisValue}`;
    if (!axisBlocks.has(key)) axisBlocks.set(key, []);
    axisBlocks.get(key).push(`    ${cssVar}: ${decl};`);
  };

  // MAT-06 (REQ-MAT-06): density-scaled space reads the public --ag-density, and
  // every [data-ag-density=…] block redeclares --ag-density plus each scaled
  // --ag-space-* so a nested density wrapper (not only <html>) rescales spacing.
  // Custom properties inherit their computed value, so a :root-only calc() would
  // stay at the :root density inside a nested block.
  const densityScaled = [];              // [cssVar, calc(<px> * var(--ag-density))]
  const readouts = new Map();            // private axis var -> public readout var (e.g. --_ag-density -> --ag-density)
  for (const cell of cells) {
    if (!cell.cssVar || cell.axis) continue;
    const m = typeof cell.value === 'string' ? cell.value.match(/^var\((--_ag-[a-z0-9-]+)\)$/) : null;
    if (m && cell.cssVar.startsWith('--ag-')) readouts.set(m[1], cell.cssVar);
  }
  const densityVar = readouts.get('--_ag-density');
  if (!densityVar) die('density: no public readout token for --_ag-density (sys.density.readout)');

  for (const cell of cells) {
    if (!cell.cssVar) continue;
    let css = renderValue(cell);
    if (cell.renderType === 'dimension' && cell.ext?.['ag.calc'] === 'density') {
      if (cell.axis) die(`${cell.name}: density-scaled dimension cannot also be an axis cell`);
      css = `calc(${dim(cell.value)} * var(${densityVar}))`;
      densityScaled.push([cell.cssVar, css]);
    }
    const extra = [];
    if (cell.renderType === 'motion-spring') {
      extra.push(`${cell.cssVar}-duration: ${compileSpring(cell.value, cell.name).durationMs}ms;`);
      springVars.push(cell.cssVar);
    }
    if (cell.axis === 'scheme' && cell.renderType === 'color') {
      // scheme-pair color: base is light-dark(); dark cell only used in the fallback block
      if (cell.axisValue === 'dark') { darkFallback.push(`      ${cell.cssVar}: ${colorToCss(cell.value)};`); continue; }
      base.push(`    ${cell.cssVar}: ${css};`);
      lightFallback.push(`      ${cell.cssVar}: ${colorToCss(cell.value.light)};`);
      continue;
    }
    if (!cell.axis) { base.push(`    ${cell.cssVar}: ${css};`, ...extra.map((e) => `    ${e}`)); continue; }
    const def = axisDefs[cell.axis];
    if (cell.axisValue === def?.default) { base.push(`    ${cell.cssVar}: ${css};`, ...extra.map((e) => `    ${e}`)); }
    else pushAxis(cell.axis, cell.axisValue, cell.cssVar, css);
  }

  // MAT-06: density factor cells per axis value, re-emitted as the public readout
  // and followed by the scaled spaces in that block.
  const densityDef = axisDefs.density;
  if (!densityDef) die('density: axis definition missing (tokens/modes/density.tokens.json)');
  const densityFactor = new Map();       // axisValue -> rendered factor
  for (const cell of cells) {
    if (cell.cssVar !== '--_ag-density') continue;
    densityFactor.set(cell.axis === 'density' ? cell.axisValue : densityDef.default, renderValue(cell));
  }
  for (const value of densityDef.values)
    if (!densityFactor.has(value)) die(`density: --_ag-density has no cell for '${value}'`);
  const densityDecls = (value) => [
    `    ${densityVar}: ${densityFactor.get(value)};`,
    ...densityScaled.map(([v, css]) => `    ${v}: ${css};`),
  ];
  for (const value of densityDef.values) {
    if (value === densityDef.default) continue;
    if (!axisBlocks.has(`density=${value}`)) axisBlocks.set(`density=${value}`, []);
    axisBlocks.get(`density=${value}`).push(...densityDecls(value));
  }

  // shadcn bridge (MAT-070, deviation D-B): bidirectional. Default direction
  // ag -> shadcn lives under :where(:root:not([data-ag-shadcn-source]));
  // on a shadcn-authored root the direction flips (shadcn -> ag with defaults).
  // The flipped block ships only when AG_ATTRIBUTES registers the attribute
  // (REQ-MAT-20: contract C-2 / OD-16; fallback = not emitted).
  const agDefault = new Map(); // --ag-* -> default decl text (from base block)
  const baseDecls = [];        // [name, value] of every base :root custom property
  for (const d of base) {
    const m = d.trim().match(/^(--[A-Za-z0-9_-]+):\s*(.+);$/);
    if (!m) continue;
    baseDecls.push([m[1], m[2]]);
    if (m[1].startsWith('--ag-')) agDefault.set(m[1], m[2]);
  }
  const shadcnSource = [];   // :root[data-ag-shadcn-source] decls (shadcn -> ag)
  const shadcnDown = [];     // :where(:root:not(...)) decls (ag -> shadcn)
  const sourcePairs = [];
  const downPairs = [];
  for (const [sh, ag] of Object.entries(shadcnMap)) {
    const def = agDefault.get(ag);
    if (!def) die(`shadcn bridge: ${ag} has no emitted default (token missing)`);
    sourcePairs.push([ag, `var(${sh}, ${def})`]);
    downPairs.push([sh, `var(${ag})`]);
  }
  for (const [n, v] of sourcePairs) shadcnSource.push(`    ${n}: ${v};`);
  for (const [n, v] of downPairs) shadcnDown.push(`    ${n}: ${v};`);
  // resolved var-graph cycle check in both directions (MAT-070), over the base
  // :root declarations plus each direction's block. Source mode is checked even
  // while its block is gated off, so enabling C-2 cannot introduce a cycle.
  assertShadcnAcyclic([...baseDecls, ...downPairs], 'default');
  assertShadcnAcyclic([...baseDecls, ...sourcePairs], 'shadcn-source');

  // REQ-MAT-14: one [data-ag-theme="<id>"] block per preset, compiled from the preset
  // emitter (preset-css.mjs). Each overrides only sys.color.{canvas,accent,on-accent,
  // border} (light-dark()) and --ag-radius-{xs..xl}. The main blocks follow :root and
  // precede the axis blocks, so a same-element [data-ag-contrast]/[data-ag-transparency]
  // block still wins; their no-light-dark() and sRGB mirrors are emitted below.
  // Only when the tree defines every preset (fixture trees may define none).
  const presetSets = PRESET_IDS.every((id) => resolved?.get?.(`preset.${id}`))
    ? PRESET_IDS.map((id) => ({ sel: presetThemeSelector(id), ...presetDecls(presetOverrides(id, records, resolved)) }))
    : [];
  const ind = (decls, pad = '    ') => decls.map((d) => `${pad}${d}`);

  // --_ag-target (MAT-015: --ag-target-min, --ag-target-coarse under coarse
  // pointers) is declared next to its reader in src/a11y/css/targets.css.
  const parts = [HEADER_CSS, '', LAYER_ORDER, '', '@layer ag.tokens {', '  :root {', '    color-scheme: light dark;', ...base, '  }'];
  for (const p of presetSets) {
    parts.push('', `  ${p.sel} {`, ...ind(p.main), '  }');
  }

  // axis blocks: attribute selectors + media mirrors on :root:not([data-ag-<axis>])
  // MAT-12 (REQ-MAT-12/54): a non-default axis value that declares selectors
  // emits the FULL value set of every token moded on that axis. A token with
  // no cell for the value re-declares its default, so the block is the
  // complete set for that value (e.g. transparency=tinted keeps the glass
  // interaction values) and a [data-ag-transparency="tinted"] subtree inside
  // a solid ancestor resets to tinted values instead of inheriting solid ones.
  const axisCells = new Map(); // axis -> Map(cssVar -> Set(axisValue))
  for (const cell of cells) {
    if (!cell.cssVar || !cell.axis || cell.axis === 'scheme') continue;
    if (!axisCells.has(cell.axis)) axisCells.set(cell.axis, new Map());
    const byVar = axisCells.get(cell.axis);
    if (!byVar.has(cell.cssVar)) byVar.set(cell.cssVar, new Set());
    byVar.get(cell.cssVar).add(cell.axisValue);
  }
  const baseDecl = new Map(); // cssVar -> base (default) declaration line
  for (const d of base) {
    const m = d.match(/^\s*(--_?ag-[a-z0-9-]+):/i);
    if (m && !baseDecl.has(m[1])) baseDecl.set(m[1], d);
  }
  const blockSelectors = new Map(); // cssVar -> selectors of attribute blocks that re-declare it
  const noteDecls = (decls, sel) => {
    for (const d of decls) {
      const m = d.match(/^\s*(--_?ag-[a-z0-9-]+):/i);
      if (!m) continue;
      if (!blockSelectors.has(m[1])) blockSelectors.set(m[1], []);
      blockSelectors.get(m[1]).push(sel);
    }
  };
  for (const p of presetSets) noteDecls(ind(p.main), p.sel);
  // The default scheme gets its own attribute block, like the default density:
  // without `color-scheme: light` a [data-ag-scheme="light"] scope inside a dark
  // document (or the root under a dark OS) keeps the inherited dark scheme, so
  // every light-dark() value in it still resolves dark. The block also resets
  // each var a non-default scheme block re-declares (the shadows) to its default.
  const schemeDef = axisDefs.scheme;
  const schemeDefaultSel = schemeDef ? `[data-ag-scheme="${schemeDef.default}"]` : null;
  const schemeReset = [];                // default decls of the vars a non-default scheme block re-declares
  for (const value of schemeDef?.values ?? []) {
    if (value === schemeDef.default) continue;
    for (const d of axisBlocks.get(`scheme=${value}`) ?? []) {
      const cssVar = d.match(/^\s*(--_?ag-[a-z0-9-]+):/i)?.[1];
      const reset = cssVar && baseDecl.get(cssVar);
      if (!reset) die(`mode scheme=${schemeDef.default}: ${cssVar ?? d.trim()} has no default declaration to re-declare`);
      if (!schemeReset.includes(reset)) schemeReset.push(reset);
    }
  }
  for (const axis of AXIS_ORDER) {
    if (axis === 'preset') continue;
    const def = axisDefs[axis];
    if (!def) continue;
    for (const axisValue of def.values) {
      if (axisValue === def.default) {
        // MAT-06: a nested [data-ag-density="regular"] inside a compact/spacious
        // subtree must reset the factor and the scaled spaces back to regular.
        if (axis === 'density')
          parts.push('', `  [data-ag-density="${axisValue}"] {`, `    --_ag-density: ${densityFactor.get(axisValue)};`, ...densityDecls(axisValue), '  }');
        if (axis === 'scheme') {
          const decls = [`    color-scheme: ${axisValue};`, ...schemeReset];
          noteDecls(decls, schemeDefaultSel);
          parts.push('', `  ${schemeDefaultSel} {`, ...decls, '  }');
        }
        continue;
      }
      const decls = [...(axisBlocks.get(`${axis}=${axisValue}`) ?? [])];
      if (axis !== 'scheme' && (def.selectors?.[axisValue] ?? []).length) {
        for (const [cssVar, values] of axisCells.get(axis) ?? []) {
          if (values.has(axisValue)) continue;
          const d = baseDecl.get(cssVar);
          if (!d) die(`mode ${axis}=${axisValue}: ${cssVar} has no default declaration to re-declare`);
          decls.push(d);
        }
      }
      if (axis === 'scheme') decls.unshift(`    color-scheme: ${axisValue};`);
      if (!decls.length) continue;
      for (const sel of def.selectors?.[axisValue] ?? [])
        noteDecls(decls, sel.startsWith('@media') ? `:root:not([data-ag-${axis}])` : sel);
      const selectors = def.selectors?.[axisValue] ?? [];
      for (const sel of selectors) {
        if (sel.startsWith('@media')) {
          const media = sel;
          parts.push('', `  ${media} {`, `    :root:not([data-ag-${axis}]) {`, ...decls.map((d) => `  ${d}`), '    }', '  }');
        } else {
          parts.push('', `  ${sel} {`, ...decls, '  }');
        }
      }
    }
  }

  // shadcn bridge emission (inside @layer ag.tokens)
  if (emitShadcnSource) parts.push('', `  :root[${SHADCN_SOURCE_ATTR}] {`, ...shadcnSource, '  }');
  parts.push('', `  :where(:root:not([${SHADCN_SOURCE_ATTR}])) {`, ...shadcnDown, '  }');

  parts.push(...structuralMappingRules(cells));

  // fallback @supports blocks stay inside ag.tokens (MAT-036: only @property unlayered)
  parts.push(
    '@supports not (color: light-dark(#000, #fff)) {',
    '  :root {', ...lightFallback, '  }',
    // a nested default-scheme scope inside a dark one: custom properties inherit
    // their computed value, so the light values are re-declared on the scope
    ...(schemeDefaultSel ? [`  ${schemeDefaultSel} {`, ...lightFallback.map((d) => d.slice(2)), '  }'] : []),
    '  [data-ag-scheme="dark"] {', '    color-scheme: dark;', ...darkFallback.map((d) => d.slice(2)), '  }',
    '  @media (prefers-color-scheme: dark) {',
    '    :root:not([data-ag-scheme]) {', '      color-scheme: dark;', ...darkFallback, '    }',
    '  }',
  );
  // REQ-MAT-14 preset sides, after the generic scheme fallback (same-element ties go to the preset)
  for (const p of presetSets) {
    const dark = `${p.sel}[data-ag-scheme="dark"]`;
    const media = `${p.sel}:not([data-ag-scheme])`;
    parts.push(
      `  ${p.sel} {`, ...ind(p.light), '  }',
      `  ${dark} {`, ...ind(p.dark), '  }',
      '  @media (prefers-color-scheme: dark) {', `    ${media} {`, ...ind(p.dark, '      '), '    }', '  }',
    );
    noteDecls(ind(p.dark), dark);
    noteDecls(ind(p.dark), media);
  }
  parts.push('}', '');

  // oklch fallback (MAT-026, MAT-05): hex / rgb() only here. Every block above that
  // carries an oklch() value is mirrored with the same selectors and in the same order,
  // so cascade order inside the fallback matches the main layer. Browsers without
  // oklch() also lack light-dark(), so scheme pairs are split per scheme here.
  const fb = (sel, decls) => (decls.length ? ['', `  ${sel} {`, ...decls.map((d) => `  ${d}`), '  }'] : []);
  const fbMedia = (media, sel, decls) =>
    decls.length ? ['', `  ${media} {`, `    ${sel} {`, ...decls.map((d) => `    ${d}`), '    }', '  }'] : [];
  const DARK = '[data-ag-scheme="dark"]';
  const DARK_MEDIA = '@media (prefers-color-scheme: dark)';
  const schemeDark = srgbDecls(base.filter(hasLightDark), 'dark');
  const supports = ['@supports not (color: oklch(0 0 0)) {', ...fb(':root', srgbDecls(base, 'light'))];
  // default-scheme scope mirror: ahead of the presets, so a same-element
  // [data-ag-theme] block (equal specificity) still wins the tie
  if (schemeDefaultSel)
    supports.push(...fb(schemeDefaultSel, [...srgbDecls(base.filter(hasLightDark), schemeDef.default), ...srgbDecls(schemeReset, schemeDef.default)]));
  // preset mirrors in main-layer order (right after :root): light main, then dark sides
  for (const p of presetSets) {
    const pDark = srgbDecls(ind(p.main).filter(hasLightDark), 'dark');
    supports.push(
      ...fb(p.sel, srgbDecls(ind(p.main), 'light')),
      ...fb(`${p.sel}[data-ag-scheme="dark"]`, pDark),
      ...fbMedia('@media (prefers-color-scheme: dark)', `${p.sel}:not([data-ag-scheme])`, pDark),
    );
  }
  for (const axis of AXIS_ORDER) {
    if (axis === 'preset') continue;
    const def = axisDefs[axis];
    if (!def) continue;
    for (const axisValue of def.values) {
      if (axisValue === def.default) continue;
      const own = srgbDecls(axisBlocks.get(`${axis}=${axisValue}`) ?? [], axis === 'scheme' ? axisValue : 'light');
      const decls = axis === 'scheme' && axisValue === 'dark' ? [...schemeDark, ...own] : own;
      for (const sel of def.selectors?.[axisValue] ?? []) {
        if (sel.startsWith('@media')) supports.push(...fbMedia(sel, `:root:not([data-ag-${axis}])`, decls));
        else supports.push(...fb(sel, decls));
      }
    }
  }
  // the shadcn-source mirror ships only with its main block (REQ-MAT-20 gate):
  // dist/ must not key on an unregistered data-ag-* attribute.
  const shSel = `:root[${SHADCN_SOURCE_ATTR}]`;
  const shDark = srgbDecls(shadcnSource.filter(hasLightDark), 'dark');
  if (emitShadcnSource) {
    supports.push(
      ...fb(shSel, srgbDecls(shadcnSource, 'light')),
      ...fb(`${shSel}${DARK}`, shDark),
      ...fbMedia(DARK_MEDIA, `${shSel}:not([data-ag-scheme])`, shDark),
    );
  }
  supports.push('}', '');
  parts.push(...supports);

  // linear() fallback (MAT-042, REQ-MAT-08): the critically damped snappy spring
  // degrades to the standard curve; the underdamped smooth/fluid springs degrade
  // to emphasized-decelerate. An unmapped spring name fails the build.
  const SPRING_FALLBACK = {
    '--ag-spring-snappy': '--ag-ease-standard',
    '--ag-spring-smooth': '--ag-ease-emphasized-decelerate',
    '--ag-spring-fluid': '--ag-ease-emphasized-decelerate',
  };
  if (springVars.length) {
    const fallbackDecls = springVars.map((v) => {
      const ease = SPRING_FALLBACK[v];
      if (!ease) throw new Error(`css-layered: no linear() fallback ease mapped for ${v}`);
      return `    ${v}: var(${ease});`;
    });
    parts.push(
      '@supports not (transition-timing-function: linear(0, 1)) {',
      '  :root {',
      ...fallbackDecls,
      '  }',
      '}',
      '',
    );
  }
  // MAT-12 forced-colours token block (REQ-MAT-12/54, PRD §4.5: forced colours
  // is absolute, so there is no attribute form). Every token carrying
  // $extensions["ag.forcedColor"] resolves to its CSS system colour. The
  // block is the last rule of ag.tokens and its selector list repeats every
  // attribute, media-mirror, preset, bridge and fallback selector that
  // re-declares one of these vars, so no nested [data-ag-*] / [data-ag-theme]
  // subtree re-introduces an authored colour (equal specificity, later wins).
  const forced = new Map(); // cssVar -> system colour
  for (const cell of cells) {
    const sys = cell.ext?.['ag.forcedColor'];
    if (!cell.cssVar || typeof sys !== 'string') continue;
    const prev = forced.get(cell.cssVar);
    if (prev && prev !== sys) die(`${cell.name}: conflicting ag.forcedColor ${prev} / ${sys}`);
    forced.set(cell.cssVar, sys);
  }
  // the shadcn-source bridge and the light-dark() fallback blocks above also
  // re-declare --ag-color-*
  if (emitShadcnSource) {
    noteDecls(shadcnSource, shSel);
    // its oklch fallback mirror splits the scheme pairs per scheme selector
    noteDecls(shDark, `${shSel}${DARK}`);
    noteDecls(shDark, `${shSel}:not([data-ag-scheme])`);
  }
  if (schemeDefaultSel) noteDecls(lightFallback, schemeDefaultSel);
  noteDecls(darkFallback, '[data-ag-scheme="dark"]');
  noteDecls(darkFallback, ':root:not([data-ag-scheme])');
  if (forced.size) {
    const sels = new Set([':root']);
    for (const v of [...forced.keys()].sort())
      for (const s of blockSelectors.get(v) ?? []) sels.add(s);
    parts.push(
      '',
      '  @media (forced-colors: active) {',
      `    ${[...sels].join(',\n    ')} {`,
      ...[...forced.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([v, sys]) => `      ${v}: ${sys};`),
      '    }',
      '  }',
    );
  }

  parts.push('}', '');
  return prettierFormat(parts.join('\n'), 'css');
}

// ---------- sRGB fallback serialisation (MAT-05) ----------

const hasLightDark = (decl) => decl.includes('light-dark(');

/** Index of the paren closing the one opened at `open`. */
function closeParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i;
  }
  die(`sRGB fallback: unbalanced parentheses in ${s}`);
}

/** Replace every light-dark(a, b) with the branch for `scheme`. */
function pickScheme(s, scheme) {
  let out = s;
  for (let at = out.indexOf('light-dark('); at !== -1; at = out.indexOf('light-dark(')) {
    const open = at + 'light-dark'.length;
    const end = closeParen(out, open);
    const inner = out.slice(open + 1, end);
    let depth = 0, comma = -1;
    for (let i = 0; i < inner.length && comma === -1; i++) {
      if (inner[i] === '(') depth++;
      else if (inner[i] === ')') depth--;
      else if (inner[i] === ',' && depth === 0) comma = i;
    }
    if (comma === -1) die(`sRGB fallback: light-dark() without two branches in ${s}`);
    const branch = (scheme === 'dark' ? inner.slice(comma + 1) : inner.slice(0, comma)).trim();
    out = out.slice(0, at) + branch + out.slice(end + 1);
  }
  return out;
}

const OKLCH_RE = /oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*(?:\/\s*([0-9.]+)\s*)?\)/g;

/** oklch() -> gamut-mapped sRGB: #rrggbb when opaque, rgb(r g b / a) when alpha < 1. */
export function oklchCssToSrgb(s) {
  const out = s.replace(OKLCH_RE, (_, l, c, h, a) => {
    const hex = srgbToHex(clampSrgb(oklchToSrgb(gamutMapOklch({ l: +l, c: +c, h: +h }))));
    const alpha = a === undefined ? 1 : +a;
    if (alpha >= 1) return hex;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return `rgb(${r} ${g} ${b} / ${alpha})`;
  });
  if (out.includes('oklch(')) die(`sRGB fallback: oklch() form not convertible to sRGB: ${s.trim()}`);
  return out;
}

/** Declarations carrying oklch() (directly or via light-dark()), re-serialised in sRGB for `scheme`. */
function srgbDecls(decls, scheme) {
  return decls.filter((d) => d.includes('oklch(')).map((d) => oklchCssToSrgb(pickScheme(d, scheme)));
}

