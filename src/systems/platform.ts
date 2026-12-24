/**
 * Unified Multi-Portal SDK Adapter for HTML5 gaming platforms:
 * - Poki.com (`window.PokiSDK`)
 * - CrazyGames (`window.CrazyGames.SDK` v3)
 * - JioGames (`window.JioGames` / `window.JioSDK`)
 * - Offline / Standalone / Basic Launch (`ADS_ENABLED = false`)
 *
 * Strictly enforces Poki & JioGames QA constraints:
 * - Deduped `gameplayStart()` / `gameplayStop()` alternation (never fires twice consecutively)
 * - Fires `loadingFinished()` once when gameplay is ready
 * - Mutes audio & locks game inputs cleanly during `commercialBreak` / `rewardedBreak` without mutating user mute state
 * - Ad-blocker & offline resilient (`try/catch`, safe fallbacks, zero uncaught promise rejections)
 * - Safe `localStorage` access in Incognito / third-party cookie restricted iframes
 */

export const ADS_ENABLED = false;

export interface ToolInventory {
  shake: number;
  laser: number;
}

export interface UpgradeLevels {
  battery: number;
  preview: number;
  startTools: number;
  dampener: number;
}

export interface RunRecord {
  score: number;
  titans: number;
  timeMs: number;
  maxCombo: number;
  mode: 'campaign' | 'daily';
}

export interface DailyBest {
  date: string;
  score: number;
}

export interface SaveData {
  version: number;
  highScore: number;
  scrap: number;
  titansWoken: number;
  bestCombo: number;
  bestWinTimeMs: number | null;
  tools: ToolInventory;
  upgrades: UpgradeLevels;
  muted: boolean;
  tutorialDone: boolean;
  achievements: string[];
  unlockedThemes: string[];
  selectedTheme: string;
  showTierNumbers: boolean;
  runHistory: RunRecord[];
  dailyBest: DailyBest | null;
}

interface PokiSDKGlobal {
  init?: () => Promise<void>;
  gameLoadingFinished?: () => void;
  gameplayStart?: () => void;
  gameplayStop?: () => void;
  commercialBreak?: (onStart?: () => void) => Promise<void>;
  rewardedBreak?: (onStart?: () => void) => Promise<boolean>;
}

interface JioGamesGlobal {
  postScore?: (score: number, cb?: (res: unknown) => void) => void;
  cacheAd?: (adType: string, cb?: (res: unknown) => void) => void;
  showAd?: (
    adType: string,
    handlers?: {
      onAdClosed?: (data?: { isRewarded?: boolean; completed?: boolean }) => void;
      onAdFailed?: () => void;
    }
  ) => void;
}

interface CrazyGamesSDKGlobal {
  init?: () => Promise<void>;
  data?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
  };
  game?: {
    settings?: {
      muteAudio?: boolean;
    };
    addSettingsChangeListener?: (cb: (settings: { muteAudio?: boolean }) => void) => void;
    loadingStart?: () => void;
    loadingStop?: () => void;
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
  };
  ad?: {
    requestAd?: (
      type: 'midgame' | 'rewarded',
      callbacks?: {
        adStarted?: () => void;
        adFinished?: () => void;
        adError?: (error?: unknown) => void;
      }
    ) => void;
  };
}

interface PortalWindow extends Window {
  __PORTAL_NO_ADS__?: boolean;
  PokiSDK?: PokiSDKGlobal;
  JioGames?: JioGamesGlobal;
  JioSDK?: JioGamesGlobal;
  CrazyGames?: {
    SDK?: CrazyGamesSDKGlobal;
  };
}

export type PortalBackend = 'poki' | 'crazygames' | 'jiogames' | 'standalone';

export interface PlatformAdapter {
  readonly backend: PortalBackend;
  readonly adsEnabled: boolean;
  readonly isAdPlaying: boolean;
  readonly isPlatformMuted: boolean;
  registerAdHooks(onAdStart: () => void, onAdEnd: () => void): void;
  registerMuteHook(onMuteChange: (muted: boolean) => void): void;
  registerCloudDataHook(onCloudLoad: (data: SaveData) => void): void;
  celebrate(): void;
  loadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  midgame(): Promise<void>;
  rewarded(placement: string): Promise<boolean>;
  postScore(score: number): void;
  cacheAd(adType?: 'interstitial' | 'rewarded'): void;
  save(data: SaveData): void;
  load(): SaveData;
}

