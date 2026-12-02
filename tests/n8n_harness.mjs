// Runs Code-node JS from generated n8n/workflows/*.json with mocked n8n globals ($input, $).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/registry.mjs';
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
export function nodeCode(key, nodeName) {
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'n8n/workflows', key + '.json'), 'utf8'));
  const n = wf.nodes.find((x) => x.name === nodeName); if (!n) throw new Error('no node ' + nodeName); return n.parameters.jsCode;
}
export async function runNode(key, nodeName, { input = [], named = {} } = {}) {
  const wrap = (a) => a.map((json) => ({ json }));
  const $ = (n) => { if (!(n in named)) throw new Error('no mock for ' + n); return { all: () => wrap(named[n]) }; };
  const logs = [];
  const fn = new AsyncFunction('$input', '$', 'console', nodeCode(key, nodeName));
  const res = await fn({ all: () => wrap(input) }, $, { log: (...a) => logs.push(a.join(' ')) });
  return { out: (res || []).map((r) => r.json), logs };
}
