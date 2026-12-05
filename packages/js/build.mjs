// Roeia Invoice Kit — zero-dependency ESM -> CJS bundle builder.
//
// Bundles src/*.js into dist/index.cjs with a tiny module registry, the
// same pattern as the Roeia Arab Dev Kit build. Source style contract
// (kept deliberately simple so this transform stays exact):
//   - imports are single-line:  import { a, b } from './x.js';
//   - exports are:              export function / export const / export class
//   - index.js re-exports:      export { a, b } from './x.js';
//
// Usage: node build.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const MODULES = ['totals', 'zatca', 'ubl', 'eta', 'html', 'index'];

function transformModule(name, source) {
  const exported = [];
  const lines = source.split('\n').map((line) => {
    const importMatch = line.match(/^import \{([^}]+)\} from '\.\/([a-z]+)\.js';$/);
    if (importMatch) {
      return 'const {' + importMatch[1] + '} = __require(\'' + importMatch[2] + '\');';
    }
    const reexportMatch = line.match(/^export \{([^}]+)\} from '\.\/([a-z]+)\.js';$/);
    if (reexportMatch) {
      const mod = '__mod_' + reexportMatch[2];
      const names = reexportMatch[1].split(',').map((n) => n.trim()).filter(Boolean);
      return (
        'const ' + mod + ' = __require(\'' + reexportMatch[2] + '\');\n' +
        names.map((n) => 'exports.' + n + ' = ' + mod + '.' + n + ';').join('\n')
      );
    }
    const exportMatch = line.match(/^export (function|const|class) ([A-Za-z_$][\w$]*)/);
    if (exportMatch) {
      exported.push(exportMatch[2]);
      return line.replace(/^export /, '');
    }
    if (/^export /.test(line)) {
      throw new Error('build.mjs: unsupported export form in ' + name + '.js: ' + line);
    }
    if (/^import /.test(line)) {
      throw new Error('build.mjs: unsupported import form in ' + name + '.js: ' + line);
    }
    return line;
  });
  for (const name2 of exported) {
    lines.push('exports.' + name2 + ' = ' + name2 + ';');
  }
  return lines.join('\n');
}

const chunks = [
  '"use strict";',
  '// Roeia Invoice Kit — CommonJS build (bundled from src/ by build.mjs).',
  'const __modules = {};',
  'const __cache = {};',
  'function __require(id) {',
  '  if (__cache[id]) return __cache[id].exports;',
  '  const module = { exports: {} };',
  '  __cache[id] = module;',
  '  __modules[id](module, module.exports, __require);',
  '  return module.exports;',
  '}',
];

for (const name of MODULES) {
  const source = readFileSync(join(root, 'src', name + '.js'), 'utf8');
  chunks.push("__modules['" + name + "'] = function (module, exports, __require) {");
  chunks.push(transformModule(name, source));
  chunks.push('};');
}

chunks.push("module.exports = __require('index');");
chunks.push('');

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'index.cjs'), chunks.join('\n'));
console.log('Built dist/index.cjs (' + MODULES.length + ' modules)');