const STORAGE_KEY = 'scrap_titan_save_v1';

export function createDefaultSaveData(): SaveData {
  return {
    version: 1,
    highScore: 0,
    scrap: 0,
    titansWoken: 0,
    bestCombo: 1,
    bestWinTimeMs: null,
    tools: {
      shake: 2,
      laser: 1,
    },
    upgrades: {
      battery: 0,
      preview: 0,
      startTools: 0,
      dampener: 0,
    },
    muted: false,
    tutorialDone: false,
    achievements: [],
    unlockedThemes: ['foundry'],
    selectedTheme: 'foundry',
    showTierNumbers: false,
    runHistory: [],
    dailyBest: null,
  };
}

function clampNonNegativeInt(value: unknown, fallback: number, max = 999_999_999): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function sanitizeSaveData(raw: unknown): SaveData {
  const defaults = createDefaultSaveData();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const obj = raw as Record<string, unknown>;
  const toolsObj = (obj.tools && typeof obj.tools === 'object'
    ? obj.tools
    : {}) as Record<string, unknown>;
  const upgObj = (obj.upgrades && typeof obj.upgrades === 'object'
    ? obj.upgrades
    : {}) as Record<string, unknown>;

  const rawAch = Array.isArray(obj.achievements) ? obj.achievements : [];
  const achievements = rawAch.filter((v): v is string => typeof v === 'string').slice(0, 64);

  const rawThemes = Array.isArray(obj.unlockedThemes) ? obj.unlockedThemes : [];
  const validThemes = new Set(
    rawThemes.filter((v): v is string => typeof v === 'string').slice(0, 16)
  );
  validThemes.add('foundry');
  const unlockedThemes = Array.from(validThemes);
  const selectedTheme =
    typeof obj.selectedTheme === 'string' && validThemes.has(obj.selectedTheme)
      ? obj.selectedTheme
      : 'foundry';

  const rawHist = Array.isArray(obj.runHistory) ? obj.runHistory : [];
  const runHistory: RunRecord[] = [];
  for (const item of rawHist) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    runHistory.push({
      score: clampNonNegativeInt(r.score, 0),
      titans: clampNonNegativeInt(r.titans, 0, 999),
      timeMs: clampNonNegativeInt(r.timeMs, 0),
      maxCombo: Math.max(1, clampNonNegativeInt(r.maxCombo, 1, 999)),
      mode: r.mode === 'daily' ? 'daily' : 'campaign',
    });
    if (runHistory.length >= 5) break;
  }

  let dailyBest: DailyBest | null = null;
  if (obj.dailyBest && typeof obj.dailyBest === 'object' && !Array.isArray(obj.dailyBest)) {
    const db = obj.dailyBest as Record<string, unknown>;
    if (typeof db.date === 'string' && /^\d{8}$/.test(db.date)) {
      dailyBest = {
        date: db.date,
        score: clampNonNegativeInt(db.score, 0),
      };
    }
  }

  return {
    version: 1,
    highScore: clampNonNegativeInt(obj.highScore, defaults.highScore),
    scrap: clampNonNegativeInt(obj.scrap, defaults.scrap),
    titansWoken: clampNonNegativeInt(obj.titansWoken, defaults.titansWoken),
    bestCombo: Math.max(1, clampNonNegativeInt(obj.bestCombo, defaults.bestCombo, 999)),
    bestWinTimeMs:
      typeof obj.bestWinTimeMs === 'number' &&
      Number.isFinite(obj.bestWinTimeMs) &&
      obj.bestWinTimeMs > 0
        ? Math.floor(obj.bestWinTimeMs)
        : null,
    tools: {
      shake: clampNonNegativeInt(toolsObj.shake, defaults.tools.shake, 999),
      laser: clampNonNegativeInt(toolsObj.laser, defaults.tools.laser, 999),
    },
    upgrades: {
      battery: clampNonNegativeInt(upgObj.battery, defaults.upgrades.battery, 5),
      preview: clampNonNegativeInt(upgObj.preview, defaults.upgrades.preview, 3),
      startTools: clampNonNegativeInt(upgObj.startTools, defaults.upgrades.startTools, 4),
      dampener: clampNonNegativeInt(upgObj.dampener, defaults.upgrades.dampener, 5),
    },
    muted: typeof obj.muted === 'boolean' ? obj.muted : defaults.muted,
    tutorialDone:
      typeof obj.tutorialDone === 'boolean' ? obj.tutorialDone : defaults.tutorialDone,
    achievements,
    unlockedThemes,
    selectedTheme,
    showTierNumbers:
      typeof obj.showTierNumbers === 'boolean'
        ? obj.showTierNumbers
        : defaults.showTierNumbers,
    runHistory,
    dailyBest,
  };
}

