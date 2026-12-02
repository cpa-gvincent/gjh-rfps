// lib/core.mjs — loads the n8n-portable core/*.js into a sandbox with REGISTRY injected, and exports its functions.
// The same concatenated bundle is what n8n/build.py prepends to every Code node, so local == production logic.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, loadRegistry } from './registry.mjs';
export function coreSource() {
  const dir = path.join(ROOT, 'core');
  return fs.readdirSync(dir).filter((f) => /^\d\d_.*\.js$/.test(f)).sort().map((f) => `// ---- core/${f} ----\n` + fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
}
export const EXPORTS = fs.readFileSync(path.join(ROOT, 'core', '_exports.txt'), 'utf8').trim().split(/\s+/);
export function loadCore(registry = loadRegistry()) {
  const ctx = vm.createContext({ console, Date, Math, JSON, RegExp, Map, Set, Array, Object, String, Number, parseFloat, parseInt, isNaN });
  const code = `const REGISTRY = ${JSON.stringify(registry)};\n${coreSource()}\n;({ ${EXPORTS.join(', ')} })`;
  return vm.runInContext(code, ctx, { filename: 'core-bundle.js' });
}
