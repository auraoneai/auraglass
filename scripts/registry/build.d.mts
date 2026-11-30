/* Types for build.mjs. Registry items are authored JSON read from disk, so
   their shape is open-ended (`any`); the build's own report rows are typed. */
export type RegistryItemJson = any;
export interface ReportRow {
  name: string;
  kind: string;
  file: string;
  owner: string | null;
  status: 'pending' | 'invalid' | 'certified' | 'omitted';
  sizeBytes?: number;
  errors?: string[];
  certified?: string;
  reason?: string;
}
export interface BuildReport {
  sha: string | null;
  version: string | null;
  ga: boolean;
  manifest: string | null;
  items: ReportRow[];
  base?: { missingCssVars: string[] };
  /** REQ-PLAT-97: items the render-gate artifact certified for this sha. */
  certification?: { file: string | null; certified: string[] };
  candidate?: boolean;
}
export function stable<T>(value: T): T;
export const emit: (value: unknown) => string;
export function validate(schema: unknown, value: unknown, path?: string): string[];
/** File name (without .json) of the index written beside the published items. */
export const ITEMS_INDEX: 'index';
export function itemsIndex(published: RegistryItemJson[], stamp: { version: string | null; sha: string | null }): {
  $schema: string; name: string; homepage: string; version: string | null; sha: string | null;
  items: Array<{ name: string; type: string; title?: string; description?: string }>;
};
export function readItem(dir: string, id: string, relRoot: string): { id: string; dir: string; file: string; item: RegistryItemJson; files: RegistryItemJson[] };
export function generateBaseTheme(manifestPath?: string | null, options?: { tailwind4?: boolean }): { cssVars: Record<string, Record<string, string>>; css: string; missingCssVars: string[] };
export function build(options?: { root?: string; sha?: string | null; version?: string | null; gaTag?: string | null; manifest?: string | null; write?: boolean; tailwind4?: boolean; candidate?: boolean; certification?: string | Record<string, unknown> | null }): {
  index: { $schema: string; name: string; homepage: string; items: RegistryItemJson[] };
  report: BuildReport;
  published: string[];
  errors: string[];
};
export function main(argv?: string[]): void;