class MultiPortalAdapter implements PlatformAdapter {
  private isGameplayActive = false;
  private hasSignaledLoaded = false;
  private crazySdkReady = false;
  private adPlaying = false;
  private platformMuted = false;
  private onAdStartHook: (() => void) | null = null;
  private onAdEndHook: (() => void) | null = null;
  private onMuteHook: ((muted: boolean) => void) | null = null;
  private onCloudDataHook: ((data: SaveData) => void) | null = null;
  private pendingCloudData: SaveData | null = null;

  constructor() {
    this.detectInitialQueryMute();
    this.initDetectedSdk();
  }

  private detectInitialQueryMute(): void {
    try {
      if (typeof window !== 'undefined' && window.location?.search) {
        const params = new URLSearchParams(window.location.search);
        if (params.get('muteAudio') === 'true') {
          this.platformMuted = true;
        }
      }
    } catch {
      // Ignore query parsing errors.
    }
  }

  private get win(): PortalWindow | null {
    return typeof window !== 'undefined' ? (window as PortalWindow) : null;
  }

  get backend(): PortalBackend {
    const w = this.win;
    if (w?.PokiSDK) return 'poki';
    if (w?.CrazyGames?.SDK) return 'crazygames';
    if (w?.JioGames || w?.JioSDK) return 'jiogames';
    return 'standalone';
  }

  get adsEnabled(): boolean {
    if (this.win?.__PORTAL_NO_ADS__) return false;
    return ADS_ENABLED || this.backend !== 'standalone';
  }

  get isAdPlaying(): boolean {
    return this.adPlaying;
  }

  get isPlatformMuted(): boolean {
    return this.platformMuted;
  }

  private initDetectedSdk(): void {
    const w = this.win;
    if (!w) return;
    try {
      if (w.PokiSDK?.init) {
        void w.PokiSDK.init().catch(() => {
          // Ad-blocker or standalone preview: keep game running smoothly.
        });
      }
      if (w.CrazyGames?.SDK?.init) {
        void w.CrazyGames.SDK.init()
          .then(() => {
            this.crazySdkReady = true;
            w.CrazyGames?.SDK?.game?.loadingStart?.();
            if (this.hasSignaledLoaded) {
              w.CrazyGames?.SDK?.game?.loadingStop?.();
            }
            const mute = Boolean(w.CrazyGames?.SDK?.game?.settings?.muteAudio);
            if (mute !== this.platformMuted) {
              this.platformMuted = mute;
              this.onMuteHook?.(mute);
            }
            w.CrazyGames?.SDK?.game?.addSettingsChangeListener?.((settings) => {
              const nextMute = Boolean(settings?.muteAudio);
              this.platformMuted = nextMute;
              this.onMuteHook?.(nextMute);
            });
            try {
              const cgRaw = w.CrazyGames?.SDK?.data?.getItem?.(STORAGE_KEY);
              if (cgRaw) {
                const cloudSave = sanitizeSaveData(JSON.parse(cgRaw));
                if (this.onCloudDataHook) {
                  this.onCloudDataHook(cloudSave);
                } else {
                  this.pendingCloudData = cloudSave;
                }
              }
            } catch {
              // Ignore if Data Module is disabled in portal settings.
            }
          })
          .catch(() => {
            // Ad-blocker or Basic Launch: keep game running smoothly.
          });
      }
      if (w.JioGames || w.JioSDK) {
        this.cacheAd('interstitial');
        this.cacheAd('rewarded');
      }
    } catch {
      // Never block boot if portal SDK init fails.
    }
  }

