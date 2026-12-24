import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * Packages clean root-level ZIP builds from `dist/` for multiple web portals:
 * - standalone / itch.io / JioGames base / CrazyGames Basic Launch (`scrap-titan-portal.zip`)
 * - Poki.com (`scrap-titan-poki.zip` with `poki-sdk.js`)
 * - CrazyGames Full Launch (`scrap-titan-crazygames.zip` with `crazygames-sdk-v3.js`)
 */

const rootDir = resolve(process.cwd());
const distDir = join(rootDir, 'dist');

if (!existsSync(distDir)) {
  throw new Error('dist/ directory not found; run `npm run build` first.');
}

function packVariant(outDirName, zipName, sdkScriptTag) {
  const targetDir = join(rootDir, outDirName);
  const zipOut = join(rootDir, zipName);

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  cpSync(distDir, targetDir, { recursive: true });

  const indexPath = join(targetDir, 'index.html');
  let html = readFileSync(indexPath, 'utf8');
  html = html.replace(/\s*<!-- Portal Integration:.*?-->/, '');

  if (sdkScriptTag && !html.includes(sdkScriptTag)) {
    if (html.includes('<script type="module"')) {
      html = html.replace('<script type="module"', `${sdkScriptTag}\n    <script type="module"`);
    } else {
      html = html.replace('</head>', `${sdkScriptTag}\n  </head>`);
    }
  }

  writeFileSync(indexPath, html, 'utf8');
  rmSync(zipOut, { force: true });
  execFileSync('zip', ['-r', zipOut, '.'], { cwd: targetDir, stdio: 'inherit' });
}

const target = process.argv[2] ?? 'all';

if (target === 'poki' || target === 'all') {
  packVariant(
    'dist-poki',
    'scrap-titan-poki.zip',
    '    <script src="https://game-cdn.poki.com/scripts/v2/poki-sdk.js"></script>'
  );
}

if (target === 'crazygames' || target === 'all') {
  packVariant(
    'dist-crazygames-basic',
    'scrap-titan-crazygames-basic.zip',
    '    <script>window.__PORTAL_NO_ADS__ = true;</script>\n    <script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>'
  );
  packVariant(
    'dist-crazygames',
    'scrap-titan-crazygames.zip',
    '    <script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>'
  );
}

if (target === 'portal' || target === 'all') {
  packVariant('dist-portal', 'scrap-titan-portal.zip', null);
}
