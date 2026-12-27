/**
 * Unified Multi-Portal SDK Adapter for HTML5 gaming platforms:
 * - Poki.com (`window.PokiSDK`)
 * - CrazyGames (`window.CrazyGames.SDK` v3 + Data Module + muteAudio)
 * - Playgama (`window.bridge` v2 + Storage + Events)
 * - YouTube Playables (`window.ytgame` v1 + firstFrameReady/gameReady + saveData/loadData + audio/pause)
 * - Yandex Games (`window.YaGames` v2 + LoadingAPI + GameplayAPI + Player Data)
 * - GamePix (`window.GamePix` v3 + manual lifecycle + ads + pause/resume)
 * - GameDistribution (`window.gdsdk`) & GameMonetize (`window.sdk`)
 * - JioGames (`window.JioGames` / `window.JioSDK`)
 * - Offline / Standalone / Basic Launch (`ADS_ENABLED = false`)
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
  lastDailyBonusDate: string | null;
  dailyStreak: number;
}

interface PokiSDKGlobal {
  init?: () => Promise<void>;
  gameLoadingFinished?: () => void;
  gameplayStart?: () => void;
  gameplayStop?: () => void;
  commercialBreak?: (onStart?: () => void) => Promise<void>;
  rewardedBreak?: (onStart?: () => void) => Promise<boolean>;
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

interface PlaygamaBridgeGlobal {
  EVENT_NAME?: {
    INTERSTITIAL_STATE_CHANGED?: string;
    REWARDED_STATE_CHANGED?: string;
    AUDIO_STATE_CHANGED?: string;
    PAUSE_STATE_CHANGED?: string;
  };
  initialize?: () => Promise<void>;
  platform?: {
    sendMessage?: (msg: string) => Promise<void> | void;
    isAudioEnabled?: boolean;
    isPaused?: boolean;
    on?: (eventName: string, cb: (payload: unknown) => void) => void;
  };
  advertisement?: {
    isInterstitialSupported?: boolean;
    isRewardedSupported?: boolean;
    interstitialState?: string;
    rewardedState?: string;
    showInterstitial?: (placement?: string) => Promise<void> | void;
    showRewarded?: (placement?: string) => Promise<void> | void;
    on?: (eventName: string, cb: (state: string) => void) => void;
    off?: (eventName: string, cb: (state: string) => void) => void;
  };
  storage?: {
    get?: (keys: string[]) => Promise<(string | null)[]>;
    set?: (key: string, value: string) => Promise<void>;
  };
  analytics?: {
    send?: (eventName: string, data?: Record<string, string | number | boolean>) => void;
  };
}

interface YandexPlayer {
  getData?: (keys?: string[]) => Promise<Record<string, unknown>>;
  setData?: (data: Record<string, unknown>, flush?: boolean) => Promise<void>;
}

interface YandexSDKInstance {
  features?: {
    LoadingAPI?: { ready?: () => void };
    GameplayAPI?: { start?: () => void; stop?: () => void };
  };
  adv?: {
    showFullscreenAdv?: (opts: {
      callbacks?: {
        onOpen?: () => void;
        onClose?: (wasShown?: boolean) => void;
        onError?: (err?: unknown) => void;
      };
    }) => void;
    showRewardedVideo?: (opts: {
      callbacks?: {
        onOpen?: () => void;
        onRewarded?: () => void;
        onClose?: () => void;
        onError?: (err?: unknown) => void;
      };
    }) => void;
  };
  getPlayer?: (opts?: { scopes?: boolean }) => Promise<YandexPlayer>;
  on?: (eventName: string, cb: () => void) => void;
}

interface YaGamesGlobal {
  init?: () => Promise<YandexSDKInstance>;
}

interface GamePixGlobal {
  events?: {
    on?: (event: string, cb: () => void) => void;
  };
  lifecycle?: {
    loading?: (pct: number) => void;
    loaded?: () => Promise<void> | void;
    gameStart?: () => void;
  };
  ads?: {
    interstitial?: () => Promise<unknown>;
    reward?: () => Promise<boolean>;
  };
}

interface GDSDKGlobal {
  showAd?: (type?: 'rewarded') => Promise<void> | void;
}

interface GMSDKGlobal {
  showBanner?: () => Promise<void> | void;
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

interface YouTubePlayablesGlobal {
  IN_PLAYABLES_ENV?: boolean;
  game?: {
    firstFrameReady?: () => void;
    gameReady?: () => void;
    saveData?: (data: string) => Promise<void>;
    loadData?: () => Promise<string>;
  };
  system?: {
    isAudioEnabled?: () => boolean;
    onAudioEnabledChange?: (cb: (isAudioEnabled: boolean) => void) => () => void;
    onPause?: (cb: () => void) => () => void;
    onResume?: (cb: () => void) => () => void;
  };
  engagement?: {
    sendScore?: (score: { value: number }) => Promise<void>;
  };
}

interface PortalWindow extends Window {
  __PORTAL_NO_ADS__?: boolean;
  PokiSDK?: PokiSDKGlobal;
  CrazyGames?: { SDK?: CrazyGamesSDKGlobal };
  bridge?: PlaygamaBridgeGlobal;
  ytgame?: YouTubePlayablesGlobal;
  YaGames?: YaGamesGlobal;
  GamePix?: GamePixGlobal;
  gdsdk?: GDSDKGlobal;
  sdk?: GMSDKGlobal;
  JioGames?: JioGamesGlobal;
  JioSDK?: JioGamesGlobal;
}

export type PortalBackend =
  | 'poki'
  | 'crazygames'
  | 'playgama'
  | 'youtube'
  | 'yandex'
  | 'gamepix'
  | 'gamedistribution'
  | 'gamemonetize'
  | 'jiogames'
  | 'standalone';

export interface PlatformAdapter {
  readonly backend: PortalBackend;
  readonly adsEnabled: boolean;
  readonly isAdPlaying: boolean;
  readonly isPlatformMuted: boolean;
  registerAdHooks(onAdStart: () => void, onAdEnd: () => void): void;
  registerMuteHook(onMuteChange: (muted: boolean) => void): void;
  registerPauseHook(onPauseChange: (paused: boolean) => void): void;
  registerCloudDataHook(onCloudLoad: (data: SaveData) => void): void;
  celebrate(): void;
  loadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  midgame(): Promise<void>;
  rewarded(placement: string): Promise<boolean>;
  postScore(score: number): void;
  cacheAd(adType?: 'interstitial' | 'rewarded'): void;
  reportPlatformEvent(eventName: string): void;
  trackEvent(eventName: string, data?: Record<string, string | number | boolean>): void;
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
    lastDailyBonusDate: null,
    dailyStreak: 0,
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
    lastDailyBonusDate:
      typeof obj.lastDailyBonusDate === 'string' && /^\d{8}$/.test(obj.lastDailyBonusDate)
        ? obj.lastDailyBonusDate
        : null,
    dailyStreak: clampNonNegativeInt(obj.dailyStreak, defaults.dailyStreak, 3650),
  };
}

class MultiPortalAdapter implements PlatformAdapter {
  private isGameplayActive = false;
  private hasSignaledLoaded = false;
  private crazySdkReady = false;
  private playgamaReady = false;
  private playgamaInitPromise: Promise<void> | null = null;
  private playgamaAdListenersBound = false;
  private playgamaInterstitialDone: (() => void) | null = null;
  private playgamaInterstitialProgress: (() => void) | null = null;
  private playgamaRewardedDone: ((granted: boolean) => void) | null = null;
  private playgamaRewardedProgress: (() => void) | null = null;
  private playgamaRewardedGranted = false;
  private ytFirstFrameSent = false;
  private ytLoadCompleted = false;
  private ysdk: YandexSDKInstance | null = null;
  private yandexPlayer: YandexPlayer | null = null;
  private adPlaying = false;
  private platformMuted = false;

  private onAdStartHook: (() => void) | null = null;
  private onAdEndHook: (() => void) | null = null;
  private onMuteHook: ((muted: boolean) => void) | null = null;
  private onPauseHook: ((paused: boolean) => void) | null = null;
  private onCloudDataHook: ((data: SaveData) => void) | null = null;
  private pendingCloudData: SaveData | null = null;

  private gdPendingEnd: (() => void) | null = null;

  constructor() {
    this.detectInitialQueryMute();
    this.registerGlobalPortalEvents();
    this.initDetectedSdk();
  }

  private get win(): PortalWindow | null {
    return typeof window !== 'undefined' ? (window as PortalWindow) : null;
  }

  get backend(): PortalBackend {
    const w = this.win;
    if (w?.PokiSDK) return 'poki';
    if (w?.CrazyGames?.SDK) return 'crazygames';
    if (w?.bridge) return 'playgama';
    if (w?.ytgame?.game) return 'youtube';
    if (w?.YaGames) return 'yandex';
    if (w?.GamePix) return 'gamepix';
    if (w?.gdsdk) return 'gamedistribution';
    if (w?.sdk) return 'gamemonetize';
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

  private registerGlobalPortalEvents(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('portal_sdk_pause', () => {
      this.onPauseHook?.(true);
    });
    window.addEventListener('portal_sdk_resume', () => {
      this.onPauseHook?.(false);
      if (this.gdPendingEnd) {
        const fn = this.gdPendingEnd;
        this.gdPendingEnd = null;
        fn();
      }
    });
  }

  private deliverCloudSave(parsed: unknown): void {
    const cloudSave = sanitizeSaveData(parsed);
    if (this.onCloudDataHook) {
      this.onCloudDataHook(cloudSave);
    } else {
      this.pendingCloudData = cloudSave;
    }
  }

  private initDetectedSdk(): void {
    const w = this.win;
    if (!w) return;
    try {
      // 1. Poki SDK
      if (w.PokiSDK?.init) {
        void w.PokiSDK.init().catch(() => {
          // Ad-blocker or standalone preview.
        });
      }

      // 2. CrazyGames SDK v3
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
              if (cgRaw) this.deliverCloudSave(JSON.parse(cgRaw));
            } catch {
              // Data module disabled or unavailable.
            }
          })
          .catch(() => {
            // Ad-blocker or standalone fallback.
          });
      }

      // 3. Playgama Bridge v2 SDK
      if (w.bridge?.initialize) {
        this.playgamaInitPromise = w.bridge
          .initialize()
          .then(() => {
            this.playgamaReady = true;
            this.bindPlaygamaAdListeners(w);
            if (this.hasSignaledLoaded) {
              void w.bridge?.platform?.sendMessage?.('game_ready');
            }
            if (w.bridge?.platform?.isAudioEnabled === false) {
              this.platformMuted = true;
              this.onMuteHook?.(true);
            }
            const audioEvt = w.bridge?.EVENT_NAME?.AUDIO_STATE_CHANGED ?? 'audio_state_changed';
            const pauseEvt = w.bridge?.EVENT_NAME?.PAUSE_STATE_CHANGED ?? 'pause_state_changed';
            w.bridge?.platform?.on?.(audioEvt, (isEnabled) => {
              const mute = isEnabled === false;
              this.platformMuted = mute;
              this.onMuteHook?.(mute);
            });
            w.bridge?.platform?.on?.(pauseEvt, (isPaused) => {
              this.onPauseHook?.(Boolean(isPaused));
            });
            void w.bridge?.storage
              ?.get?.([STORAGE_KEY])
              .then((vals) => {
                const raw = Array.isArray(vals) ? vals[0] : null;
                if (typeof raw === 'string' && raw.length > 0) {
                  this.deliverCloudSave(JSON.parse(raw));
                }
              })
              .catch(() => {
                // Storage fallback stays localStorage.
              });
          })
          .catch(() => {
            // Ignore bridge errors locally.
          });
      }

      // 4. YouTube Playables SDK v1
      if (w.ytgame?.game) {
        if (w.ytgame.system?.isAudioEnabled && !w.ytgame.system.isAudioEnabled()) {
          this.platformMuted = true;
          this.onMuteHook?.(true);
        }
        w.ytgame.system?.onAudioEnabledChange?.((isAudioEnabled) => {
          const mute = !isAudioEnabled;
          this.platformMuted = mute;
          this.onMuteHook?.(mute);
        });
        w.ytgame.system?.onPause?.(() => this.onPauseHook?.(true));
        w.ytgame.system?.onResume?.(() => this.onPauseHook?.(false));

        const signalFirstFrame = (): void => {
          if (this.ytFirstFrameSent) return;
          this.ytFirstFrameSent = true;
          w.ytgame?.game?.firstFrameReady?.();
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(signalFirstFrame);
        } else {
          signalFirstFrame();
        }

        if (w.ytgame.game.loadData) {
          void w.ytgame.game
            .loadData()
            .then((raw) => {
              this.ytLoadCompleted = true;
              if (typeof raw === 'string' && raw.length > 0) {
                this.deliverCloudSave(JSON.parse(raw));
              }
            })
            .catch(() => {
              this.ytLoadCompleted = true;
            });
        } else {
          this.ytLoadCompleted = true;
        }
      }

      // 5. Yandex Games SDK v2
      if (w.YaGames?.init) {
        void w.YaGames.init()
          .then(async (ysdk) => {
            this.ysdk = ysdk;
            ysdk.on?.('game_api_pause', () => this.onPauseHook?.(true));
            ysdk.on?.('game_api_resume', () => this.onPauseHook?.(false));
            if (this.hasSignaledLoaded) {
              ysdk.features?.LoadingAPI?.ready?.();
            }
            try {
              const player = await ysdk.getPlayer?.({ scopes: false });
              if (player) {
                this.yandexPlayer = player;
                const res = await player.getData?.([STORAGE_KEY]);
                const raw = res?.[STORAGE_KEY];
                if (typeof raw === 'string') {
                  this.deliverCloudSave(JSON.parse(raw));
                } else if (raw && typeof raw === 'object') {
                  this.deliverCloudSave(raw);
                }
              }
            } catch {
              // Guest fallback stays localStorage.
            }
          })
          .catch(() => {
            // Ignore Yandex SDK load failure offline.
          });
      }

      // 5. GamePix SDK v3
      if (w.GamePix) {
        w.GamePix.events?.on?.('pause', () => this.onPauseHook?.(true));
        w.GamePix.events?.on?.('resume', () => this.onPauseHook?.(false));
      }

      // 6. JioGames SDK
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

  registerPauseHook(onPauseChange: (paused: boolean) => void): void {
    this.onPauseHook = onPauseChange;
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
      if (this.playgamaReady) {
        void this.win?.bridge?.platform?.sendMessage?.('game_ready');
      }
      if (this.win?.ytgame?.game) {
        if (!this.ytFirstFrameSent) {
          this.ytFirstFrameSent = true;
          this.win.ytgame.game.firstFrameReady?.();
        }
        this.win.ytgame.game.gameReady?.();
      }
      this.ysdk?.features?.LoadingAPI?.ready?.();
      if (this.win?.GamePix?.lifecycle) {
        this.win.GamePix.lifecycle.loading?.(100);
        void this.win.GamePix.lifecycle.loaded?.();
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
      if (this.playgamaReady) {
        void this.win?.bridge?.platform?.sendMessage?.('gameplay_started');
      }
      this.ysdk?.features?.GameplayAPI?.start?.();
      this.win?.GamePix?.lifecycle?.gameStart?.();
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
      if (this.playgamaReady) {
        void this.win?.bridge?.platform?.sendMessage?.('gameplay_stopped');
      }
      this.ysdk?.features?.GameplayAPI?.stop?.();
    } catch {
      // Ignore if SDK blocked.
    }
  }

  private bindPlaygamaAdListeners(w: PortalWindow): void {
    if (this.playgamaAdListenersBound || !w.bridge?.advertisement?.on) return;
    this.playgamaAdListenersBound = true;

    const interEvt =
      w.bridge.EVENT_NAME?.INTERSTITIAL_STATE_CHANGED ?? 'interstitial_state_changed';
    const rewEvt =
      w.bridge.EVENT_NAME?.REWARDED_STATE_CHANGED ?? 'rewarded_state_changed';

    w.bridge.advertisement.on(interEvt, (state) => {
      if (state === 'loading' || state === 'opened') {
        this.playgamaInterstitialProgress?.();
        if (state === 'opened') {
          this.onAdStartHook?.();
        }
      } else if (state === 'closed' || state === 'failed') {
        const done = this.playgamaInterstitialDone;
        this.playgamaInterstitialDone = null;
        this.playgamaInterstitialProgress = null;
        done?.();
      }
    });

    w.bridge.advertisement.on(rewEvt, (state) => {
      if (state === 'loading' || state === 'opened' || state === 'rewarded') {
        this.playgamaRewardedProgress?.();
        if (state === 'opened') {
          this.onAdStartHook?.();
        }
        if (state === 'rewarded') {
          this.playgamaRewardedGranted = true;
        }
      } else if (state === 'closed' || state === 'failed') {
        const granted = this.playgamaRewardedGranted;
        this.playgamaRewardedGranted = false;
        const done = this.playgamaRewardedDone;
        this.playgamaRewardedDone = null;
        this.playgamaRewardedProgress = null;
        done?.(granted);
      }
    });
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
    const w = this.win;
    if (!w) return;

    // Poki
    if (w.PokiSDK?.commercialBreak) {
      this.beginAd();
      try {
        await Promise.race([
          w.PokiSDK.commercialBreak(() => this.onAdStartHook?.()),
          new Promise<void>((resolve) => setTimeout(resolve, 12000)),
        ]);
      } catch {
        // Ad-blocker fallback.
      } finally {
        this.endAd();
      }
      return;
    }

    // CrazyGames
    if (w.CrazyGames?.SDK?.ad?.requestAd) {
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
          w.CrazyGames?.SDK?.ad?.requestAd?.('midgame', {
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

    // Playgama Bridge
    if (w.bridge?.advertisement?.showInterstitial) {
      if (!this.playgamaReady && this.playgamaInitPromise) {
        await Promise.race([
          this.playgamaInitPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      this.bindPlaygamaAdListeners(w);
      if (w.bridge.advertisement.isInterstitialSupported === false) return;
      this.beginAd();
      await new Promise<void>((resolve) => {
        let done = false;
        let sawProgress = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          clearTimeout(cooldownGuard);
          clearTimeout(maxGuard);
          if (this.playgamaInterstitialDone === finish) {
            this.playgamaInterstitialDone = null;
            this.playgamaInterstitialProgress = null;
          }
          this.endAd();
          resolve();
        };
        const cooldownGuard = setTimeout(() => {
          const st = w.bridge?.advertisement?.interstitialState;
          if (!sawProgress && st !== 'loading' && st !== 'opened') {
            finish();
          }
        }, 1600);
        const maxGuard = setTimeout(finish, 35000);
        this.playgamaInterstitialProgress = () => {
          sawProgress = true;
          clearTimeout(cooldownGuard);
        };
        this.playgamaInterstitialDone = finish;
        try {
          const maybePromise = w.bridge?.advertisement?.showInterstitial?.('between_runs');
          if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
            void (maybePromise as Promise<void>).catch(() => {
              finish();
            });
          }
        } catch {
          finish();
        }
      });
      return;
    }

    // Yandex Games
    if (this.ysdk?.adv?.showFullscreenAdv) {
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
          this.ysdk?.adv?.showFullscreenAdv?.({
            callbacks: {
              onOpen: () => this.onAdStartHook?.(),
              onClose: () => {
                clearTimeout(guard);
                finish();
              },
              onError: () => {
                clearTimeout(guard);
                finish();
              },
            },
          });
        } catch {
          clearTimeout(guard);
          finish();
        }
      });
      return;
    }

    // GamePix
    if (w.GamePix?.ads?.interstitial) {
      this.beginAd();
      try {
        await Promise.race([
          w.GamePix.ads.interstitial(),
          new Promise<void>((resolve) => setTimeout(resolve, 12000)),
        ]);
      } catch {
        // Ignore ad failure.
      } finally {
        this.endAd();
      }
      return;
    }

    // GameDistribution
    if (w.gdsdk?.showAd) {
      this.beginAd();
      await new Promise<void>((resolve) => {
        const guard = setTimeout(() => {
          this.gdPendingEnd = null;
          this.endAd();
          resolve();
        }, 12000);
        this.gdPendingEnd = () => {
          clearTimeout(guard);
          this.endAd();
          resolve();
        };
        try {
          void Promise.resolve(w.gdsdk?.showAd?.()).catch(() => {
            if (this.gdPendingEnd) {
              const fn = this.gdPendingEnd;
              this.gdPendingEnd = null;
              fn();
            }
          });
        } catch {
          if (this.gdPendingEnd) {
            const fn = this.gdPendingEnd;
            this.gdPendingEnd = null;
            fn();
          }
        }
      });
      return;
    }

    // GameMonetize
    if (w.sdk?.showBanner) {
      this.beginAd();
      await new Promise<void>((resolve) => {
        const guard = setTimeout(() => {
          this.gdPendingEnd = null;
          this.endAd();
          resolve();
        }, 35000);
        this.gdPendingEnd = () => {
          clearTimeout(guard);
          this.endAd();
          resolve();
        };
        try {
          void w.sdk?.showBanner?.();
        } catch {
          if (this.gdPendingEnd) {
            const fn = this.gdPendingEnd;
            this.gdPendingEnd = null;
            fn();
          }
        }
      });
      return;
    }

    // JioGames
    const jio = w.JioGames ?? w.JioSDK;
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

  async rewarded(placement: string): Promise<boolean> {
    if (!this.adsEnabled || this.adPlaying) return false;
    const w = this.win;
    if (!w) return false;

    // Poki
    if (w.PokiSDK?.rewardedBreak) {
      this.beginAd();
      try {
        const ok = await Promise.race([
          w.PokiSDK.rewardedBreak(() => this.onAdStartHook?.()),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20000)),
        ]);
        return Boolean(ok);
      } catch {
        return false;
      } finally {
        this.endAd();
      }
    }

    // CrazyGames
    if (w.CrazyGames?.SDK?.ad?.requestAd) {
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
          w.CrazyGames?.SDK?.ad?.requestAd?.('rewarded', {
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

    // Playgama Bridge
    if (w.bridge?.advertisement?.showRewarded) {
      if (!this.playgamaReady && this.playgamaInitPromise) {
        await Promise.race([
          this.playgamaInitPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      this.bindPlaygamaAdListeners(w);
      if (w.bridge.advertisement.isRewardedSupported === false) return false;
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        let done = false;
        let sawProgress = false;
        const finish = (granted: boolean): void => {
          if (done) return;
          done = true;
          clearTimeout(startGuard);
          clearTimeout(maxGuard);
          if (this.playgamaRewardedDone === finish) {
            this.playgamaRewardedDone = null;
            this.playgamaRewardedProgress = null;
          }
          this.playgamaRewardedGranted = false;
          this.endAd();
          resolve(granted);
        };
        const startGuard = setTimeout(() => {
          const st = w.bridge?.advertisement?.rewardedState;
          if (!sawProgress && st !== 'loading' && st !== 'opened' && st !== 'rewarded') {
            finish(false);
          }
        }, 4000);
        const maxGuard = setTimeout(() => finish(this.playgamaRewardedGranted), 45000);
        this.playgamaRewardedGranted = false;
        this.playgamaRewardedProgress = () => {
          sawProgress = true;
          clearTimeout(startGuard);
        };
        this.playgamaRewardedDone = finish;
        try {
          const maybePromise = w.bridge?.advertisement?.showRewarded?.(placement);
          if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
            void (maybePromise as Promise<void>).catch(() => {
              finish(false);
            });
          }
        } catch {
          finish(false);
        }
      });
    }

    // Yandex Games
    if (this.ysdk?.adv?.showRewardedVideo) {
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        let done = false;
        let gotReward = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          this.endAd();
          resolve(gotReward);
        };
        const guard = setTimeout(finish, 20000);
        try {
          this.ysdk?.adv?.showRewardedVideo?.({
            callbacks: {
              onOpen: () => this.onAdStartHook?.(),
              onRewarded: () => {
                gotReward = true;
              },
              onClose: () => {
                clearTimeout(guard);
                finish();
              },
              onError: () => {
                clearTimeout(guard);
                gotReward = false;
                finish();
              },
            },
          });
        } catch {
          clearTimeout(guard);
          finish();
        }
      });
    }

    // GamePix
    if (w.GamePix?.ads?.reward) {
      this.beginAd();
      try {
        const ok = await Promise.race([
          w.GamePix.ads.reward(),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20000)),
        ]);
        return Boolean(ok);
      } catch {
        return false;
      } finally {
        this.endAd();
      }
    }

    // GameDistribution
    if (w.gdsdk?.showAd) {
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        const guard = setTimeout(() => {
          this.gdPendingEnd = null;
          this.endAd();
          resolve(false);
        }, 20000);
        this.gdPendingEnd = () => {
          clearTimeout(guard);
          this.endAd();
          resolve(true);
        };
        try {
          void Promise.resolve(w.gdsdk?.showAd?.('rewarded')).catch(() => {
            clearTimeout(guard);
            this.gdPendingEnd = null;
            this.endAd();
            resolve(false);
          });
        } catch {
          clearTimeout(guard);
          this.gdPendingEnd = null;
          this.endAd();
          resolve(false);
        }
      });
    }

    // GameMonetize
    if (w.sdk?.showBanner) {
      this.beginAd();
      return new Promise<boolean>((resolve) => {
        const guard = setTimeout(() => {
          this.gdPendingEnd = null;
          this.endAd();
          resolve(false);
        }, 35000);
        this.gdPendingEnd = () => {
          clearTimeout(guard);
          this.endAd();
          resolve(true);
        };
        try {
          void w.sdk?.showBanner?.();
        } catch {
          clearTimeout(guard);
          this.gdPendingEnd = null;
          this.endAd();
          resolve(false);
        }
      });
    }

    // JioGames
    const jio = w.JioGames ?? w.JioSDK;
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
      void this.win?.ytgame?.engagement?.sendScore?.({ value: clean });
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

  reportPlatformEvent(eventName: string): void {
    try {
      if (this.playgamaReady) {
        void this.win?.bridge?.platform?.sendMessage?.(eventName);
      }
    } catch {
      // Ignore platform messaging error.
    }
  }

  trackEvent(eventName: string, data?: Record<string, string | number | boolean>): void {
    try {
      if (this.playgamaReady) {
        this.win?.bridge?.analytics?.send?.(eventName, data);
      }
    } catch {
      // Ignore analytics error.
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
    try {
      if (this.playgamaReady) {
        void this.win?.bridge?.storage?.set?.(STORAGE_KEY, payload);
      }
    } catch {
      // Ignore Playgama storage errors.
    }
    try {
      if (this.ytLoadCompleted && this.win?.ytgame?.game?.saveData && payload.length < 1_500_000) {
        void this.win.ytgame.game.saveData(payload).catch(() => {
          // Ignore YouTube cloud save errors locally.
        });
      }
    } catch {
      // Ignore YouTube cloud save errors.
    }
    try {
      if (this.yandexPlayer?.setData) {
        void this.yandexPlayer.setData({ [STORAGE_KEY]: payload }, true);
      }
    } catch {
      // Ignore Yandex cloud save errors.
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