  registerAdHooks(onAdStart: () => void, onAdEnd: () => void): void {
    this.onAdStartHook = onAdStart;
    this.onAdEndHook = onAdEnd;
  }

  registerMuteHook(onMuteChange: (muted: boolean) => void): void {
    this.onMuteHook = onMuteChange;
    if (this.platformMuted) {
      onMuteChange(true);
    }
  }

  registerCloudDataHook(onCloudLoad: (data: SaveData) => void): void {
    this.onCloudDataHook = onCloudLoad;
    if (this.pendingCloudData) {
      const pending = this.pendingCloudData;
      this.pendingCloudData = null;
      onCloudLoad(pending);
    }
  }

  celebrate(): void {
    try {
      this.win?.CrazyGames?.SDK?.game?.happytime?.();
    } catch {
      // Ignore if SDK unavailable.
    }
  }

  loadingFinished(): void {
    if (this.hasSignaledLoaded) return;
    this.hasSignaledLoaded = true;
    try {
      this.win?.PokiSDK?.gameLoadingFinished?.();
      if (this.crazySdkReady) {
        this.win?.CrazyGames?.SDK?.game?.loadingStop?.();
      }
    } catch {
      // Ignore portal reporting failure.
    }
  }

  gameplayStart(): void {
    if (this.adPlaying || this.isGameplayActive) return;
    this.isGameplayActive = true;
    try {
      this.win?.PokiSDK?.gameplayStart?.();
      this.win?.CrazyGames?.SDK?.game?.gameplayStart?.();
    } catch {
      // Ignore if SDK blocked.
    }
  }

  gameplayStop(): void {
    if (!this.isGameplayActive) return;
    this.isGameplayActive = false;
    try {
      this.win?.PokiSDK?.gameplayStop?.();
      this.win?.CrazyGames?.SDK?.game?.gameplayStop?.();
    } catch {
      // Ignore if SDK blocked.
    }
  }

  private beginAd(): void {
    if (this.adPlaying) return;
    this.gameplayStop();
    this.adPlaying = true;
    try {
      this.onAdStartHook?.();
    } catch {
      // Ignore hook errors.
    }
  }

  private endAd(): void {
    if (!this.adPlaying) return;
    this.adPlaying = false;
    try {
      this.onAdEndHook?.();
    } catch {
      // Ignore hook errors.
    }
  }

