/**
 * Options esbuild du serveur en un seul fichier CommonJS. Deux dépendances de pdfkit lisent des
 * fichiers à côté de leur code (impossible une fois tout empaqueté) : un plugin les incorpore.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Polices standard de pdfkit : chargées par `createRequire` au moment de l'usage -> `require` statique. */
const STANDARD_FONT_REQUIRE = /require\$1\((['"])\.\/standard-fonts\/(\w+\.cjs)\1\)/g;

const embedDataFiles = {
  name: 'embed-data-files',
  setup(build) {
    build.onLoad({ filter: /pdfkit[\\/]js[\\/]pdfkit\.(js|node\.mjs)$/ }, (args) => ({
      contents: readFileSync(args.path, 'utf8').replace(
        STANDARD_FONT_REQUIRE,
        (_m, _q, file) => `require('./standard-fonts/${file}')`,
      ),
      loader: 'js',
    }));
    // fontkit : table Unicode lue via `new URL('./data.trie', import.meta.url)`.
    build.onLoad({ filter: /unicode-properties[\\/]binaryTrie\.node\.js$/ }, (args) => {
      const data = readFileSync(join(dirname(args.path), 'data.trie')).toString('base64');
      return {
        contents: `export function getBinaryTrie() { return Buffer.from('${data}', 'base64'); }`,
        loader: 'js',
      };
    });
  },
};

/**
 * @param {{ version: string, outfile: string, importMetaUrl?: string }} options
 *   `importMetaUrl` : valeur neutre dans l'exécutable ; l'URL réelle sert aux essais hors SEA.
 */
export function bundleOptions({ version, outfile, importMetaUrl }) {
  return {
    entryPoints: [join(ROOT, 'server', 'src', 'sea-entry.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // Dans l'exécutable, `import.meta.url` vaut l'URL du binaire lui-même, calculée à l'exécution :
    // une URL fixe (`file:///…`) n'est pas un chemin absolu valide sous Windows (pas de lecteur).
    banner: {
      js: "var __gsImportMetaUrl = require('node:url').pathToFileURL(process.execPath).href;",
    },
    define: {
      'import.meta.url': importMetaUrl ? JSON.stringify(importMetaUrl) : '__gsImportMetaUrl',
      'process.env.GS_APP_VERSION': JSON.stringify(version),
    },
    plugins: [embedDataFiles],
    legalComments: 'none',
    logLevel: 'warning',
  };
}
