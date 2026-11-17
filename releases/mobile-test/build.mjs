import { cp, mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [sourceArg, outputArg] = process.argv.slice(2);
if (!sourceArg || !path.isAbsolute(outputArg || '')) {
  throw Error('Usage: node build.mjs <game source with installed Vite> <absolute mobile-test output>');
}
const source = await realpath(sourceArg);
const output = path.resolve(outputArg);
if (path.basename(output) !== 'mobile-test' || output.startsWith(source + path.sep)) {
  throw Error('Build into a separate mobile-test output directory');
}
const release = path.dirname(fileURLToPath(import.meta.url));
const media = path.join(release, 'media');
const route = '/desna-rpg/mobile-test/';
const beta2 = '/desna-rpg/beta2/';
const beta3 = '/desna-rpg/beta3/';
const mapped = JSON.parse(await readFile(path.join(media, 'asset-map.json'), 'utf8'));
for (const file of Object.values(mapped)) {
  if (path.basename(file) !== file || !(await stat(path.join(media, file))).isFile()) {
    throw Error('Missing mobile media: ' + file);
  }
}

const virtual = 'virtual:desna-mobile-assets';
const assetModule = `
  const files = ${JSON.stringify(mapped)};
  export function mobileAsset(file) {
    if (files[file]) return ${JSON.stringify(route + 'media/')} + files[file];
    const base = file.startsWith('scenes/beta3/') ? ${JSON.stringify(beta3)} : ${JSON.stringify(beta2)};
    return base + 'assets/' + file;
  }
`;
function change(text, before, after) {
  if (!text.includes(before)) throw Error('Game asset accessor changed: ' + before);
  return text.replaceAll(before, after);
}

// Compile only the episode entry. The shared game still describes art by its
// original filename; mobile substitutions cover the loader and renderer alike.
const mobileAssets = {
  name: 'desna-mobile-media',
  enforce: 'pre',
  resolveId(id) { if (id === virtual) return '\0' + virtual; },
  load(id) { if (id === '\0' + virtual) return assetModule; },
  transform(code, id) {
    const sourceDir = path.join(source, 'src') + path.sep;
    if (!id.startsWith(sourceDir) || !id.endsWith('.js')) return;
    const file = path.relative(sourceDir, id);
    let result = code;
    if (file === 'scene-visuals.js') {
      result = change(result, 'file => `${A}${file}`', 'mobileAsset');
      result = change(result, '${A}${background}', '${sceneAsset(background)}');
      result = change(result, '${A}battle/hero-v1.png', "${sceneAsset('battle/hero-v1.png')}");
      result = change(result, '${A}map-sprites/${character}-idle-v1.png', '${sceneAsset(`map-sprites/${character}-idle-v1.png`)}');
    } else if (file === 'scene-map-sprites.js') {
      result = change(result, 'fetch(root + file,', 'fetch(mobileAsset(file),');
      result = change(result, 'loadImage(root+config.file)', 'loadImage(mobileAsset(config.file))');
    } else if (file === 'audio.js') {
      result = change(result, 'fetch(`${base}assets/${file}`,', 'fetch(mobileAsset(file),');
    } else if (file === 'vn-motion.js') {
      // Only standard map effects play in this slice; the TV quiz is a later chapter.
      result = change(result, 'if (cueTemplates.has(name)) continue;', "if (name === 'quiz-loss' || cueTemplates.has(name)) continue;");
    }
    result = result.replace(/import\.meta\.env(?:\?\.|\.)BASE_URL/g, JSON.stringify(beta2));
    if (result.includes('mobileAsset')) result = `import {mobileAsset} from '${virtual}';\n` + result;
    return result === code ? undefined : { code: result, map: null };
  },
};

const { build } = await import(pathToFileURL(path.join(source, 'node_modules/vite/dist/node/index.js')));
await mkdir(output, {recursive: true});
await build({
  configFile: false,
  root: path.join(source, 'mobile-test'),
  publicDir: path.join(source, 'public'),
  base: route,
  plugins: [mobileAssets],
  build: {
    outDir: output, emptyOutDir: true, copyPublicDir: false,
  },
  experimental: {
    renderBuiltUrl(filename, {type}) {
      if (type !== 'public') return;
      const file = filename.startsWith('assets/') ? filename.slice('assets/'.length) : undefined;
      if (file && mapped[file]) return route + 'media/' + mapped[file];
      return beta2 + filename;
    },
  },
});
for (const file of new Set(Object.values(mapped))) {
  await mkdir(path.join(output, 'media'), {recursive: true});
  await cp(path.join(media, file), path.join(output, 'media', file));
}
if (!(await readdir(output)).includes('index.html')) throw Error('Missing mobile episode entry');