  async midgame(): Promise<void> {
    if (!this.adsEnabled || this.adPlaying) return;
    const poki = this.win?.PokiSDK;
    const crazy = this.win?.CrazyGames?.SDK?.ad;
    const jio = this.win?.JioGames ?? this.win?.JioSDK;

    if (poki?.commercialBreak) {
      this.beginAd();
      try {
        await Promise.race([
          poki.commercialBreak(() => this.onAdStartHook?.()),
          new Promise<void>((resolve) => setTimeout(resolve, 12000)),
        ]);
      } catch {
        // Ad-blocker or network timeout: continue gracefully.
      } finally {
        this.endAd();
      }
      return;
    }

    if (crazy?.requestAd) {
      this.beginAd();
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          this.endAd();
          resolve();
        };
        const guard = setTimeout(finish, 12000);
        try {
          crazy.requestAd?.('midgame', {
            adStarted: () => this.onAdStartHook?.(),
            adFinished: () => {
              clearTimeout(guard);
              finish();
            },
            adError: () => {
              clearTimeout(guard);
              finish();
            },
          });
        } catch {
          clearTimeout(guard);
          finish();
        }
      });
      return;
    }

    if (jio?.showAd) {
      this.beginAd();
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          this.endAd();
          this.cacheAd('interstitial');
          resolve();
        };
        const guard = setTimeout(finish, 12000);
        try {
          jio.showAd?.('interstitial', {
            onAdClosed: () => {
              clearTimeout(guard);
              finish();
            },
            onAdFailed: () => {
              clearTimeout(guard);
              finish();
            },
          });
        } catch {
          clearTimeout(guard);
          finish();
        }
      });
    }
  }

  async rewarded(_placement: string): Promise<boolean> {
    if (!this.adsEnabled || this.adPlaying) return false;
    const poki = this.win?.PokiSDK;
    const crazy = this.win?.CrazyGames?.SDK?.ad;
    const jio = this.win?.JioGames ?? this.win?.JioSDK;

    if (poki?.rewardedBreak) {
      this.beginAd();
      try {
        const ok = await Promise.race([
          poki.rewardedBreak(() => this.onAdStartHook?.()),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20000)),
        ]);
        return Boolean(ok);
      } catch {
        return false;
      } finally {
        this.endAd();
      }
    }

    if (crazy?.requestAd) {
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        let done = false;
        const finish = (granted: boolean): void => {
          if (done) return;
          done = true;
          this.endAd();
          resolve(granted);
        };
        const guard = setTimeout(() => finish(false), 20000);
        try {
          crazy.requestAd?.('rewarded', {
            adStarted: () => this.onAdStartHook?.(),
            adFinished: () => {
              clearTimeout(guard);
              finish(true);
            },
            adError: () => {
              clearTimeout(guard);
              finish(false);
            },
          });
        } catch {
          clearTimeout(guard);
          finish(false);
        }
      });
    }

    if (jio?.showAd) {
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        let done = false;
        const finish = (granted: boolean): void => {
          if (done) return;
          done = true;
          this.endAd();
          this.cacheAd('rewarded');
          resolve(granted);
        };
        const guard = setTimeout(() => finish(false), 20000);
        try {
          jio.showAd?.('rewarded', {
            onAdClosed: (data) => {
              clearTimeout(guard);
              finish(Boolean(data?.isRewarded ?? data?.completed ?? true));
            },
            onAdFailed: () => {
              clearTimeout(guard);
              finish(false);
            },
          });
        } catch {
          clearTimeout(guard);
          finish(false);
        }
      });
    }

    return false;
  }

  postScore(score: number): void {
    const clean = Math.max(0, Math.floor(score));
    try {
      const jio = this.win?.JioGames ?? this.win?.JioSDK;
      jio?.postScore?.(clean);
    } catch {
      // Ignore portal leaderboard error.
    }
  }

  cacheAd(adType: 'interstitial' | 'rewarded' = 'interstitial'): void {
    try {
      const jio = this.win?.JioGames ?? this.win?.JioSDK;
      jio?.cacheAd?.(adType);
    } catch {
      // Ignore cache failure.
    }
  }

  save(data: SaveData): void {
    const sanitized = sanitizeSaveData(data);
    const payload = JSON.stringify(sanitized);
    try {
      window.localStorage.setItem(STORAGE_KEY, payload);
    } catch {
      // Ignore storage errors inside restricted iframes or private/incognito mode.
    }
    try {
      this.win?.CrazyGames?.SDK?.data?.setItem?.(STORAGE_KEY, payload);
    } catch {
      // Ignore if CrazyGames Data Module is disabled or unavailable locally.
    }
  }

  load(): SaveData {
    try {
      const cgRaw = this.win?.CrazyGames?.SDK?.data?.getItem?.(STORAGE_KEY);
      if (cgRaw) {
        return sanitizeSaveData(JSON.parse(cgRaw));
      }
    } catch {
      // Ignore CrazyGames Data Module errors before init or when disabled.
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultSaveData();
      const parsed: unknown = JSON.parse(raw);
      return sanitizeSaveData(parsed);
    } catch {
      return createDefaultSaveData();
    }
  }
}

export const platform: PlatformAdapter = new MultiPortalAdapter();
