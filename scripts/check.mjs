import { readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const roots = ['src', 'api', 'scripts', 'tests', 'supabase/functions'];
const skip = new Set(['node_modules']);

function collect(dir) {
  return readdirSync(dir).flatMap(name => {
    if (skip.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return collect(path);
    return /\.(js|mjs)$/.test(name) ? [path] : [];
  });
}

const files = roots.flatMap(dir => collect(join(root, dir))).sort();
const failed = files.filter(file => spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' }).status !== 0);
if (failed.length) {
  console.error(`Sintaxis inválida en ${failed.length} archivo(s).`);
  process.exit(1);
}
console.log(`Sintaxis correcta en ${files.length} archivos.`);
