import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * Multi-portal release packager for Scrap Titan:
 * Builds clean root-level ZIPs and extracted folders from `dist/` for:
 * - Playgama (`scrap-titan-playgama.zip` + `playgama-bridge-config.json`)
 * - YouTube Playables (`scrap-titan-youtube.zip`)
 * - Yandex Games (`scrap-titan-yandex.zip`)
 * - Poki.com (`scrap-titan-poki.zip`)
 * - CrazyGames Basic Launch (`scrap-titan-crazygames-basic.zip`) & Full Launch (`scrap-titan-crazygames.zip`)
 * - GamePix (`scrap-titan-gamepix.zip`)
 * - GameDistribution (`scrap-titan-gamedistribution.zip`)
 * - GameMonetize (`scrap-titan-gamemonetize.zip`)
 * - Generic standalone / itch.io / GameFlare / Famobi / JioGames base (`scrap-titan-portal.zip`)
 */

const rootDir = resolve(process.cwd());
const distDir = join(rootDir, 'dist');

if (!existsSync(distDir)) {
  throw new Error('dist/ directory not found; run `npm run build` first.');
}

function packVariant(outDirName, zipName, sdkScriptTag, extraFiles = {}) {
  const targetDir = join(rootDir, outDirName);
  const zipOut = join(rootDir, zipName);

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });
  cpSync(distDir, targetDir, { recursive: true });

  for (const [relPath, contents] of Object.entries(extraFiles)) {
    writeFileSync(join(targetDir, relPath), contents, 'utf8');
  }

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

if (target === 'playgama' || target === 'all') {
  const playgamaConfig = JSON.stringify(
    {
      advertisement: {
        minimumDelayBetweenInterstitial: 60,
        interstitial: {
          disable: false,
          preloadOnStart: 'between_runs',
          placementFallback: 'between_runs',
          placements: [{ id: 'between_runs' }],
        },
        rewarded: {
          preloadOnStart: 'free_shake',
          placementFallback: 'clear_top_third',
          placements: [
            { id: 'free_shake' },
            { id: 'free_laser' },
            { id: 'magnet_boost' },
            { id: 'clear_top_third' },
            { id: 'bonus_scrap' },
          ],
        },
      },
    },
    null,
    2
  );
  packVariant(
    'dist-playgama',
    'scrap-titan-playgama.zip',
    '    <script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>',
    { 'playgama-bridge-config.json': playgamaConfig }
  );
}

if (target === 'youtube' || target === 'all') {
  packVariant(
    'dist-youtube',
    'scrap-titan-youtube.zip',
    '    <script>window.__PORTAL_NO_ADS__ = true;</script>\n    <script src="https://www.youtube.com/game_api/v1"></script>'
  );
}

if (target === 'yandex' || target === 'all') {
  packVariant(
    'dist-yandex',
    'scrap-titan-yandex.zip',
    '    <script src="https://yandex.ru/games/sdk/v2"></script>'
  );
}

if (target === 'gamepix' || target === 'all') {
  packVariant(
    'dist-gamepix',
    'scrap-titan-gamepix.zip',
    '    <script>window.GamePixConfig = { lifecycle: "manual" };</script>\n    <script src="https://integration.gamepix.com/sdk/v3/gamepix.sdk.js"></script>'
  );
}

if (target === 'gamedistribution' || target === 'all') {
  const gdTag = `    <script>
      window.GD_OPTIONS = {
        gameId: "YOUR_GAMEDISTRIBUTION_GAME_ID",
        onEvent: function(ev) {
          if (ev.name === "SDK_GAME_PAUSE") window.dispatchEvent(new Event("portal_sdk_pause"));
          if (ev.name === "SDK_GAME_START") window.dispatchEvent(new Event("portal_sdk_resume"));
        }
      };
    </script>
    <script src="https://html5.api.gamedistribution.com/libs/gd/api.js"></script>`;
  packVariant('dist-gamedistribution', 'scrap-titan-gamedistribution.zip', gdTag);
}

if (target === 'gamemonetize' || target === 'all') {
  const gmTag = `    <script type="text/javascript">
      window.SDK_OPTIONS = {
        gameId: "az2aa78fjrkacmuu5hdn6wbiigoq32ku",
        onEvent: function(a) {
          switch (a.name) {
            case "SDK_GAME_PAUSE":
              window.dispatchEvent(new Event("portal_sdk_pause"));
              break;
            case "SDK_GAME_START":
              window.dispatchEvent(new Event("portal_sdk_resume"));
              break;
            case "SDK_READY":
              window.dispatchEvent(new Event("portal_sdk_ready"));
              break;
          }
        }
      };
      (function (a, b, c) {
        var d = a.getElementsByTagName(b)[0];
        a.getElementById(c) || (a = a.createElement(b), a.id = c, a.src = "https://api.gamemonetize.com/sdk.js", d.parentNode.insertBefore(a, d));
      })(document, "script", "gamemonetize-sdk");
    </script>`;
  packVariant('dist-gamemonetize', 'scrap-titan-gamemonetize.zip', gmTag);
}

if (target === 'portal' || target === 'all') {
  packVariant('dist-portal', 'scrap-titan-portal.zip', null);
}
