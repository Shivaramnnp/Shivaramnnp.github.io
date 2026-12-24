import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const distDir = join(rootDir, 'dist');
const pokiDir = join(rootDir, 'dist-poki');
const zipOut = join(rootDir, 'scrap-titan-poki.zip');

if (!existsSync(distDir)) {
  throw new Error('dist/ directory not found; run `npm run build` first.');
}

rmSync(pokiDir, { recursive: true, force: true });
mkdirSync(pokiDir, { recursive: true });
cpSync(distDir, pokiDir, { recursive: true });

const indexPath = join(pokiDir, 'index.html');
let html = readFileSync(indexPath, 'utf8');

const pokiScriptTag = '    <script src="https://game-cdn.poki.com/scripts/v2/poki-sdk.js"></script>';
if (!html.includes('poki-sdk.js')) {
  if (html.includes('<script type="module"')) {
    html = html.replace('<script type="module"', `${pokiScriptTag}\n    <script type="module"`);
  } else {
    html = html.replace('</head>', `${pokiScriptTag}\n  </head>`);
  }
}
html = html.replace(/\s*<!-- Portal Integration:.*?-->/, '');
writeFileSync(indexPath, html, 'utf8');

rmSync(zipOut, { force: true });
execFileSync('zip', ['-r', zipOut, '.'], { cwd: pokiDir, stdio: 'inherit' });
