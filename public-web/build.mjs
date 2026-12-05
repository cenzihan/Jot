import { mkdir, readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const paths = {};
async function collect(directory, prefix) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, item.name);
    const route = prefix + '/' + item.name;
    if (item.isDirectory() && item.name !== 'fonts') await collect(file, route);
    else if (item.isFile() && !item.name.endsWith('.txt')) {
      const raw = await readFile(file);
      paths[route] = item.name === 'journal.css'
        ? Buffer.from(raw.toString().replace(/@font-face\{[^}]*\}/g, '')).toString('base64')
        : raw.toString('base64');
    }
  }
}
await collect('ui', '');
for (const file of [
  'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js',
  'node_modules/dompurify/dist/purify.min.js',
]) paths['/' + file] = (await readFile(file)).toString('base64');
await mkdir('dist/server', { recursive: true });
await build({
  entryPoints: ['worker.mjs'], bundle: true, format: 'esm', target: 'es2022',
  platform: 'browser', minify: true, outfile: 'dist/server/index.js',
  inject: [resolve('worker-buffer.mjs')],
  plugins: [{
    name: 'review-worker-assets',
    setup(build) {
      build.onResolve({ filter: /^review:assets$/ }, () => ({ path: 'assets', namespace: 'review' }));
      build.onResolve({ filter: /^node:(fs|fs\/promises|path|crypto|child_process)$/ }, args => ({
        path: args.path.slice(5), namespace: 'review',
      }));
      build.onLoad({ filter: /.*/, namespace: 'review' }, args => {
        const modules = {
          assets: 'export default ' + JSON.stringify(paths) + ';',
          crypto: 'import sha from "js-sha256"; export const randomUUID = () => crypto.randomUUID(); export const createHash = () => {const s=sha.create();const api={update(v){s.update(v);return api;},digest(){return s.hex();}};return api;};',
          fs: 'export function mkdirSync(){}; export function existsSync(){return false;};',
          'fs/promises': 'export default {};',
          path: 'export const join=(...p)=>p.join("/"); export const extname=(s)=>{const m=String(s).match(/\\.[^.\\/\\\\]+$/u);return m?m[0]:"";};',
          child_process: 'export function spawn(){throw new Error("not available in hosted demos");}',
        };
        return { contents: modules[args.path], loader: 'js', resolveDir: process.cwd() };
      });
    },
  }],
});
