/* @jest-environment node */
/* MAT: the surface rim (`:where([data-ag-surface])::after`) is a 1px ring only
   while its two mask layers composite with `exclude`. 5.0.2 shipped
   `mask: …; mask-composite: exclude; -webkit-mask: …; -webkit-mask-composite: xor`.
   LightningCSS (Turbopack/Next 16, Vite 8) hoists the composite longhands in
   front of the `mask` shorthands and drops the standard one, so the shorthand
   reset the composite to `add` and the rim gradient painted over the whole
   surface in consumer builds.

   This runs the rule as shipped (source -> the build's esbuild lowering ->
   LightningCSS, with an old and a modern target set) and resolves the
   declarations of the compiled rule in cascade order. */
import { beforeAll, describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import postcss, { type Rule } from 'postcss';
import { lowerCss } from '../../scripts/build/lib/css.mjs';
import { ROOT } from '../../scripts/build/lib/graph.mjs';

/* LightningCSS is not a direct dependency: use the copy the Tailwind bridge
   tooling (@tailwindcss/node, a devDependency) resolves. */
const rootRequire = createRequire(join(ROOT, 'noop.cjs'));
const { transform } = createRequire(rootRequire.resolve('@tailwindcss/node'))('lightningcss') as {
  transform: (o: { filename: string; code: Uint8Array; minify?: boolean; targets?: Record<string, number> }) => { code: Uint8Array };
};

const SOURCE = 'src/material/css/material.css';
const version = (major: number, minor = 0) => (major << 16) | (minor << 8);
const TARGETS: Array<[string, Record<string, number> | undefined]> = [
  ['old (Chrome 111, Safari 16.4, Firefox 111)', { chrome: version(111), safari: version(16, 4), firefox: version(111) }],
  ['modern (Chrome 123, Safari 17.5, Firefox 120)', { chrome: version(123), safari: version(17, 5), firefox: version(120) }],
  ['none', undefined],
];
const CASES = TARGETS.flatMap(([label, targets]) => [false, true].map((minify) => [label, minify, targets] as const));

/** The rim declaration block of 5.0.2, kept to prove the check below fails on it. */
const LAYER = 'linear-gradient(black 0 0)';
const RIM_5_0_2 = [
  `mask: ${LAYER} content-box, ${LAYER};`,
  'mask-composite: exclude;',
  `-webkit-mask: ${LAYER} content-box, ${LAYER};`,
  '-webkit-mask-composite: xor;',
].join('\n    ');

const isRim = (r: Rule) =>
  /^:where\(\[data-ag-surface\]\):{1,2}after$/.test(r.selector.trim()) &&
  r.parent?.type === 'atrule' && (r.parent as postcss.AtRule).name === 'layer';

/** Rim rules that carry mask declarations, in source order. */
const rimRules = (css: string): Rule[] => {
  const out: Rule[] = [];
  postcss.parse(css).walkRules((r) => {
    if (isRim(r) && r.some((n) => n.type === 'decl' && /mask/.test(n.prop))) out.push(r);
  });
  return out;
};

const splitLayers = (value: string) => value.split(/,(?![^(]*\))/).map((l) => l.trim());
const OPERATORS = ['add', 'subtract', 'intersect', 'exclude'];
const WEBKIT_TO_STANDARD: Record<string, string> = { xor: 'exclude', 'source-over': 'add', 'source-in': 'intersect', 'source-out': 'subtract' };
const standard = (op: string) => WEBKIT_TO_STANDARD[op] ?? op;
const repeat = (ops: string[], n: number) => Array.from({ length: n }, (_, i) => ops[i % ops.length]!);

/** Cascade the mask declarations of the rim rules the way an engine does.
 *  `prefixedOnly: false` — a current engine: `-webkit-mask*` are aliases of the
 *  standard properties, and a shorthand resets the composite to its own
 *  per-layer operator (`add` when the layer names none).
 *  `prefixedOnly: true` — an engine without the unprefixed properties: it drops
 *  them and reads the `-webkit-` pair alone. */
function computedComposite(css: string, { prefixedOnly = false } = {}): string[] | null {
  let layers = 0;
  let composite: string[] | null = null;
  for (const rule of rimRules(css)) {
    rule.walkDecls((d) => {
      const prefixed = d.prop.startsWith('-webkit-');
      if (prefixedOnly && !prefixed) return;
      const prop = d.prop.replace(/^-webkit-/, '');
      if (prop === 'mask') {
        const parts = splitLayers(d.value);
        layers = parts.length;
        composite = parts.map((p) => OPERATORS.find((op) => new RegExp(`(^|\\s)${op}(\\s|$)`).test(p)) ?? 'add');
      } else if (prop === 'mask-image') {
        layers = splitLayers(d.value).length;
      } else if (prop === 'mask-composite') {
        composite = splitLayers(d.value).map(standard);
      }
    });
  }
  return composite && layers ? repeat(composite, layers) : composite;
}

describe('rim mask composite survives LightningCSS', () => {
  let source: string;
  let shipped: string;
  let shipped502: string;

  beforeAll(async () => {
    source = readFileSync(join(ROOT, SOURCE), 'utf8');
    shipped = await lowerCss(source);
    // the same file with the rim declarations as 5.0.2 shipped them
    const rule = rimRules(source);
    expect(rule).toHaveLength(1);
    const root = postcss.parse(source);
    root.walkRules((r) => {
      if (!isRim(r) || !r.some((n) => n.type === 'decl' && /mask/.test(n.prop))) return;
      r.walkDecls(/mask/, (d) => void d.remove());
      r.append(postcss.parse(RIM_5_0_2).nodes);
    });
    shipped502 = await lowerCss(root.toString());
  });

  it('the source rim rule has two mask layers and resolves to exclude uncompiled', () => {
    expect(computedComposite(source)).toEqual(['exclude', 'exclude']);
    expect(computedComposite(shipped)).toEqual(['exclude', 'exclude']);
  });

  it('an engine without the unprefixed mask shorthand still reads -webkit-mask-composite: xor', () => {
    expect(computedComposite(source, { prefixedOnly: true })).toEqual(['exclude', 'exclude']);
    expect(computedComposite(shipped, { prefixedOnly: true })).toEqual(['exclude', 'exclude']);
  });

  it.each(CASES)('targets %s, minify %s: the compiled rim rule still resolves to exclude', (_label, minify, targets) => {
    const compiled = Buffer.from(transform({ filename: 'styles.css', code: Buffer.from(shipped), minify, targets }).code).toString();
    expect(rimRules(compiled).length).toBeGreaterThan(0);
    expect(computedComposite(compiled)).toEqual(['exclude', 'exclude']);
    // when the compiler keeps the -webkit- shorthand, an older WebKit must end on xor too
    const keepsPrefixedShorthand = rimRules(compiled).some((r) => r.some((n) => n.type === 'decl' && n.prop === '-webkit-mask'));
    if (keepsPrefixedShorthand) expect(computedComposite(compiled, { prefixedOnly: true })?.[0]).toBe('exclude');
  });

  it.each(CASES)('targets %s, minify %s: the 5.0.2 declaration order loses the composite (this check detects it)', (_label, minify, targets) => {
    expect(computedComposite(shipped502)).toEqual(['exclude', 'exclude']); // fine until a consumer compiles it
    const compiled = Buffer.from(transform({ filename: 'styles.css', code: Buffer.from(shipped502), minify, targets }).code).toString();
    expect(computedComposite(compiled)).toEqual(['add', 'add']);
  });
});
