import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const WEB_ROOT = resolve(__dirname, '..');
const GLOBALS_CSS_PATH = join(WEB_ROOT, 'app/globals.css');
const STYLES_DIR = join(WEB_ROOT, 'app/styles');

const RELATIVE_IMPORT_RE = /^@import\s+['"](\.[^'"]+)['"]\s*;\s*$/gm;

function resolveCssImports(
  entryPath: string,
  visited: Set<string>,
  importedFiles: Set<string>,
): string {
  const canonical = resolve(entryPath);
  if (visited.has(canonical)) {
    throw new Error(`Circular CSS @import detected: ${canonical}`);
  }
  visited.add(canonical);

  const raw = readFileSync(canonical, 'utf8');
  const dir = dirname(canonical);

  const expanded = raw.replace(RELATIVE_IMPORT_RE, (_match, relTarget: string) => {
    const targetPath = resolve(dir, relTarget);
    importedFiles.add(targetPath);
    return resolveCssImports(targetPath, visited, importedFiles);
  });

  visited.delete(canonical);
  return expanded;
}

export function readBundledGlobalsCss(): string {
  return resolveCssImports(GLOBALS_CSS_PATH, new Set(), new Set());
}

export function listGlobalsCssFiles(): string[] {
  const importedFiles = new Set<string>([resolve(GLOBALS_CSS_PATH)]);
  resolveCssImports(GLOBALS_CSS_PATH, new Set(), importedFiles);
  return [...importedFiles].sort();
}

export function listUnimportedStylePartials(): string[] {
  if (!existsSync(STYLES_DIR)) return [];
  const imported = new Set(listGlobalsCssFiles());
  const orphans: string[] = [];
  for (const entry of readdirSync(STYLES_DIR)) {
    if (!entry.endsWith('.css')) continue;
    const fullPath = resolve(STYLES_DIR, entry);
    if (!imported.has(fullPath)) {
      orphans.push(relative(WEB_ROOT, fullPath).replace(/\\/g, '/'));
    }
  }
  return orphans.sort();
}

export function extractCssAtRuleBlock(css: string, atRulePrefix: string): string | null {
  const startIdx = css.indexOf(atRulePrefix);
  if (startIdx < 0) return null;
  const openBrace = css.indexOf('{', startIdx);
  if (openBrace < 0) return null;

  let depth = 1;
  let i = openBrace + 1;
  while (i < css.length && depth > 0) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    i += 1;
  }
  if (depth !== 0) return null;
  return css.slice(startIdx, i);
}
