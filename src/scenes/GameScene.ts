import Phaser from 'phaser';
import {
  BIN_GEOMETRY,
  BlueprintSlotDef,
  GAME_HEIGHT,
  GAME_WIDTH,
  LOSE_CONFIG,
  MAX_TIER,
  MUTATOR_INFO,
  MagnetPolarity,
  PHYSICS_CONFIG,
  TOOL_COSTS,
  TitanDef,
  UPGRADE_DEFS,
  UpgradeId,
  WIN_CONFIG,
  createSeededRng,
  getBatteryCapacity,
  getCrusherPressureMultiplier,
  getPartDef,
  getStartingToolGrant,
  getTitanDef,
  getTodayDateKey,
  rollDropTier,
} from '../config/parts';
import { generateAllTextures, partTextureKey } from '../graphics/textures';
import { ACHIEVEMENTS, CHASSIS_THEMES, getThemeDef } from '../systems/achievements';
import { ScrapAudio } from '../systems/audio';
import { haptics } from '../systems/haptics';
import { SaveData, platform } from '../systems/platform';

type GameState = 'playing' | 'waking' | 'paused' | 'rescue' | 'win' | 'gameover';
type HubTab = 'guide' | 'trophies' | 'runs';
type RunMode = 'campaign' | 'daily';

interface HoldSlotItem {
  tier: number;
  isRusty: boolean;
  isVolatile: boolean;
}

interface ScrapPart {
  readonly id: number;
  readonly body: MatterJS.BodyType;
  readonly sprite: Phaser.GameObjects.Sprite;
  tierLabel: Phaser.GameObjects.Text | null;
  readonly tier: number;
  readonly radius: number;
  readonly spawnedAtMs: number;
  isMerging: boolean;
  hasCollided: boolean;
  overflowTimerMs: number;
  reachedDanger: boolean;
  fromMerge: boolean;
  /** Mutator: Rusty coating blocks merges until cleaned by magnet or adjacent merge. */
  isRusty: boolean;
  /** Mutator: Volatile cell charges a fuse while touching neighbors; pops if neglected. */
  isVolatile: boolean;
  volatileFuseMs: number;
  lastSquashMs: number;
}

interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: number;
  lineWidth: number;
}

interface CryoPlate {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  hp: number;
  remainingMs: number;
  pulseSeed: number;
}

interface PendingMerge {
  readonly aId: number;
  readonly bId: number;
}

interface TitanGoalSlot {
  def: BlueprintSlotDef;
  tier: number;
  locked: boolean;
  collected: boolean;
  flying: boolean;
  bg: Phaser.GameObjects.Graphics;
  icon: Phaser.GameObjects.Sprite;
  label: Phaser.GameObjects.Text;
  subLabel: Phaser.GameObjects.Text;
  checkBadge: Phaser.GameObjects.Container;
  lockBadge: Phaser.GameObjects.Container;
  slotX: number;
  slotY: number;
  slotW: number;
  slotH: number;
  compact: boolean;
}

interface NextPreviewSlot {
  circle: Phaser.GameObjects.Graphics;
  icon: Phaser.GameObjects.Sprite;
}

const FONT_BOLD = '"Arial Black", "Trebuchet MS", system-ui, sans-serif';
const FONT_MONO = '"SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';

export class GameScene extends Phaser.Scene {
  private saveData!: SaveData;
  private audio!: ScrapAudio;

  // Game loop state
  private gameState: GameState = 'playing';
  private simTimeMs = 0;
  private runElapsedMs = 0;
  private physicsAccumulatorMs = 0;
  private dropCount = 0;
  private runDropsUsed = 0;
  private dropsSinceCrusherStep = 0;
  private lastDropX: number | null = null;
  private sameSpotStreak = 0;
  private runTitansWoken = 0;
  private isEndlessMode = false;
  private lastLoseReason = 'CRUSHER OVERFLOW';
  private score = 0;
  private runScrapEarned = 0;
  private combo = 0;
  private lastMergeTimeMs = -99999;
  private nextPartId = 1;
  private nextCryoId = 1;
  private usedRescueThisRun = false;

  // Dynamic escalating Crusher Limit pressure
  private crusherPressurePx = 0;
  private visualCrusherPressurePx = 0;
  private crusherReliefUsedPx = 0;
  private crusherLowerWarnShown = false;

  // Lightweight playtest metrics & onboarding flags
  private runMaxCombo = 1;
  private runMagnetMerges = 0;
  private runClutchSaves = 0;
  private runStartHighScore = 0;
  private beatHighScoreThisRun = false;
  private currentDangerEyeX: number | null = null;
  private currentMaxDangerRatio = 0;
  private hitstopTimerMs = 0;
  private endScreenShownAtMs = 0;
  private shockwaveRings: ShockwaveRing[] = [];
  private lastMagnetReleaseMs = -99999;
  private magnetHoldElapsedSec = 0;
  private wasOverchargedLastStep = false;
  private shownRustBlockTip = false;
  private tutorialStep = 0; // 0: drop, 1: merge, 2: pull, 3: push, 4: done
  private activeTipLanes: number[] = [];
  private crusherLimitBg!: Phaser.GameObjects.Graphics;
  private crusherPressureBg!: Phaser.GameObjects.Graphics;

  // Active parts, cryo plates & merge queue
  private partsByBodyId = new Map<number, ScrapPart>();
  private cryoPlates: CryoPlate[] = [];
  private cryoSpawnTimerMs = 8000;
  private pendingMerges: PendingMerge[] = [];

  // Claw & NEXT queue
  private clawX = GAME_WIDTH / 2;
  private clawTargetX = GAME_WIDTH / 2;
  private clawCooldownMs = 0;
  private currentDropTier = 0;
  private currentDropRusty = false;
  private currentDropVolatile = false;
  private nextQueue: number[] = [];
  private isAimingClaw = false;
  private activePointerId: number | null = null;
  private pendingMagnetPart: ScrapPart | null = null;
  private pendingMagnetDownX = 0;
  private pendingMagnetDownY = 0;
  private pendingMagnetStartMs = 0;
  private uiBlockTimerMs = 0;
  private runGeneration = 0;
  private outOfDropsWaitMs = 0;
  private activeGoalFX: Phaser.GameObjects.GameObject[] = [];
  private activeTimers: Phaser.Time.TimerEvent[] = [];
  private magnetMaskShape: Phaser.GameObjects.Graphics | null = null;
  private handleWindowBlur: (() => void) | null = null;
  private handleWindowFocus: (() => void) | null = null;
  private handleVisibilityChange: (() => void) | null = null;

  // Portal QA lifecycle, Daily Seeded Challenge, Hold crate & Overdrive state
  private hasStartedGameplay = false;
  private pausedByPlatform = false;
  private sentFirstDropEvent = false;
  private sentFirstMergeEvent = false;
  private sentFirstMagnetEvent = false;
  private runMode: RunMode = 'campaign';
  private dailyDateKey = getTodayDateKey();
  private rng: () => number = Math.random;
  private holdSlot: HoldSlotItem | null = null;
  private holdUsedThisDrop = false;
  private overdriveCharge = 0; // 0..100
  private overdriveTimerMs = 0;
  private lastWarningHapticMs = -99999;
  private activeHubTab: HubTab = 'guide';
  private achievementQueue: string[] = [];
  private achievementToastActive = false;
  private achievementToastContainer: Phaser.GameObjects.Container | null = null;

  // Magnet state (Attract / Repel polarity + Overcharge surge)
  private magnetPolarity: MagnetPolarity = 'attract';
  private magnetPart: ScrapPart | null = null;
  private magnetAnchorX = 0;
  private magnetAnchorY = 0;
  private magnetBattery = 100;
  private magnetMaxBattery = 100;
  private magnetIdleMs = 0;
  private magnetLowBeeped = false;
  private magnetAffectedTargets: ScrapPart[] = [];
  private magnetOvercharged = false;

  // Tools
  private laserMode = false;
  private binVisualShake = 0;

  // Titan state
  private titanIndex = 0;
  private titanDef!: TitanDef;
  private titanGoalSlots: TitanGoalSlot[] = [];
  private eyeBlinkTimerMs = 2600;
  private eyeBlinkProgress = 0;
  private eyeLookX = GAME_WIDTH / 2;
  private wakePendingTimerMs = 0;
  private wakeElapsedMs = 0;
  private wakeSlammed = false;
  private wakeNextSwapped = false;
  private steamTimerMs = 700;

  // Display layers & objects
  private bgGfx!: Phaser.GameObjects.Graphics;
  private titanContainer!: Phaser.GameObjects.Container;
  private titanChassisGfx!: Phaser.GameObjects.Graphics;
  private titanBeaconsGfx!: Phaser.GameObjects.Graphics;
  private titanEyeGfx!: Phaser.GameObjects.Graphics;
  private titanSlotsContainer!: Phaser.GameObjects.Container;
  private titanCodeText!: Phaser.GameObjects.Text;
  private titanWokenText!: Phaser.GameObjects.Text;
  private mutatorPillGfx!: Phaser.GameObjects.Graphics;
  private mutatorPillText!: Phaser.GameObjects.Text;

  private binContainer!: Phaser.GameObjects.Container;
  private binFrameGfx!: Phaser.GameObjects.Graphics;
  private cryoGfx!: Phaser.GameObjects.Graphics;
  private dangerWashGfx!: Phaser.GameObjects.Graphics;
  private dangerLineGfx!: Phaser.GameObjects.Graphics;
  private crusherLimitLabel!: Phaser.GameObjects.Text;
  private crusherPressureLabel!: Phaser.GameObjects.Text;
  private dropsLeftText!: Phaser.GameObjects.Text;
  private overdriveGfx!: Phaser.GameObjects.Graphics;
  private overdriveLabelBg!: Phaser.GameObjects.Graphics;
  private overdriveLabelText!: Phaser.GameObjects.Text;
  private comboHudContainer!: Phaser.GameObjects.Container;
  private comboHudBg!: Phaser.GameObjects.Graphics;
  private comboHudText!: Phaser.GameObjects.Text;
  private holdCardGfx!: Phaser.GameObjects.Graphics;
  private holdIconSprite!: Phaser.GameObjects.Sprite;
  private holdStatusGfx!: Phaser.GameObjects.Graphics;

  private clawContainer!: Phaser.GameObjects.Container;
  private clawJawsGfx!: Phaser.GameObjects.Graphics;
  private clawPartSprite!: Phaser.GameObjects.Sprite;
  private clawStatusGfx!: Phaser.GameObjects.Graphics;
  private aimGuideGfx!: Phaser.GameObjects.Graphics;
  private magnetFieldGfx!: Phaser.GameObjects.Graphics;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private laserGfx!: Phaser.GameObjects.Graphics;
  private wakeOverlayGfx!: Phaser.GameObjects.Graphics;
  private wakeBanner!: Phaser.GameObjects.Container;
  private wakeBannerTitle!: Phaser.GameObjects.Text;
  private wakeBannerSub!: Phaser.GameObjects.Text;

  private sparkEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private shardEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smokeEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private cyanEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private rustEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private iceEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;

  // HUD elements
  private scrapText!: Phaser.GameObjects.Text;
  private scrapPill!: Phaser.GameObjects.Container;
  private scoreText!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  private muteLabel!: Phaser.GameObjects.Text;
  private nextSlots: NextPreviewSlot[] = [];
  private hintBanner!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;

  private magnetBarGfx!: Phaser.GameObjects.Graphics;
  private magnetPctText!: Phaser.GameObjects.Text;
  private magnetCapText!: Phaser.GameObjects.Text;
  private magnetCardGfx!: Phaser.GameObjects.Graphics;
  private polarityBtnGfx!: Phaser.GameObjects.Graphics;
  private polarityBtnText!: Phaser.GameObjects.Text;
  private magnetBoostBtn!: Phaser.GameObjects.Container;
  private shakeBadgeText!: Phaser.GameObjects.Text;
  private shakeBtnGfx!: Phaser.GameObjects.Graphics;
  private laserBadgeText!: Phaser.GameObjects.Text;
  private laserBtnGfx!: Phaser.GameObjects.Graphics;
  private laserStateText!: Phaser.GameObjects.Text;

  // Modals
  private pauseModal: Phaser.GameObjects.Container | null = null;
  private guideModal: Phaser.GameObjects.Container | null = null;
  private rescueModal: Phaser.GameObjects.Container | null = null;
  private winModal: Phaser.GameObjects.Container | null = null;
  private gameOverModal: Phaser.GameObjects.Container | null = null;
  private guideReturnState: 'playing' | 'paused' = 'playing';

  // Keyboard helpers
  private cursors: Phaser.Types.Input.Keyboard.CursorKeys | null = null;
  private keyA: Phaser.Input.Keyboard.Key | null = null;
  private keyD: Phaser.Input.Keyboard.Key | null = null;
  private lastPointerX = GAME_WIDTH / 2;
  private lastPointerY = BIN_GEOMETRY.bottom - 120;

  constructor() {
    super({ key: 'GameScene' });
  }

  private get crusherLineY(): number {
    return BIN_GEOMETRY.baseCrusherLineY + this.visualCrusherPressurePx;
  }

  create(): void {
    this.saveData = platform.load();
    this.audio = new ScrapAudio(this.saveData.muted);
    this.magnetMaxBattery = getBatteryCapacity(this.saveData.upgrades.battery);
    this.magnetBattery = this.magnetMaxBattery;

    const startGrant = getStartingToolGrant(this.saveData.upgrades.startTools);
    this.saveData.tools.shake = Math.max(this.saveData.tools.shake, startGrant.shake);
    this.saveData.tools.laser = Math.max(this.saveData.tools.laser, startGrant.laser);

    generateAllTextures(this);
    this.setupWorldBounds();
    this.buildBackground();
    this.buildTitan();
    this.buildBin();
    this.buildOverdriveBar();
    this.buildComboHud();
    this.buildClaw();
    this.buildHoldPod();
    this.buildEffects();
    this.buildHUD();
    this.buildBottomBar();
    this.setupInput();
    this.setupCollisionListeners();

    this.titanIndex = 0;
    this.runMode = 'campaign';
    this.rng = Math.random;
    this.runTitansWoken = 0;
    this.runDropsUsed = 0;
    this.runElapsedMs = 0;
    this.runMaxCombo = 1;
    this.runMagnetMerges = 0;
    this.runClutchSaves = 0;
    this.runStartHighScore = this.saveData.highScore;
    this.beatHighScoreThisRun = false;
    this.currentDangerEyeX = null;
    this.currentMaxDangerRatio = 0;
    this.isEndlessMode = false;
    this.holdSlot = null;
    this.holdUsedThisDrop = false;
    this.overdriveCharge = 0;
    this.overdriveTimerMs = 0;
    this.tutorialStep = this.saveData.tutorialDone ? 4 : 0;
    this.loadTitan(this.titanIndex, false);
    this.seedOpeningParts();
    this.resetDropQueue();
    this.drawHoldPod();
    this.drawOverdriveBar();
    this.updateHintState();
    this.updateHUD();
    this.updateToolButtons();
    this.drawMagnetGauge();
    this.checkDailyReturnBonus();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanup();
    });

    // Portal QA hooks: silence audio & freeze pointer during ads without wiping user mute setting
    platform.registerAdHooks(
      () => {
        this.cancelActivePointer();
        this.laserMode = false;
        this.audio.setAdMuted(true);
        this.updateToolButtons();
      },
      () => {
        this.audio.setAdMuted(false);
        this.updateMuteLabel();
      }
    );
    platform.registerMuteHook((muted) => {
      this.audio.setPlatformMuted(muted);
      this.updateMuteLabel();
    });
    platform.registerPauseHook((paused) => {
      if (paused) {
        this.audio.setPlatformMuted(true);
        this.updateMuteLabel();
        if (this.gameState === 'playing' && !platform.isAdPlaying) {
          this.pausedByPlatform = true;
          this.openPauseModal();
        }
      } else {
        this.audio.setPlatformMuted(platform.isPlatformMuted);
        this.updateMuteLabel();
        if (this.pausedByPlatform) {
          this.pausedByPlatform = false;
          if (this.guideModal) this.closePartsGuideModal();
          if (this.gameState === 'paused') this.closePauseModal();
        }
      }
    });
    platform.registerCloudDataHook((cloud) => {
      this.mergeCloudSaveData(cloud);
    });
    if (platform.isPlatformMuted) {
      this.audio.setPlatformMuted(true);
      this.updateMuteLabel();
    }
    this.dismissBootSplash();
    platform.loadingFinished();
    // Portal QA compliance: defer platform.gameplayStart() until the first player input.
  }

  private dismissBootSplash(): void {
    if (typeof document === 'undefined') return;
    const splash = document.getElementById('boot-splash');
    if (!splash) return;
    splash.style.opacity = '0';
    window.setTimeout(() => splash.remove(), 220);
  }

  private checkDailyReturnBonus(): void {
    const today = getTodayDateKey();
    const prev = this.saveData.lastDailyBonusDate;
    if (prev === today) return;

    if (!prev) {
      this.saveData.lastDailyBonusDate = today;
      this.saveData.dailyStreak = Math.max(1, this.saveData.dailyStreak);
      platform.save(this.saveData);
      return;
    }

    // Returning player on a subsequent calendar day: reward without blocking instant drop!
    const prevDate = new Date(
      Number(prev.slice(0, 4)),
      Number(prev.slice(4, 6)) - 1,
      Number(prev.slice(6, 8))
    );
    const todayDate = new Date(
      Number(today.slice(0, 4)),
      Number(today.slice(4, 6)) - 1,
      Number(today.slice(6, 8))
    );
    const diffDays = Math.round((todayDate.getTime() - prevDate.getTime()) / 86_400_000);
    const nextStreak = diffDays === 1 ? Math.min(30, this.saveData.dailyStreak + 1) : 1;

    this.saveData.lastDailyBonusDate = today;
    this.saveData.dailyStreak = nextStreak;
    const bonusScrap = 50 + Math.min(50, (nextStreak - 1) * 10);
    this.saveData.scrap += bonusScrap;
    this.saveData.tools.shake += 1;
    platform.save(this.saveData);
    platform.trackEvent('daily_return_bonus', { streak: nextStreak, scrap: bonusScrap });
    this.updateHUD();
    this.updateToolButtons();

    this.time.delayedCall(450, () => {
      if (!this.scene.isActive()) return;
      this.showFloatingTip(
        GAME_WIDTH / 2,
        BIN_GEOMETRY.top + 86,
        `DAY ${nextStreak} BONUS! +${bonusScrap} SCRAP & +1 SHAKE`,
        '#ffe585',
        0x2ad6f0
      );
    });
  }

  private mergeCloudSaveData(cloud: SaveData): void {
    let changed = false;
    if (cloud.highScore > this.saveData.highScore) {
      this.saveData.highScore = cloud.highScore;
      changed = true;
    }
    if (cloud.scrap > this.saveData.scrap) {
      this.saveData.scrap = cloud.scrap;
      changed = true;
    }
    if (cloud.titansWoken > this.saveData.titansWoken) {
      this.saveData.titansWoken = cloud.titansWoken;
      changed = true;
    }
    if (cloud.bestCombo > this.saveData.bestCombo) {
      this.saveData.bestCombo = cloud.bestCombo;
      changed = true;
    }
    if (
      cloud.bestWinTimeMs !== null &&
      (this.saveData.bestWinTimeMs === null ||
        cloud.bestWinTimeMs < this.saveData.bestWinTimeMs)
    ) {
      this.saveData.bestWinTimeMs = cloud.bestWinTimeMs;
      changed = true;
    }
    (['battery', 'preview', 'startTools', 'dampener'] as const).forEach((k) => {
      if (cloud.upgrades[k] > this.saveData.upgrades[k]) {
        this.saveData.upgrades[k] = cloud.upgrades[k];
        changed = true;
      }
    });
    for (const a of cloud.achievements) {
      if (!this.saveData.achievements.includes(a)) {
        this.saveData.achievements.push(a);
        changed = true;
      }
    }
    for (const t of cloud.unlockedThemes) {
      if (!this.saveData.unlockedThemes.includes(t)) {
        this.saveData.unlockedThemes.push(t);
        changed = true;
      }
    }
    if (cloud.tutorialDone && !this.saveData.tutorialDone) {
      this.saveData.tutorialDone = true;
      this.tutorialStep = 4;
      this.updateHintState();
      changed = true;
    }
    if (changed) {
      const grant = getStartingToolGrant(this.saveData.upgrades.startTools);
      this.saveData.tools.shake = Math.max(this.saveData.tools.shake, grant.shake);
      this.saveData.tools.laser = Math.max(this.saveData.tools.laser, grant.laser);
      this.magnetMaxBattery = getBatteryCapacity(this.saveData.upgrades.battery);
      this.magnetBattery = this.magnetMaxBattery;
      this.updateHUD();
      this.updateToolButtons();
      this.drawMagnetGauge();
    }
  }

  private ensureGameplayStarted(): void {
    if (this.hasStartedGameplay) return;
    if (this.gameState !== 'playing' && this.gameState !== 'waking') return;
    this.hasStartedGameplay = true;
    platform.gameplayStart();
    platform.reportPlatformEvent('level_started');
    platform.trackEvent('run_started', {
      mode: this.runMode,
      daily_streak: this.saveData.dailyStreak,
    });
  }

  private cleanup(): void {
    this.runGeneration += 1;
    this.clearScheduledFX();
    this.cancelActivePointer();
    if (this.handleWindowBlur) {
      window.removeEventListener('blur', this.handleWindowBlur);
      this.handleWindowBlur = null;
    }
    if (this.handleWindowFocus) {
      window.removeEventListener('focus', this.handleWindowFocus);
      this.handleWindowFocus = null;
    }
    if (this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    if (this.achievementToastContainer) {
      this.achievementToastContainer.destroy();
      this.achievementToastContainer = null;
    }
    this.achievementQueue = [];
    this.achievementToastActive = false;
    if (this.magnetMaskShape) {
      this.magnetMaskShape.destroy();
      this.magnetMaskShape = null;
    }
    this.audio.setMagnetHum(false, 0, 1);
    this.audio.setAmbientState(false, false, 0);
    this.audio.destroy();
    platform.gameplayStop();
  }

  private clearScheduledFX(): void {
    for (const timer of this.activeTimers) {
      timer.remove(false);
    }
    this.activeTimers = [];
    for (const obj of this.activeGoalFX) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.activeGoalFX = [];
    this.tweens.killTweensOf(this.wakeBanner);
    this.laserGfx?.clear();
  }

  private cancelActivePointer(): void {
    this.activePointerId = null;
    this.isAimingClaw = false;
    this.pendingMagnetPart = null;
    if (this.magnetPart) {
      this.releaseMagnetHold();
    }
  }

  // ---------------------------------------------------------------------------
  // Physics World & Tunnel-Proof Walls
  // ---------------------------------------------------------------------------

  private setupWorldBounds(): void {
    const { left, right, bottom, physicsWallThickness, top } = BIN_GEOMETRY;
    const midX = (left + right) / 2;
    const binW = right - left;
    const wallH = bottom - top + 360;
    const wallCenterY = (top - 170 + bottom + physicsWallThickness) / 2;

    const opts: MatterJS.IBodyDefinition = {
      isStatic: true,
      friction: 0.65,
      restitution: 0.14,
      label: 'bin_wall',
    };

    this.matter.add.rectangle(
      midX,
      bottom + physicsWallThickness / 2,
      binW + physicsWallThickness * 2,
      physicsWallThickness,
      opts
    );
    this.matter.add.rectangle(
      left - physicsWallThickness / 2,
      wallCenterY,
      physicsWallThickness,
      wallH,
      opts
    );
    this.matter.add.rectangle(
      right + physicsWallThickness / 2,
      wallCenterY,
      physicsWallThickness,
      wallH,
      opts
    );
  }

  private setupCollisionListeners(): void {
    this.matter.world.on(
      'collisionstart',
      (event: Phaser.Physics.Matter.Events.CollisionStartEvent) => {
        if (this.gameState !== 'playing' && this.gameState !== 'waking') return;

        for (const pair of event.pairs) {
          const bodyA = pair.bodyA;
          const bodyB = pair.bodyB;
          const partA = this.partsByBodyId.get(bodyA.id);
          const partB = this.partsByBodyId.get(bodyB.id);

          if (partA) partA.hasCollided = true;
          if (partB) partB.hasCollided = true;

          // Velocity-mapped metallic clank audio & volume-preserving squash-and-stretch juice
          const relVx = (bodyA.velocity?.x ?? 0) - (bodyB.velocity?.x ?? 0);
          const relVy = (bodyA.velocity?.y ?? 0) - (bodyB.velocity?.y ?? 0);
          const speed = Math.hypot(relVx, relVy);
          if (speed > 2.2 && (partA || partB)) {
            const tier = Math.max(partA?.tier ?? 0, partB?.tier ?? 0);
            const intensity = Math.min(1, (speed - 1.8) / 11);
            this.audio.playClank(intensity, tier);
          }
          if (speed >= PHYSICS_CONFIG.squashMinImpactSpeed) {
            if (partA) this.triggerSquash(partA, speed);
            if (partB) this.triggerSquash(partB, speed);
          }

          // Strict Merge Guard: same tier, neither locked, and neither coated in Rust!
          if (
            this.gameState === 'playing' &&
            partA &&
            partB &&
            partA.id !== partB.id &&
            partA.tier === partB.tier &&
            !partA.isMerging &&
            !partB.isMerging
          ) {
            if (partA.isRusty || partB.isRusty) {
              if (!this.shownRustBlockTip) {
                this.shownRustBlockTip = true;
                const mx = (bodyA.position.x + bodyB.position.x) / 2;
                const my = (bodyA.position.y + bodyB.position.y) / 2;
                this.showFloatingTip(mx, my - 28, 'Rust blocks merge! Hold Magnet', '#ffb074');
              }
            } else {
              partA.isMerging = true;
              partB.isMerging = true;
              this.pendingMerges.push({ aId: bodyA.id, bId: bodyB.id });
            }
          }
        }
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Visual Construction (Foundry, Titan Torso, Expanded Bin, Claw)
  // ---------------------------------------------------------------------------

  private buildBackground(): void {
    this.bgGfx = this.add.graphics();
    this.redrawBackground();
  }

  private redrawBackground(): void {
    const theme = getThemeDef(this.saveData.selectedTheme);
    const g = this.bgGfx;
    g.clear();
    g.fillGradientStyle(theme.bgTop, theme.bgTop, theme.bgBottom, theme.bgBottom, 1);
    g.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    // Vertical foundry I-beams behind the Titan
    g.fillStyle(theme.wallFill, 0.34);
    [22, 118, 422, 518].forEach((gx) => {
      g.fillRect(gx - 12, 0, 24, 360);
      g.fillStyle(theme.bgBottom, 0.72);
      g.fillRect(gx - 5, 0, 10, 360);
      g.fillStyle(theme.wallFill, 0.34);
    });

    // Warm foundry furnace glow behind shoulders
    g.fillStyle(theme.glowColor, 0.12);
    g.fillCircle(GAME_WIDTH / 2, 200, 255);
    g.fillStyle(theme.hazardColor, 0.06);
    g.fillCircle(GAME_WIDTH / 2, 290, 180);

    // Horizontal catwalk grate beam behind claw rail
    g.fillStyle(theme.bgBottom, 0.92);
    g.fillRect(0, 260, GAME_WIDTH, 18);
    g.lineStyle(2, theme.wallEdge, 0.45);
    g.lineBetween(0, 260, GAME_WIDTH, 260);

    // Bottom tray backing
    g.fillStyle(theme.bgBottom, 1);
    g.fillRect(0, 860, GAME_WIDTH, GAME_HEIGHT - 860);
    g.lineStyle(2, theme.wallEdge, 0.55);
    g.lineBetween(0, 860, GAME_WIDTH, 860);
  }

  private applyTheme(): void {
    this.redrawBackground();
    this.redrawBinFrame();
    this.drawHoldPod();
    this.drawOverdriveBar();
  }

  private buildTitan(): void {
    this.titanContainer = this.add.container(0, 0);
    this.titanChassisGfx = this.add.graphics();
    this.titanBeaconsGfx = this.add.graphics();
    this.titanEyeGfx = this.add.graphics();
    this.mutatorPillGfx = this.add.graphics();
    this.titanSlotsContainer = this.add.container(0, 0);

    this.titanContainer.add([
      this.titanChassisGfx,
      this.titanBeaconsGfx,
      this.titanEyeGfx,
      this.mutatorPillGfx,
      this.titanSlotsContainer,
    ]);

    this.titanCodeText = this.add
      .text(104, 148, 'MK-I RUSTHOUND', {
        fontFamily: FONT_MONO,
        fontSize: '9.5px',
        fontStyle: 'bold',
        color: '#8cf4ff',
      })
      .setOrigin(0, 0.5);

    this.mutatorPillText = this.add
      .text(286, 148, 'NORMAL', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#8cf4ff',
      })
      .setOrigin(0.5);

    this.titanWokenText = this.add
      .text(436, 148, `TITANS 0/${WIN_CONFIG.titansToWinRun}`, {
        fontFamily: FONT_MONO,
        fontSize: '9.5px',
        fontStyle: 'bold',
        color: '#ffbe6b',
      })
      .setOrigin(1, 0.5);

    this.titanContainer.add([this.titanCodeText, this.mutatorPillText, this.titanWokenText]);
  }

  private redrawTitanChassis(def: TitanDef): void {
    const g = this.titanChassisGfx;
    g.clear();

    // Silhouette shadow
    g.fillStyle(0x05080b, 0.72);
    g.fillRoundedRect(24, 68, 492, 200, 30);

    // Massive weathered shoulder pauldrons
    g.fillStyle(def.armorDark, 1);
    g.fillRoundedRect(14, 80, 118, 178, 24);
    g.fillRoundedRect(408, 80, 118, 178, 24);

    g.fillStyle(def.armorColor, 1);
    g.fillRoundedRect(22, 86, 104, 152, 20);
    g.fillRoundedRect(414, 86, 104, 152, 20);

    // Hazard stripe armor pads on outer shoulders
    [28, 452].forEach((sx) => {
      g.fillStyle(0x26211c, 0.9);
      g.fillRoundedRect(sx, 190, 60, 24, 5);
      g.fillStyle(0xf0a826, 0.85);
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        g.moveTo(sx + 4 + i * 14, 214);
        g.lineTo(sx + 13 + i * 14, 190);
        g.lineTo(sx + 20 + i * 14, 190);
        g.lineTo(sx + 11 + i * 14, 214);
        g.closePath();
        g.fillPath();
      }
    });

    // Center massive chest hull
    g.fillStyle(def.armorDark, 1);
    g.fillRoundedRect(78, 74, 384, 190, 22);
    g.fillStyle(def.armorColor, 1);
    g.fillRoundedRect(88, 80, 364, 178, 18);

    // Metallic bevel trim & outline
    g.lineStyle(4, 0x16120f, 1);
    g.strokeRoundedRect(22, 86, 104, 152, 20);
    g.strokeRoundedRect(414, 86, 104, 152, 20);
    g.strokeRoundedRect(88, 80, 364, 178, 18);

    g.lineStyle(3, def.trimColor, 0.55);
    g.lineBetween(108, 83, 432, 83);
    g.lineBetween(36, 90, 112, 90);
    g.lineBetween(428, 90, 504, 90);

    // Rust weathering patches
    g.fillStyle(def.rustColor, 0.34);
    g.fillEllipse(102, 128, 42, 24);
    g.fillEllipse(438, 134, 46, 26);
    g.fillEllipse(58, 152, 34, 42);
    g.fillEllipse(482, 118, 38, 22);

    // Exposed hydraulic neck pipes (clearly headless!)
    g.fillStyle(0x2d333b, 1);
    g.fillRect(198, 62, 14, 28);
    g.fillRect(328, 62, 14, 28);
    g.lineStyle(3, 0x11151a, 1);
    g.strokeRect(198, 62, 14, 28);
    g.strokeRect(328, 62, 14, 28);

    // Braided hanging neck hoses
    g.lineStyle(5.5, 0x262b30, 1);
    g.beginPath();
    g.moveTo(154, 92);
    g.lineTo(180, 114);
    g.lineTo(206, 104);
    g.strokePath();
    g.beginPath();
    g.moveTo(386, 92);
    g.lineTo(360, 114);
    g.lineTo(334, 104);
    g.strokePath();

    // Dark recessed headless neck collar housing the glowing cyan eye
    g.fillStyle(0x1f1916, 1);
    g.fillRoundedRect(206, 62, 128, 64, 16);
    g.lineStyle(3.5, def.trimColor, 0.88);
    g.strokeRoundedRect(206, 62, 128, 64, 16);

    g.fillStyle(0x070c10, 1);
    g.fillRoundedRect(220, 71, 100, 46, 12);

    // Industrial rivets
    g.fillStyle(0x1b1512, 0.9);
    const rivets: readonly [number, number][] = [
      [36, 102],
      [112, 102],
      [36, 224],
      [112, 224],
      [428, 102],
      [504, 102],
      [428, 224],
      [504, 224],
      [100, 122],
      [440, 122],
    ];
    for (const [rx, ry] of rivets) {
      g.fillCircle(rx, ry, 3.8);
      g.fillStyle(0x9e8c78, 0.45);
      g.fillCircle(rx - 1, ry - 1, 1.3);
      g.fillStyle(0x1b1512, 0.9);
    }

    // Expanded Chest Blueprint Console Bezel (356x124)
    g.fillStyle(0x0f161d, 1);
    g.fillRoundedRect(92, 132, 356, 124, 14);
    g.lineStyle(4, def.trimColor, 0.9);
    g.strokeRoundedRect(92, 132, 356, 124, 14);

    // Screen glass & header bar
    g.fillStyle(0x091a22, 1);
    g.fillRoundedRect(98, 138, 344, 112, 10);
    g.fillStyle(0x12303d, 1);
    g.fillRect(98, 138, 344, 21);

    // Subtle CRT scanlines
    g.lineStyle(1, 0x2ad6f0, 0.07);
    for (let sy = 164; sy < 246; sy += 6) {
      g.lineBetween(102, sy, 438, sy);
    }

    // Shoulder beacon steel pedestals
    [74, 466].forEach((bx) => {
      g.fillStyle(0x283038, 1);
      g.fillRoundedRect(bx - 14, 78, 28, 16, 4);
      g.lineStyle(2, 0x101418, 1);
      g.strokeRoundedRect(bx - 14, 78, 28, 16, 4);
    });

    // Mutator badge pill inside chest header (compact width so long Titan names never clip)
    const mInfo = MUTATOR_INFO[def.mutator];
    const mg = this.mutatorPillGfx;
    mg.clear();
    mg.fillStyle(mInfo.bgHex, 1);
    mg.fillRoundedRect(244, 140, 84, 16, 8);
    mg.lineStyle(1.5, mInfo.borderHex, 0.95);
    mg.strokeRoundedRect(244, 140, 84, 16, 8);
    this.mutatorPillText.setPosition(286, 148);
    this.mutatorPillText.setText(mInfo.label);
    this.mutatorPillText.setColor(mInfo.color);
  }

  private rebuildBlueprintSlots(def: TitanDef): void {
    this.titanSlotsContainer.removeAll(true);
    this.titanGoalSlots = [];

    const count = def.blueprint.length;
    const compact = count > 4;

    // Pre-count duplicates so repeat targets read clearly (e.g. "PISTON 1/2", "PISTON 2/2")
    const tierTotals = new Map<number, number>();
    const tierSeen = new Map<number, number>();
    for (const s of def.blueprint) {
      tierTotals.set(s.tier, (tierTotals.get(s.tier) ?? 0) + 1);
    }

    def.blueprint.forEach((slotDef, idx) => {
      const seen = (tierSeen.get(slotDef.tier) ?? 0) + 1;
      tierSeen.set(slotDef.tier, seen);
      const total = tierTotals.get(slotDef.tier) ?? 1;
      let sx = 270;
      let sy = 206;
      let sw = 78;
      let sh = 78;

      if (!compact) {
        const xs = [141, 227, 313, 399];
        sx = xs[idx] ?? 270;
        sy = 206;
        sw = 78;
        sh = 78;
      } else {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const xs = [156, 270, 384];
        sx = xs[col];
        sy = row === 0 ? 185 : 227;
        sw = 108;
        sh = 37;
      }

      const bg = this.add.graphics();
      const partDef = getPartDef(slotDef.tier);
      const iconScale = compact
        ? (13 / partDef.radius) * 0.5
        : (18 / partDef.radius) * 0.5;
      const iconX = compact ? sx - 33 : sx;
      const iconY = compact ? sy : sy - 8;
      const icon = this.add.sprite(iconX, iconY, partTextureKey(slotDef.tier)).setScale(iconScale);

      const displayName =
        total > 1 ? `${partDef.shortName} ${seen}/${total}` : partDef.shortName;
      const label = this.add
        .text(compact ? sx + 12 : sx, compact ? sy - 7 : sy + 15, displayName, {
          fontFamily: FONT_MONO,
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#b7f6ff',
        })
        .setOrigin(0.5);

      const reqText = slotDef.lock
        ? slotDef.lock.badge
        : slotDef.minComboForge
          ? `x${slotDef.minComboForge}+ CMB`
          : '';
      const subLabel = this.add
        .text(compact ? sx + 12 : sx, compact ? sy + 8 : sy + 27, reqText, {
          fontFamily: FONT_MONO,
          fontSize: compact ? '8px' : '7.5px',
          fontStyle: 'bold',
          color: slotDef.lock ? '#ffc86b' : '#70f5ff',
        })
        .setOrigin(0.5);

      // Green collected checkmark badge
      const checkBadge = this.add.container(
        compact ? sx + sw / 2 - 11 : sx + sw / 2 - 11,
        compact ? sy - sh / 2 + 10 : sy - sh / 2 + 11
      );
      const cg = this.add.graphics();
      cg.fillStyle(0x16c47f, 1);
      cg.fillCircle(0, 0, compact ? 7.5 : 9);
      cg.lineStyle(1.8, 0x062617, 1);
      cg.strokeCircle(0, 0, compact ? 7.5 : 9);
      cg.lineStyle(2, 0xffffff, 1);
      cg.lineBetween(-3, 0, -0.5, 2.8);
      cg.lineBetween(-0.5, 2.8, 3.8, -2.8);
      checkBadge.add(cg);
      checkBadge.setVisible(false);

      // Amber lock padlock badge
      const lockBadge = this.add.container(
        compact ? sx - sw / 2 + 10 : sx + sw / 2 - 12,
        compact ? sy - sh / 2 + 9 : sy - sh / 2 + 12
      );
      const lk = this.add.graphics();
      lk.fillStyle(0xd48a1c, 1);
      lk.fillRoundedRect(-6, -3, 12, 9, 2);
      lk.lineStyle(2, 0xffe49c, 1);
      lk.beginPath();
      lk.arc(0, -3, 3.8, Math.PI, 0, false);
      lk.strokePath();
      lockBadge.add(lk);
      lockBadge.setVisible(Boolean(slotDef.lock));

      this.titanSlotsContainer.add([bg, icon, label, subLabel, checkBadge, lockBadge]);

      this.titanGoalSlots.push({
        def: slotDef,
        tier: slotDef.tier,
        locked: Boolean(slotDef.lock),
        collected: false,
        flying: false,
        bg,
        icon,
        label,
        subLabel,
        checkBadge,
        lockBadge,
        slotX: sx,
        slotY: sy,
        slotW: sw,
        slotH: sh,
        compact,
      });
    });

    this.redrawGoalSlots();
  }

  private redrawGoalSlots(): void {
    for (const slot of this.titanGoalSlots) {
      const g = slot.bg;
      g.clear();
      const x = slot.slotX - slot.slotW / 2;
      const y = slot.slotY - slot.slotH / 2;

      if (slot.collected) {
        g.fillStyle(0x123b2c, 1);
        g.fillRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        g.lineStyle(2, 0x2df5a8, 1);
        g.strokeRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        slot.label.setColor('#8effd1');
        slot.subLabel.setText('OK').setColor('#66f7be');
        slot.icon.setAlpha(1);
        slot.checkBadge.setVisible(true);
        slot.lockBadge.setVisible(false);
      } else if (slot.locked) {
        g.fillStyle(0x211912, 1);
        g.fillRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        g.lineStyle(1.8, 0xc98a2c, 0.9);
        g.strokeRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        slot.label.setColor('#d4b487');
        slot.subLabel.setText(slot.def.lock?.badge ?? 'LOCK').setColor('#ffd27a');
        slot.icon.setAlpha(0.32);
        slot.checkBadge.setVisible(false);
        slot.lockBadge.setVisible(true);
      } else {
        g.fillStyle(0x0c242e, 1);
        g.fillRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        const remainingCount = this.titanGoalSlots.filter((s) => !s.collected).length;
        const nearWakePulse = remainingCount === 1 ? 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.015) : 0;
        const borderCol = slot.flying
          ? 0x99fbff
          : remainingCount === 1
            ? nearWakePulse > 0.5
              ? 0xffdf7a
              : 0x3bf2ff
            : slot.def.minComboForge
              ? 0x56d8ff
              : 0x2a889e;
        g.lineStyle(remainingCount === 1 ? 2.8 : 2, borderCol, 0.98);
        g.strokeRoundedRect(x, y, slot.slotW, slot.slotH, 8);
        slot.label.setColor('#b7f6ff');
        slot.subLabel
          .setText(slot.def.minComboForge ? `x${slot.def.minComboForge}+ CMB` : slot.compact ? 'FORGE' : '')
          .setColor(slot.def.minComboForge ? '#75f6ff' : '#5897a8');
        slot.icon.setAlpha(0.56 + 0.14 * Math.sin(this.simTimeMs * 0.006));
        slot.checkBadge.setVisible(false);
        slot.lockBadge.setVisible(false);
      }
    }
  }

  private updateTitanDynamicVisuals(timeSec: number, wakeSurge = 0): void {
    const inDanger = wakeSurge === 0 && this.currentMaxDangerRatio > 0;
    const oneLeft = wakeSurge === 0 && this.titanGoalSlots.filter((s) => !s.collected).length === 1;
    const bg = this.titanBeaconsGfx;
    bg.clear();
    const speed = wakeSurge > 0 ? 18 : inDanger ? 14 : oneLeft ? 9 : 4.2;
    [74, 466].forEach((bx, idx) => {
      const phase = timeSec * speed + idx * Math.PI;
      const pulse = 0.5 + 0.5 * Math.sin(phase);
      const by = 70;

      const coneAlpha = (0.1 + pulse * 0.2) * (wakeSurge > 0 ? 1.8 : inDanger ? 1.45 : 1);
      const dir = Math.sin(phase * 0.85);
      const coneColor = wakeSurge > 0 ? 0x33f2ff : inDanger ? 0xff3b3b : oneLeft ? 0x4df5ff : 0xff9f1a;
      bg.fillStyle(coneColor, Math.min(0.45, coneAlpha));
      bg.beginPath();
      bg.moveTo(bx, by);
      bg.lineTo(bx + dir * 42 - 18, by - 40);
      bg.lineTo(bx + dir * 42 + 18, by - 40);
      bg.closePath();
      bg.fillPath();

      bg.fillStyle(
        wakeSurge > 0 ? 0x70fbff : inDanger ? 0xff5252 : 0xffaa2b,
        0.28 + pulse * 0.35
      );
      bg.fillCircle(bx, by, 12 + pulse * 3.5);
      bg.fillStyle(
        wakeSurge > 0
          ? 0xd9ffff
          : inDanger
            ? pulse > 0.5
              ? 0xffa6a6
              : 0xd92626
            : pulse > 0.5
              ? 0xffe27a
              : 0xc46314,
        1
      );
      bg.fillCircle(bx, by, 7.5);
      bg.lineStyle(2, 0x1f1408, 1);
      bg.strokeCircle(bx, by, 7.5);
    });

    const eg = this.titanEyeGfx;
    eg.clear();
    const eyeBaseX = 270;
    const eyeBaseY = 94;

    const targetX =
      inDanger && this.currentDangerEyeX !== null
        ? this.currentDangerEyeX
        : this.magnetPart
          ? this.magnetPart.body.position.x
          : this.clawX;
    this.eyeLookX += (targetX - this.eyeLookX) * 0.12;
    const offsetX = Phaser.Math.Clamp(((this.eyeLookX - 270) / 220) * 16, -16, 16);
    const ex = eyeBaseX + offsetX;
    const ey = eyeBaseY;

    const eyeColor =
      wakeSurge > 0
        ? 0xe0ffff
        : inDanger
          ? 0xff4545
          : oneLeft
            ? 0x75fbff
            : this.titanDef.eyeColor;
    const openScale = inDanger ? 1.12 : Math.max(0.08, 1 - this.eyeBlinkProgress);
    const radius = 14 + wakeSurge * 8 + (inDanger ? 2.5 : 0);

    eg.fillStyle(eyeColor, 0.18 + wakeSurge * 0.38 + (inDanger ? 0.18 : 0));
    eg.fillEllipse(ex, ey, radius * 2.8 * (1 + wakeSurge * 0.4), radius * 2.1 * openScale);

    eg.fillStyle(inDanger ? 0x330b0b : 0x0b2a36, 1);
    eg.fillEllipse(ex, ey, radius * 1.45, radius * 1.32 * openScale);
    eg.lineStyle(2.8, eyeColor, 0.9);
    eg.strokeEllipse(ex, ey, radius * 1.45, radius * 1.32 * openScale);

    eg.fillStyle(eyeColor, 1);
    eg.fillEllipse(ex, ey, radius * 0.96, radius * 0.94 * openScale);

    if (openScale > 0.25) {
      eg.fillStyle(0xffffff, 1);
      eg.fillEllipse(ex, ey, radius * 0.44, radius * 0.42 * openScale);
    }

    if (wakeSurge > 0.15) {
      eg.lineStyle(3, 0xa8ffff, 0.85);
      for (const slot of this.titanGoalSlots) {
        this.drawJaggedBolt(eg, slot.slotX, slot.slotY - 12, ex, ey + 8, 4, 8);
      }
    }
  }

  private buildBin(): void {
    const { left, right } = BIN_GEOMETRY;
    this.binContainer = this.add.container(0, 0);
    this.binFrameGfx = this.add.graphics();
    this.cryoGfx = this.add.graphics();
    this.dangerWashGfx = this.add.graphics();
    this.dangerLineGfx = this.add.graphics();

    this.redrawBinFrame();

    // Put limit/pressure pills ABOVE fxGfx (depth 31) so pulsing red overflow rings never cover them
    this.crusherLimitBg = this.add.graphics().setDepth(30);
    this.crusherPressureBg = this.add.graphics().setDepth(30);

    this.crusherLimitLabel = this.add
      .text(left + 26, BIN_GEOMETRY.baseCrusherLineY - 19, 'CRUSHER LIMIT', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#ff9696',
      })
      .setDepth(31)
      .setAlpha(0.95);

    this.crusherPressureLabel = this.add
      .text(right - 26, BIN_GEOMETRY.baseCrusherLineY - 19, '', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#ffbe8a',
      })
      .setOrigin(1, 0)
      .setDepth(31)
      .setAlpha(0.95);

    this.dropsLeftText = this.add
      .text(right - 6, BIN_GEOMETRY.clawRailY - 18, '', {
        fontFamily: FONT_MONO,
        fontSize: '9.5px',
        fontStyle: 'bold',
        color: '#ffe082',
      })
      .setOrigin(1, 0.5)
      .setVisible(LOSE_CONFIG.maxDropsAllowed !== null);

    this.binContainer.add([
      this.binFrameGfx,
      this.cryoGfx,
      this.dangerWashGfx,
      this.dangerLineGfx,
    ]);
    this.drawDangerLine(0);
  }

  private redrawBinFrame(): void {
    const { left, right, top, bottom, drawnWallThickness } = BIN_GEOMETRY;
    const theme = getThemeDef(this.saveData.selectedTheme);
    const g = this.binFrameGfx;
    g.clear();

    g.fillStyle(theme.binInner, 1);
    g.fillRect(left, top, right - left, bottom - top);

    // Subtle dark riveted interior grid
    g.lineStyle(1, theme.binGrid, 0.72);
    for (let gx = left + 80; gx < right; gx += 80) {
      g.lineBetween(gx, top, gx, bottom);
    }
    for (let gy = top + 80; gy < bottom; gy += 80) {
      g.lineBetween(left, gy, right, gy);
    }

    // Ambient wall shadows
    g.fillStyle(0x000000, 0.36);
    g.fillRect(left, top, 12, bottom - top);
    g.fillRect(right - 12, top, 12, bottom - top);
    g.fillRect(left, bottom - 10, right - left, 10);

    // Heavy riveted side walls & floor
    g.fillStyle(theme.wallFill, 1);
    g.fillRect(left - drawnWallThickness, top, drawnWallThickness, bottom - top + drawnWallThickness);
    g.fillRect(right, top, drawnWallThickness, bottom - top + drawnWallThickness);
    g.fillRect(
      left - drawnWallThickness,
      bottom,
      right - left + drawnWallThickness * 2,
      drawnWallThickness
    );

    g.fillStyle(theme.wallEdge, 0.85);
    g.fillRect(left - 4, top, 4, bottom - top);
    g.fillRect(right, top, 4, bottom - top);
    g.fillRect(left, bottom, right - left, 4);

    g.lineStyle(3, 0x0d1217, 1);
    g.strokeRect(
      left - drawnWallThickness,
      top,
      drawnWallThickness,
      bottom - top + drawnWallThickness
    );
    g.strokeRect(right, top, drawnWallThickness, bottom - top + drawnWallThickness);
    g.strokeRect(
      left - drawnWallThickness,
      bottom,
      right - left + drawnWallThickness * 2,
      drawnWallThickness
    );

    // Hazard stripe band along outer floor
    const hazardY = bottom + 4;
    g.fillStyle(0x1f2226, 1);
    g.fillRect(left - 8, hazardY, right - left + 16, 11);
    g.fillStyle(theme.hazardColor, 0.92);
    for (let hx = left - 6; hx < right; hx += 22) {
      g.beginPath();
      g.moveTo(hx, hazardY + 11);
      g.lineTo(hx + 7, hazardY);
      g.lineTo(hx + 15, hazardY);
      g.lineTo(hx + 8, hazardY + 11);
      g.closePath();
      g.fillPath();
    }

    // Side rivets & flared top lip flanges
    [left - drawnWallThickness, right].forEach((wx) => {
      g.fillStyle(theme.wallEdge, 0.9);
      g.fillRect(wx - 4, top - 6, drawnWallThickness + 8, 12);
      g.lineStyle(2.5, 0x0f141a, 1);
      g.strokeRect(wx - 4, top - 6, drawnWallThickness + 8, 12);
      for (let ry = top + 34; ry < bottom; ry += 58) {
        g.fillStyle(0x14191f, 1);
        g.fillCircle(wx + drawnWallThickness / 2, ry, 3.2);
      }
    });
  }

  private buildOverdriveBar(): void {
    this.overdriveGfx = this.add.graphics().setDepth(29);
    this.overdriveLabelBg = this.add.graphics().setDepth(30);
    this.overdriveLabelText = this.add
      .text(GAME_WIDTH / 2, BIN_GEOMETRY.top + 19, 'OVERDRIVE 0%', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#9db4c4',
      })
      .setOrigin(0.5)
      .setDepth(31);
  }

  private buildComboHud(): void {
    this.comboHudContainer = this.add
      .container(BIN_GEOMETRY.right - 66, BIN_GEOMETRY.top + 22)
      .setDepth(32)
      .setVisible(false);
    this.comboHudBg = this.add.graphics();
    this.comboHudText = this.add
      .text(0, -1, '2× CHAIN', {
        fontFamily: FONT_BOLD,
        fontSize: '10.5px',
        color: '#ffe57f',
      })
      .setOrigin(0.5);
    this.comboHudContainer.add([this.comboHudBg, this.comboHudText]);
  }

  private drawComboHud(): void {
    const elapsed = this.simTimeMs - this.lastMergeTimeMs;
    const active =
      this.gameState === 'playing' &&
      this.combo >= 2 &&
      elapsed <= PHYSICS_CONFIG.comboWindowMs;

    if (!active) {
      this.comboHudContainer.setVisible(false);
      return;
    }

    this.comboHudContainer.setVisible(true);
    this.comboHudContainer.setPosition(
      BIN_GEOMETRY.right - 66 + this.binContainer.x,
      BIN_GEOMETRY.top + 22 + this.binContainer.y
    );

    const ratio = Phaser.Math.Clamp(1 - elapsed / PHYSICS_CONFIG.comboWindowMs, 0, 1);
    const label =
      this.combo >= 5
        ? `${this.combo}× FEVER!`
        : this.combo === 4
          ? '4× MEGA!'
          : this.combo === 3
            ? '3× WELD!'
            : '2× CHAIN';

    const borderCol = this.combo >= 4 ? 0xffe56b : this.combo === 3 ? 0x66fbff : 0x36c7e0;
    this.comboHudText.setText(label).setColor(this.combo >= 4 ? '#ffe985' : '#94f8ff');

    const g = this.comboHudBg;
    g.clear();
    g.fillStyle(0x091620, 0.94);
    g.fillRoundedRect(-52, -11, 104, 22, 8);
    g.lineStyle(1.6, borderCol, 0.95);
    g.strokeRoundedRect(-52, -11, 104, 22, 8);

    const barW = Math.round(92 * ratio);
    if (barW > 1) {
      g.fillStyle(borderCol, 0.9);
      g.fillRoundedRect(-46, 6.5, barW, 2.5, 1.2);
    }
  }

  private drawOverdriveBar(): void {
    const { left, right, top } = BIN_GEOMETRY;
    const x = left + 12 + this.binContainer.x;
    const y = top + 3 + this.binContainer.y;
    const w = right - left - 24;
    const h = 7;

    const active = this.overdriveTimerMs > 0;
    const ratio = active
      ? Phaser.Math.Clamp(this.overdriveTimerMs / PHYSICS_CONFIG.overdriveDurationMs, 0, 1)
      : Phaser.Math.Clamp(this.overdriveCharge / 100, 0, 1);

    const g = this.overdriveGfx;
    g.clear();
    g.fillStyle(0x070d12, 0.92);
    g.fillRoundedRect(x, y, w, h, 3.5);
    g.lineStyle(1, active ? 0xffdf7a : 0x2a3b47, 0.9);
    g.strokeRoundedRect(x, y, w, h, 3.5);

    const fillW = Math.round((w - 2) * ratio);
    if (fillW > 2) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.018);
      const col = active ? (pulse > 0.5 ? 0xffe46b : 0xff9a2e) : ratio > 0.72 ? 0xffb336 : 0x36c7e0;
      g.fillStyle(col, active ? 1 : 0.9);
      g.fillRoundedRect(x + 1, y + 1, fillW, h - 2, 2.5);
    }

    // Golden shimmer border along the bin rim during active Overdrive!
    if (active) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.02);
      g.lineStyle(3, 0xffd85c, 0.35 + pulse * 0.45);
      g.strokeRect(
        left + 2 + this.binContainer.x,
        top + 2 + this.binContainer.y,
        right - left - 4,
        BIN_GEOMETRY.bottom - top - 4
      );
    }

    const bg = this.overdriveLabelBg;
    bg.clear();
    const labelY = top + 19 + this.binContainer.y;
    const labelX = GAME_WIDTH / 2 + this.binContainer.x;
    this.overdriveLabelText.setPosition(labelX, labelY);

    if (active) {
      const secs = (this.overdriveTimerMs / 1000).toFixed(1);
      this.overdriveLabelText.setText(`OVERDRIVE ×2! ${secs}s`).setColor('#ffe875');
      const pw = Math.max(122, this.overdriveLabelText.width + 18);
      bg.fillStyle(0x291a04, 0.94);
      bg.fillRoundedRect(labelX - pw / 2, labelY - 7.5, pw, 15, 7.5);
      bg.lineStyle(1.4, 0xffd85c, 0.95);
      bg.strokeRoundedRect(labelX - pw / 2, labelY - 7.5, pw, 15, 7.5);
    } else if (this.overdriveCharge >= 15) {
      this.overdriveLabelText.setText(`OVERDRIVE ${Math.round(this.overdriveCharge)}%`).setColor('#a6def0');
      const pw = Math.max(96, this.overdriveLabelText.width + 14);
      bg.fillStyle(0x09131c, 0.86);
      bg.fillRoundedRect(labelX - pw / 2, labelY - 7, pw, 14, 7);
    } else {
      this.overdriveLabelText.setText('');
    }
  }

  private activateOverdrive(): void {
    this.overdriveCharge = 0;
    this.overdriveTimerMs = PHYSICS_CONFIG.overdriveDurationMs;
    this.audio.playOverdriveStart();
    haptics.overdrive();
    this.cameras.main.flash(180, 255, 220, 120, false);
    this.cameras.main.shake(180, 0.006);
    this.spawnShockwave(GAME_WIDTH / 2, BIN_GEOMETRY.top + 80, 24, 240, 0xffd85c, 6);
    this.showFloatingTip(
      GAME_WIDTH / 2,
      BIN_GEOMETRY.top + 100,
      'OVERDRIVE ×2!  2× PTS · 0.5× DRAIN',
      '#ffe875'
    );
    this.unlockAchievement('overdrive');
    this.drawOverdriveBar();
  }

  private drawDangerLine(maxRatio: number): void {
    const { left, right, top } = BIN_GEOMETRY;
    const lineY = this.crusherLineY;
    const pressDrop = this.visualCrusherPressurePx;

    this.dangerWashGfx.clear();
    this.dangerLineGfx.clear();

    // Subtle hydraulic ceiling wash showing lowered Crusher Press zone
    if (pressDrop > 2 || maxRatio > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.018);
      const washAlpha = Math.min(
        0.34,
        (pressDrop > 2 ? 0.09 : 0) + maxRatio * 0.22 + (maxRatio > 0 ? pulse * 0.08 : 0)
      );
      this.dangerWashGfx.fillStyle(0xff2e2e, washAlpha);
      this.dangerWashGfx.fillRect(left, top, right - left, lineY - top);

      // Side hydraulic press piston struts descending to lineY
      if (pressDrop > 2) {
        this.dangerWashGfx.fillStyle(0x4b5563, 0.9);
        this.dangerWashGfx.fillRect(left, top, 12, lineY - top);
        this.dangerWashGfx.fillRect(right - 12, top, 12, lineY - top);
        this.dangerWashGfx.fillStyle(0xd94545, 0.9);
        this.dangerWashGfx.fillRect(left, lineY - 8, 16, 8);
        this.dangerWashGfx.fillRect(right - 16, lineY - 8, 16, 8);
      }
    }

    // Bin inner adrenaline crimson vignette when a part nears overflow
    if (maxRatio > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * (0.016 + maxRatio * 0.025));
      const edgeAlpha = Math.min(0.65, 0.22 + maxRatio * 0.35 + pulse * 0.14);
      this.dangerWashGfx.lineStyle(12, 0xff2626, edgeAlpha);
      this.dangerWashGfx.strokeRect(
        left + 6,
        top + 6,
        right - left - 12,
        BIN_GEOMETRY.bottom - top - 12
      );
      this.dangerWashGfx.lineStyle(3.5, 0xff9e9e, edgeAlpha * 0.9);
      this.dangerWashGfx.strokeRect(
        left + 2,
        top + 2,
        right - left - 4,
        BIN_GEOMETRY.bottom - top - 4
      );
    }

    const lineColor = maxRatio > 0 ? 0xff4242 : pressDrop > 18 ? 0xff623b : 0xcf3838;
    const lineAlpha = maxRatio > 0 ? 0.96 : pressDrop > 18 ? 0.85 : 0.68;
    this.dangerLineGfx.lineStyle(maxRatio > 0 ? 3.5 : 2.5, lineColor, lineAlpha);

    const dash = 14;
    const gap = 10;
    for (let x = left + 4; x < right - 4; x += dash + gap) {
      this.dangerLineGfx.lineBetween(x, lineY, Math.min(x + dash, right - 4), lineY);
    }

    const labelY = lineY - 21 + this.binContainer.y;
    const offX = this.binContainer.x;
    this.crusherLimitLabel.setPosition(left + 26 + offX, labelY);
    this.crusherLimitBg.clear();
    this.crusherLimitBg.fillStyle(0x140b0c, 0.88);
    this.crusherLimitBg.fillRoundedRect(left + 21 + offX, labelY - 2, 82, 14, 4);

    this.crusherPressureLabel.setPosition(right - 26 + offX, labelY);
    this.crusherPressureBg.clear();
    if (this.hintBanner && this.hintBanner.visible) {
      this.hintBanner.y = lineY + 30;
    }
    if (this.crusherPressurePx >= 3) {
      const pct = Math.round((this.crusherPressurePx / BIN_GEOMETRY.maxCrusherDropPx) * 100);
      this.crusherPressureLabel.setText(`CRUSHER ${pct}%`);
      this.crusherPressureBg.fillStyle(0x18100a, 0.88);
      this.crusherPressureBg.fillRoundedRect(right - 98 + offX, labelY - 2, 77, 14, 4);
    } else {
      this.crusherPressureLabel.setText('');
    }
  }

  private drawCryoPlates(): void {
    const cg = this.cryoGfx;
    cg.clear();
    if (this.cryoPlates.length === 0) return;

    for (const plate of this.cryoPlates) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.006 + plate.pulseSeed);
      const x = plate.x - plate.w / 2;
      const y = plate.y - plate.h / 2;
      const alpha = plate.remainingMs < 3500 ? 0.25 + 0.4 * pulse : 0.34 + 0.1 * pulse;

      cg.fillStyle(0x28b8e5, alpha * 0.55);
      cg.fillRoundedRect(x, y, plate.w, plate.h, 10);
      cg.lineStyle(2.5, plate.hp === 1 ? 0xd9fbff : 0x5be4ff, 0.85);
      cg.strokeRoundedRect(x, y, plate.w, plate.h, 10);

      // Diagonal frost crystal lines
      cg.lineStyle(1.5, 0xcff8ff, 0.55);
      cg.lineBetween(x + 12, y + plate.h - 8, x + 36, y + 8);
      cg.lineBetween(x + plate.w - 38, y + plate.h - 8, x + plate.w - 12, y + 10);

      // Cracks when weakened to 1 HP
      if (plate.hp === 1) {
        cg.lineStyle(2, 0xffffff, 0.9);
        cg.beginPath();
        cg.moveTo(plate.x - 14, plate.y - plate.h * 0.4);
        cg.lineTo(plate.x + 2, plate.y);
        cg.lineTo(plate.x - 6, plate.y + plate.h * 0.38);
        cg.strokePath();
      }
    }
  }

  private buildClaw(): void {
    const railGfx = this.add.graphics();
    const { left, right, clawRailY } = BIN_GEOMETRY;
    railGfx.fillStyle(0x2a333d, 1);
    railGfx.fillRect(left - 8, clawRailY - 6, right - left + 16, 12);
    railGfx.fillStyle(0x526170, 1);
    railGfx.fillRect(left - 8, clawRailY - 6, right - left + 16, 3.5);
    railGfx.lineStyle(2, 0x0f141a, 1);
    railGfx.strokeRect(left - 8, clawRailY - 6, right - left + 16, 12);

    [left - 14, right].forEach((bx) => {
      railGfx.fillStyle(0xd98a26, 1);
      railGfx.fillRect(bx, clawRailY - 9, 14, 18);
      railGfx.lineStyle(2, 0x17120a, 1);
      railGfx.strokeRect(bx, clawRailY - 9, 14, 18);
    });

    this.aimGuideGfx = this.add.graphics();

    this.clawContainer = this.add.container(this.clawX, clawRailY);
    this.clawJawsGfx = this.add.graphics();
    this.clawPartSprite = this.add.sprite(
      0,
      BIN_GEOMETRY.clawDropY - clawRailY,
      partTextureKey(0)
    );
    this.clawPartSprite.setScale(0.5);
    this.clawStatusGfx = this.add.graphics();

    this.clawContainer.add([this.clawPartSprite, this.clawStatusGfx, this.clawJawsGfx]);
    this.drawClawJaws(false, 17);
  }

  private buildHoldPod(): void {
    const pod = this.add.container(53, 238).setDepth(26);
    this.holdCardGfx = this.add.graphics();
    this.holdIconSprite = this.add
      .sprite(0, 6, partTextureKey(0))
      .setScale(0.32)
      .setVisible(false);
    this.holdStatusGfx = this.add.graphics();
    const label = this.add
      .text(0, -13, 'HOLD [C]', {
        fontFamily: FONT_MONO,
        fontSize: '7.5px',
        fontStyle: 'bold',
        color: '#9eeeff',
      })
      .setOrigin(0.5);
    pod.add([this.holdCardGfx, this.holdIconSprite, this.holdStatusGfx, label]);
    pod
      .setSize(60, 40)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        this.audio.unlock();
        this.ensureGameplayStarted();
        this.swapHoldSlot();
      });
    this.drawHoldPod();
  }

  private drawHoldPod(): void {
    const theme = getThemeDef(this.saveData.selectedTheme);
    const g = this.holdCardGfx;
    g.clear();
    const locked = this.holdUsedThisDrop;
    g.fillStyle(locked ? 0x181c21 : 0x112029, 0.96);
    g.fillRoundedRect(-30, -20, 60, 40, 9);
    g.lineStyle(2, locked ? 0x4c5864 : theme.hazardColor, locked ? 0.65 : 0.9);
    g.strokeRoundedRect(-30, -20, 60, 40, 9);

    g.fillStyle(0x091118, 1);
    g.fillCircle(0, 6, 11.5);

    const sg = this.holdStatusGfx;
    sg.clear();
    if (this.holdSlot) {
      const def = getPartDef(this.holdSlot.tier);
      const scale = (9.5 / def.radius) * 0.5;
      this.holdIconSprite
        .setTexture(partTextureKey(this.holdSlot.tier))
        .setScale(scale)
        .setAlpha(locked ? 0.45 : 1)
        .setVisible(true);
      if (this.holdSlot.isRusty) {
        sg.lineStyle(2, 0xe0702b, 0.95);
        sg.strokeCircle(0, 6, 11);
      } else if (this.holdSlot.isVolatile) {
        sg.lineStyle(2, 0xffbe33, 0.95);
        sg.strokeCircle(0, 6, 11);
      }
    } else {
      this.holdIconSprite.setVisible(false);
    }
  }

  private swapHoldSlot(): void {
    if (this.gameState !== 'playing' || this.clawCooldownMs > 0 || this.holdUsedThisDrop) {
      return;
    }
    this.holdUsedThisDrop = true;
    const prevCurrent: HoldSlotItem = {
      tier: this.currentDropTier,
      isRusty: this.currentDropRusty,
      isVolatile: this.currentDropVolatile,
    };

    if (this.holdSlot === null) {
      this.holdSlot = prevCurrent;
      this.advanceDropQueue();
      this.showFloatingTip(78, BIN_GEOMETRY.top + 48, 'Part stored in HOLD!', '#9eeeff');
    } else {
      const saved = this.holdSlot;
      this.holdSlot = prevCurrent;
      this.currentDropTier = saved.tier;
      this.currentDropRusty = saved.isRusty;
      this.currentDropVolatile = saved.isVolatile;
      this.clawTargetX = this.clampClawX(this.clawTargetX, this.currentDropTier);
      this.refreshClawSprite();
      this.showFloatingTip(78, BIN_GEOMETRY.top + 48, 'Swapped from HOLD!', '#ffe082');
    }

    this.audio.playHoldSwap();
    haptics.swap();
    this.drawHoldPod();
  }

  private drawClawJaws(open: boolean, radius: number): void {
    const g = this.clawJawsGfx;
    g.clear();
    const dropOffset = BIN_GEOMETRY.clawDropY - BIN_GEOMETRY.clawRailY;
    const spread = open ? radius + 11 : Math.max(14, radius * 0.72);

    g.fillStyle(0x4b5763, 1);
    g.fillRoundedRect(-20, -11, 40, 20, 5);
    g.lineStyle(2.5, 0x11161c, 1);
    g.strokeRoundedRect(-20, -11, 40, 20, 5);

    const ledColor = open
      ? 0xff9a36
      : this.magnetPolarity === 'repel'
        ? 0xff6b35
        : 0x33f0ff;
    g.fillStyle(ledColor, 1);
    g.fillCircle(0, -1, 4);

    g.fillStyle(0x9aa6b2, 1);
    g.fillRect(-4.5, 9, 9, 18);
    g.lineStyle(2, 0x12181e, 1);
    g.strokeRect(-4.5, 9, 9, 18);

    g.fillStyle(0x3a434d, 1);
    g.fillRoundedRect(-17, 22, 34, 8, 4);
    g.strokeRoundedRect(-17, 22, 34, 8, 4);

    [-1, 1].forEach((dir) => {
      g.lineStyle(5, 0x11161c, 1);
      g.beginPath();
      g.moveTo(dir * 12, 28);
      g.lineTo(dir * (spread + 5), dropOffset - 5);
      g.lineTo(dir * (spread - 2), dropOffset + 9);
      g.strokePath();

      g.lineStyle(2.8, 0xbec9d4, 1);
      g.beginPath();
      g.moveTo(dir * 12, 28);
      g.lineTo(dir * (spread + 5), dropOffset - 5);
      g.lineTo(dir * (spread - 2), dropOffset + 9);
      g.strokePath();
    });

    // Telegraph Rusty or Volatile coating directly on the held claw part!
    const sg = this.clawStatusGfx;
    sg.clear();
    if (!open && this.clawCooldownMs <= 0) {
      if (this.currentDropRusty) {
        this.drawRustRing(sg, 0, dropOffset, radius, 0);
      } else if (this.currentDropVolatile) {
        this.drawVolatileRing(sg, 0, dropOffset, radius, 0.25);
      }
    }
  }

  private buildEffects(): void {
    this.magnetFieldGfx = this.add.graphics().setDepth(9);
    const maskShape = this.make.graphics({});
    maskShape.fillStyle(0xffffff);
    maskShape.fillRect(
      BIN_GEOMETRY.left,
      BIN_GEOMETRY.top,
      BIN_GEOMETRY.right - BIN_GEOMETRY.left,
      BIN_GEOMETRY.bottom - BIN_GEOMETRY.top
    );
    this.magnetMaskShape = maskShape;
    this.magnetFieldGfx.setMask(maskShape.createGeometryMask());

    this.fxGfx = this.add.graphics().setDepth(28);
    this.laserGfx = this.add.graphics().setDepth(32);
    this.wakeOverlayGfx = this.add.graphics().setDepth(38);

    this.sparkEmitter = this.add
      .particles(0, 0, 'fx_spark', {
        emitting: false,
        lifespan: { min: 220, max: 460 },
        speed: { min: 90, max: 320 },
        scale: { start: 0.9, end: 0.05 },
        alpha: { start: 1, end: 0 },
        gravityY: 420,
        blendMode: Phaser.BlendModes.ADD,
      })
      .setDepth(34);

    this.shardEmitter = this.add
      .particles(0, 0, 'fx_shard', {
        emitting: false,
        lifespan: { min: 260, max: 520 },
        speed: { min: 140, max: 390 },
        rotate: { min: 0, max: 360 },
        scale: { start: 1.0, end: 0.15 },
        gravityY: 480,
        tint: [0xfff0a3, 0xffaa44, 0x70f8ff],
        blendMode: Phaser.BlendModes.ADD,
      })
      .setDepth(34);

    this.smokeEmitter = this.add
      .particles(0, 0, 'fx_smoke', {
        emitting: false,
        lifespan: { min: 450, max: 900 },
        speed: { min: 20, max: 70 },
        scale: { start: 0.45, end: 1.35 },
        alpha: { start: 0.42, end: 0 },
        gravityY: -65,
      })
      .setDepth(18);

    this.cyanEmitter = this.add
      .particles(0, 0, 'fx_glow_cyan', {
        emitting: false,
        lifespan: { min: 260, max: 500 },
        speed: { min: 40, max: 180 },
        scale: { start: 0.45, end: 0.05 },
        alpha: { start: 0.85, end: 0 },
        blendMode: Phaser.BlendModes.ADD,
      })
      .setDepth(33);

    this.rustEmitter = this.add
      .particles(0, 0, 'fx_rust', {
        emitting: false,
        lifespan: { min: 280, max: 540 },
        speed: { min: 70, max: 210 },
        rotate: { min: 0, max: 360 },
        scale: { start: 0.85, end: 0.2 },
        gravityY: 360,
      })
      .setDepth(34);

    this.iceEmitter = this.add
      .particles(0, 0, 'fx_ice', {
        emitting: false,
        lifespan: { min: 320, max: 620 },
        speed: { min: 100, max: 290 },
        rotate: { min: 0, max: 360 },
        scale: { start: 1.0, end: 0.2 },
        gravityY: 440,
      })
      .setDepth(34);

    this.wakeBanner = this.add.container(GAME_WIDTH / 2, 560).setDepth(42).setVisible(false);
    const bg = this.add.graphics();
    bg.fillStyle(0x09161f, 0.94);
    bg.fillRoundedRect(-208, -62, 416, 124, 16);
    bg.lineStyle(4, 0x36eeff, 1);
    bg.strokeRoundedRect(-208, -62, 416, 124, 16);
    this.wakeBannerTitle = this.add
      .text(0, -18, 'TITAN AWOKEN!', {
        fontFamily: FONT_BOLD,
        fontSize: '34px',
        color: '#8cfaff',
        stroke: '#041f29',
        strokeThickness: 6,
      })
      .setOrigin(0.5);
    this.wakeBannerSub = this.add
      .text(0, 26, '+55 SCRAP  •  +900 PTS', {
        fontFamily: FONT_MONO,
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#ffdb6e',
      })
      .setOrigin(0.5);
    this.wakeBanner.add([bg, this.wakeBannerTitle, this.wakeBannerSub]);
  }

  // ---------------------------------------------------------------------------
  // HUD & Bottom Bar (with Magnet Polarity Toggle & Overcharge Glow)
  // ---------------------------------------------------------------------------

  private buildHUD(): void {
    const barGfx = this.add.graphics().setDepth(20);
    barGfx.fillStyle(0x10151c, 0.95);
    barGfx.fillRect(0, 0, GAME_WIDTH, 58);
    barGfx.lineStyle(2, 0x2d3845, 0.9);
    barGfx.lineBetween(0, 58, GAME_WIDTH, 58);

    const pauseBtn = this.makeIconButton(28, 29, 36, 38, () => {
      this.audio.unlock();
      this.audio.playClick();
      if (this.laserMode) {
        this.laserMode = false;
        this.updateToolButtons();
      } else if (this.gameState === 'playing') {
        this.openPauseModal();
      } else if (this.gameState === 'paused' && !this.guideModal) {
        this.closePauseModal();
      }
    });
    const pg = this.add.graphics();
    pg.fillStyle(0xdde6ed, 1);
    pg.fillRoundedRect(-6.5, -8, 4.5, 16, 1.5);
    pg.fillRoundedRect(2, -8, 4.5, 16, 1.5);
    pauseBtn.add(pg);
    pauseBtn.setDepth(25);

    this.scrapPill = this.add.container(95, 29).setDepth(25);
    const spGfx = this.add.graphics();
    spGfx.fillStyle(0x1b232c, 1);
    spGfx.fillRoundedRect(-43, -19, 86, 38, 10);
    spGfx.lineStyle(2, 0xd49a3a, 0.9);
    spGfx.strokeRoundedRect(-43, -19, 86, 38, 10);
    spGfx.fillStyle(0xe5ad45, 1);
    spGfx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = -28 + Math.cos(a) * 8.5;
      const py = Math.sin(a) * 8.5;
      if (i === 0) spGfx.moveTo(px, py);
      else spGfx.lineTo(px, py);
    }
    spGfx.closePath();
    spGfx.fillPath();
    spGfx.fillStyle(0x1b232c, 1);
    spGfx.fillCircle(-28, 0, 3.2);

    const scrapLabel = this.add
      .text(-13, -10, 'SCRAP', {
        fontFamily: FONT_MONO,
        fontSize: '7.5px',
        fontStyle: 'bold',
        color: '#d4b263',
      })
      .setOrigin(0, 0.5);
    this.scrapText = this.add
      .text(-13, 5, '0', {
        fontFamily: FONT_MONO,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#ffe08a',
      })
      .setOrigin(0, 0.5);
    this.scrapPill.add([spGfx, scrapLabel, this.scrapText]);

    const muteBtn = this.makeIconButton(165, 29, 42, 38, () => {
      this.audio.unlock();
      const muted = this.audio.toggleMute();
      this.saveData.muted = muted;
      platform.save(this.saveData);
      this.updateMuteLabel();
      if (!muted) this.audio.playClick();
    });
    this.muteLabel = this.add
      .text(0, 0, 'SOUND\nON', {
        fontFamily: FONT_MONO,
        fontSize: '8px',
        fontStyle: 'bold',
        align: 'center',
        lineSpacing: 1,
        color: '#8cf4ff',
      })
      .setOrigin(0.5);
    muteBtn.add(this.muteLabel);
    muteBtn.setDepth(25);
    this.updateMuteLabel();

    // Compact Parts Guide (?) button right beside Sound
    const guideBtn = this.makeIconButton(206, 29, 28, 38, () => {
      this.audio.unlock();
      this.audio.playClick();
      if (this.gameState === 'playing') {
        this.openPartsGuideModal('playing');
      } else if (this.gameState === 'paused') {
        this.openPartsGuideModal('paused');
      }
    });
    guideBtn.add(
      this.add
        .text(0, 0, '?', {
          fontFamily: FONT_BOLD,
          fontSize: '16px',
          color: '#ffe082',
        })
        .setOrigin(0.5)
    );
    guideBtn.setDepth(25);

    // NEXT preview bubble pod (top-center)
    const nextPod = this.add.container(274, 29).setDepth(25);
    const podGfx = this.add.graphics();
    podGfx.fillStyle(0x16212b, 1);
    podGfx.fillRoundedRect(-48, -23, 96, 46, 11);
    podGfx.lineStyle(2, 0x36c7e0, 0.85);
    podGfx.strokeRoundedRect(-48, -23, 96, 46, 11);
    nextPod.add(podGfx);
    nextPod.add(
      this.add
        .text(0, -16, 'NEXT', {
          fontFamily: FONT_MONO,
          fontSize: '8.5px',
          fontStyle: 'bold',
          color: '#7eefff',
        })
        .setOrigin(0.5)
    );

    const nextSlotSpecs = [
      { x: 0, y: 6, r: 14, scale: 0.34 },
      { x: -31, y: 7, r: 10, scale: 0.22 },
      { x: 31, y: 7, r: 10, scale: 0.22 },
    ];
    this.nextSlots = nextSlotSpecs.map((spec) => {
      const circle = this.add.graphics();
      circle.fillStyle(0x0c141c, 1);
      circle.fillCircle(spec.x, spec.y, spec.r);
      circle.lineStyle(1.5, 0x2c5666, 0.9);
      circle.strokeCircle(spec.x, spec.y, spec.r);
      const icon = this.add.sprite(spec.x, spec.y, partTextureKey(0)).setScale(spec.scale);
      nextPod.add([circle, icon]);
      return { circle, icon };
    });

    // SCORE & BEST plates (top-right)
    const scorePlate = this.add.container(376, 29).setDepth(25);
    const sg = this.add.graphics();
    sg.fillStyle(0x1b232c, 1);
    sg.fillRoundedRect(-48, -20, 96, 40, 10);
    sg.lineStyle(2, 0x3a4857, 1);
    sg.strokeRoundedRect(-48, -20, 96, 40, 10);
    scorePlate.add(sg);
    scorePlate.add(
      this.add
        .text(0, -11, 'SCORE', {
          fontFamily: FONT_MONO,
          fontSize: '8.5px',
          fontStyle: 'bold',
          color: '#91a4b8',
        })
        .setOrigin(0.5)
    );
    this.scoreText = this.add
      .text(0, 6, '0', {
        fontFamily: FONT_MONO,
        fontSize: '17px',
        fontStyle: 'bold',
        color: '#f2f7fa',
      })
      .setOrigin(0.5);
    scorePlate.add(this.scoreText);

    const bestPlate = this.add.container(480, 29).setDepth(25);
    const bg = this.add.graphics();
    bg.fillStyle(0x1b232c, 1);
    bg.fillRoundedRect(-50, -20, 100, 40, 10);
    bg.lineStyle(2, 0x6b5626, 1);
    bg.strokeRoundedRect(-50, -20, 100, 40, 10);
    bestPlate.add(bg);
    bestPlate.add(
      this.add
        .text(0, -11, 'BEST', {
          fontFamily: FONT_MONO,
          fontSize: '8.5px',
          fontStyle: 'bold',
          color: '#d4b263',
        })
        .setOrigin(0.5)
    );
    this.bestText = this.add
      .text(0, 6, '0', {
        fontFamily: FONT_MONO,
        fontSize: '17px',
        fontStyle: 'bold',
        color: '#ffe082',
      })
      .setOrigin(0.5);
    bestPlate.add(this.bestText);

    // Non-blocking progressive tutorial banner with SKIP button
    this.hintBanner = this.add
      .container(GAME_WIDTH / 2, BIN_GEOMETRY.baseCrusherLineY + 30)
      .setDepth(24);
    const hb = this.add.graphics();
    hb.fillStyle(0x09131c, 0.92);
    hb.fillRoundedRect(-216, -16, 432, 32, 16);
    hb.lineStyle(1.5, 0x36c7e0, 0.78);
    hb.strokeRoundedRect(-216, -16, 432, 32, 16);
    this.hintText = this.add
      .text(-22, 0, '1/4  Click or drag to drop a Bolt', {
        fontFamily: FONT_MONO,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#c9f8ff',
      })
      .setOrigin(0.5);
    const skipBtn = this.add.container(184, 0);
    const sb = this.add.graphics();
    sb.fillStyle(0x1f3342, 1);
    sb.fillRoundedRect(-24, -11, 48, 22, 11);
    sb.lineStyle(1, 0x5aa3ba, 0.9);
    sb.strokeRoundedRect(-24, -11, 48, 22, 11);
    skipBtn.add(sb);
    skipBtn.add(
      this.add
        .text(0, 0, 'SKIP', {
          fontFamily: FONT_MONO,
          fontSize: '8.5px',
          fontStyle: 'bold',
          color: '#a8e9ff',
        })
        .setOrigin(0.5)
    );
    skipBtn
      .setSize(48, 22)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        this.audio.unlock();
        this.audio.playClick();
        this.completeTutorial();
      });
    this.hintBanner.add([hb, this.hintText, skipBtn]);
  }

  private buildBottomBar(): void {
    const barY = 908;

    // 1. Magnet Battery Gauge Card + Polarity Toggle Pill
    const magContainer = this.add.container(138, barY).setDepth(25);
    this.magnetCardGfx = this.add.graphics();
    this.magnetBarGfx = this.add.graphics();

    const magTitle = this.add
      .text(-106, -18, 'MAGNET', {
        fontFamily: FONT_BOLD,
        fontSize: '13.5px',
        color: '#7ef3ff',
      })
      .setOrigin(0, 0.5);

    this.magnetCapText = this.add
      .text(-106, 22, 'HOLD PART', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#6ca8b5',
      })
      .setOrigin(0, 0.5);

    // Interactive Polarity Pill right inside Magnet card
    const polarityBtn = this.add.container(6, -18);
    this.polarityBtnGfx = this.add.graphics();
    this.polarityBtnText = this.add
      .text(0, 0, 'ATTR', {
        fontFamily: FONT_MONO,
        fontSize: '9.5px',
        fontStyle: 'bold',
        color: '#d9fdff',
      })
      .setOrigin(0.5);
    polarityBtn.add([this.polarityBtnGfx, this.polarityBtnText]);
    polarityBtn
      .setSize(66, 24)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        this.audio.unlock();
        this.toggleMagnetPolarity();
      });

    this.magnetPctText = this.add
      .text(106, -18, '100%', {
        fontFamily: FONT_MONO,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#d9fdff',
      })
      .setOrigin(1, 0.5);

    this.magnetBoostBtn = this.add.container(76, 22);
    const mbGfx = this.add.graphics();
    mbGfx.fillStyle(0x134a3c, 1);
    mbGfx.fillRoundedRect(-32, -8.5, 64, 17, 8.5);
    mbGfx.lineStyle(1.4, 0x3bf2a8, 0.95);
    mbGfx.strokeRoundedRect(-32, -8.5, 64, 17, 8.5);
    const mbTxt = this.add
      .text(0, 0, '+MAX (AD)', {
        fontFamily: FONT_MONO,
        fontSize: '7.5px',
        fontStyle: 'bold',
        color: '#b8ffdf',
      })
      .setOrigin(0.5);
    this.magnetBoostBtn.add([mbGfx, mbTxt]);
    this.magnetBoostBtn
      .setSize(68, 22)
      .setVisible(false)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        if (this.gameState !== 'playing' || platform.isAdPlaying) return;
        this.audio.unlock();
        void (async () => {
          const ok = await platform.rewarded('magnet_boost');
          if (!this.scene.isActive() || !ok) return;
          this.magnetBattery = this.magnetMaxBattery;
          this.magnetLowBeeped = false;
          this.activateOverdrive();
          this.drawMagnetGauge();
          this.audio.playUpgrade();
          platform.trackEvent('supply_ad_used', { placement: 'magnet_boost' });
          this.showFloatingTip(
            GAME_WIDTH / 2,
            BIN_GEOMETRY.bottom - 60,
            'MAX MAGNET + 2× OVERDRIVE!',
            '#7efce0'
          );
        })();
      });

    magContainer.add([
      this.magnetCardGfx,
      this.magnetBarGfx,
      magTitle,
      this.magnetCapText,
      polarityBtn,
      this.magnetPctText,
      this.magnetBoostBtn,
    ]);

    // 2. Shake Tool Button
    const shakeBtn = this.add.container(330, barY).setDepth(25);
    this.shakeBtnGfx = this.add.graphics();
    const shakeLabel = this.add
      .text(0, -12, 'SHAKE', {
        fontFamily: FONT_BOLD,
        fontSize: '15px',
        color: '#ffe2ad',
      })
      .setOrigin(0.5);
    this.shakeBadgeText = this.add
      .text(0, 14, 'x2', {
        fontFamily: FONT_MONO,
        fontSize: '12.5px',
        fontStyle: 'bold',
        color: '#ffcf6b',
      })
      .setOrigin(0.5);
    shakeBtn.add([this.shakeBtnGfx, shakeLabel, this.shakeBadgeText]);
    shakeBtn
      .setSize(124, 72)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        this.audio.unlock();
        this.triggerShakeTool();
      });

    // 3. Laser Tool Button
    const laserBtn = this.add.container(462, barY).setDepth(25);
    this.laserBtnGfx = this.add.graphics();
    const laserLabel = this.add
      .text(0, -14, 'LASER', {
        fontFamily: FONT_BOLD,
        fontSize: '15px',
        color: '#ffc4c4',
      })
      .setOrigin(0.5);
    this.laserStateText = this.add
      .text(0, 1, 'PICK PART', {
        fontFamily: FONT_MONO,
        fontSize: '8.5px',
        fontStyle: 'bold',
        color: '#ff9191',
      })
      .setOrigin(0.5);
    this.laserBadgeText = this.add
      .text(0, 17, 'x1', {
        fontFamily: FONT_MONO,
        fontSize: '11.5px',
        fontStyle: 'bold',
        color: '#ff9e9e',
      })
      .setOrigin(0.5);
    laserBtn.add([this.laserBtnGfx, laserLabel, this.laserStateText, this.laserBadgeText]);
    laserBtn
      .setSize(120, 72)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        this.audio.unlock();
        this.toggleLaserTool();
      });

    this.drawMagnetGauge();
    this.updateToolButtons();
  }

  private makeIconButton(
    x: number,
    y: number,
    w: number,
    h: number,
    onClick: () => void
  ): Phaser.GameObjects.Container {
    const c = this.add.container(x, y);
    const g = this.add.graphics();
    g.fillStyle(0x212a36, 1);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 9);
    g.lineStyle(2, 0x4b5b6e, 1);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 9);
    c.add(g);
    c.setSize(w, h)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        onClick();
      });
    return c;
  }

  private updateMuteLabel(): void {
    const muted = this.audio.isMuted();
    this.muteLabel.setText(muted ? 'SOUND\nOFF' : 'SOUND\nON');
    this.muteLabel.setColor(muted ? '#ff8e8e' : '#8cf4ff');
  }

  private toggleMagnetPolarity(): void {
    if (this.gameState !== 'playing') return;
    this.magnetPolarity = this.magnetPolarity === 'attract' ? 'repel' : 'attract';
    this.audio.playPolarityFlip(this.magnetPolarity === 'repel');
    if (this.magnetPolarity === 'repel' && this.tutorialStep === 3) {
      this.completeTutorial();
    }
    this.drawClawJaws(this.clawCooldownMs > 0, getPartDef(this.currentDropTier).radius);
    this.drawMagnetGauge();
    this.showFloatingTip(
      GAME_WIDTH / 2,
      BIN_GEOMETRY.bottom - 58,
      this.magnetPolarity === 'repel' ? 'PUSH MODE: Clears crowded stack' : 'PULL MODE: Draws matches together',
      this.magnetPolarity === 'repel' ? '#ffb085' : '#8cfaff'
    );
  }

  private drawMagnetGauge(): void {
    const curInt = Math.round(this.magnetBattery);
    const maxInt = Math.round(this.magnetMaxBattery);
    const ratio = Phaser.Math.Clamp(this.magnetBattery / this.magnetMaxBattery, 0, 1);
    const active = this.magnetPart !== null;
    const isRepel = this.magnetPolarity === 'repel';
    const isOver = ratio >= PHYSICS_CONFIG.magnetOverchargeRatio;

    const cardBorder = active
      ? isRepel
        ? 0xff703d
        : 0x3bf2ff
      : isRepel
        ? 0x87432a
        : 0x2f5363;

    const cg = this.magnetCardGfx;
    cg.clear();
    cg.fillStyle(active ? (isRepel ? 0x2e1710 : 0x102936) : 0x16202a, 1);
    cg.fillRoundedRect(-120, -36, 240, 72, 12);
    cg.lineStyle(active ? 3 : 2, cardBorder, 1);
    cg.strokeRoundedRect(-120, -36, 240, 72, 12);

    // Polarity toggle pill ("PULL" / "PUSH")
    const pg = this.polarityBtnGfx;
    pg.clear();
    pg.fillStyle(isRepel ? 0x5c2311 : 0x103542, 1);
    pg.fillRoundedRect(-30, -11, 60, 22, 11);
    pg.lineStyle(1.8, isRepel ? 0xff7c47 : 0x3be6ff, 1);
    pg.strokeRoundedRect(-30, -11, 60, 22, 11);
    this.polarityBtnText.setText(isRepel ? 'PUSH' : 'PULL');
    this.polarityBtnText.setColor(isRepel ? '#ffd1b5' : '#b8fbff');

    // Meter slot
    const bg = this.magnetBarGfx;
    bg.clear();
    bg.fillStyle(0x091118, 1);
    bg.fillRoundedRect(-106, -4, 212, 17, 5);
    bg.lineStyle(1.5, 0x223642, 1);
    bg.strokeRoundedRect(-106, -4, 212, 17, 5);

    let fillColor = isRepel ? 0xff703d : isOver ? 0x5ff7ff : 0x2ee6ff;
    if (ratio < 0.2) fillColor = 0xff4545;
    else if (ratio < 0.38 && !isRepel) fillColor = 0xffb336;

    const fillW = Math.max(0, Math.round(208 * ratio));
    if (fillW > 2) {
      bg.fillStyle(fillColor, active ? 1 : 0.9);
      bg.fillRoundedRect(-104, -2, fillW, 13, 3.5);
      bg.fillStyle(isOver ? 0xfff6bf : 0xffffff, isOver ? 0.44 : 0.26);
      bg.fillRect(-102, -0.5, Math.max(0, fillW - 4), 3);
    }

    // Overcharge threshold marker at 65%
    const notchX = -104 + Math.round(208 * PHYSICS_CONFIG.magnetOverchargeRatio);
    bg.lineStyle(2, 0xffdf7a, 0.95);
    bg.lineBetween(notchX, -6, notchX, 15);
    bg.fillStyle(0xffdf7a, 1);
    bg.fillTriangle(notchX, -8, notchX - 3.5, -3.5, notchX + 3.5, -3.5);

    // Cell dividers
    bg.lineStyle(1.5, 0x091118, 0.55);
    for (let sx = -54; sx <= 54; sx += 54) {
      bg.lineBetween(sx, -3, sx, 12);
    }

    // Concrete energy readout (e.g. "125/125") removes 100% vs CAP 125% ambiguity
    this.magnetPctText.setText(`${curInt}/${maxInt}`);
    this.magnetPctText.setColor(ratio < 0.2 ? '#ff8282' : isOver ? '#fff0a8' : '#d9fdff');

    const statusStr = active
      ? this.magnetOvercharged
        ? isRepel
          ? 'OVERCHARGED PUSH!'
          : 'OVERCHARGED PULL!'
        : isRepel
          ? 'Pushing scrap away'
          : 'Pulling matches'
      : this.magnetBoostBtn?.visible
        ? 'LOW BATTERY!'
        : isOver
          ? 'OVERCHARGE READY (65%+)'
          : this.magnetBattery < this.magnetMaxBattery
            ? 'Recharging… • Q: Pull/Push'
            : 'Hold part • Q: Pull/Push';
    if (this.magnetBoostBtn) {
      const showBoost = platform.adsEnabled && !active && ratio < 0.28;
      this.magnetBoostBtn.setVisible(showBoost);
    }
    this.magnetCapText.setText(statusStr);
    this.magnetCapText.setColor(
      active
        ? isRepel
          ? '#ffb18a'
          : '#80fbff'
        : this.magnetBoostBtn?.visible
          ? '#ff9d70'
          : isOver
            ? '#ffdf85'
            : '#7eb6c4'
    );
  }

  private updateToolButtons(): void {
    const shakeCharges = this.saveData.tools.shake;
    const shakeWithScrap = this.saveData.scrap >= TOOL_COSTS.shakeScrap;
    const shakeAdAvailable = shakeCharges <= 0 && !shakeWithScrap && platform.adsEnabled;
    const canUseShake = shakeCharges > 0 || shakeWithScrap || shakeAdAvailable;
    const sg = this.shakeBtnGfx;
    sg.clear();
    sg.fillStyle(shakeAdAvailable ? 0x16332a : canUseShake ? 0x2b2318 : 0x1a1a1d, 1);
    sg.fillRoundedRect(-62, -36, 124, 72, 12);
    sg.lineStyle(2.5, shakeAdAvailable ? 0x3bf2a8 : canUseShake ? 0xe0a136 : 0x45454a, 1);
    sg.strokeRoundedRect(-62, -36, 124, 72, 12);
    this.shakeBadgeText.setText(
      shakeCharges > 0
        ? `x${shakeCharges}`
        : shakeAdAvailable
          ? 'FREE +2 (AD)'
          : `${TOOL_COSTS.shakeScrap} SCRAP`
    );
    this.shakeBadgeText.setColor(
      shakeCharges > 0
        ? '#ffd778'
        : shakeAdAvailable
          ? '#8efce0'
          : shakeWithScrap
            ? '#ffe79c'
            : '#7a7a80'
    );

    const laserCharges = this.saveData.tools.laser;
    const laserWithScrap = this.saveData.scrap >= TOOL_COSTS.laserScrap;
    const laserAdAvailable = laserCharges <= 0 && !laserWithScrap && platform.adsEnabled;
    const canUseLaser = laserCharges > 0 || laserWithScrap || laserAdAvailable;
    const lg = this.laserBtnGfx;
    lg.clear();
    lg.fillStyle(
      this.laserMode
        ? 0x52171b
        : laserAdAvailable
          ? 0x16332a
          : canUseLaser
            ? 0x2b181b
            : 0x1a1a1d,
      1
    );
    lg.fillRoundedRect(-60, -36, 120, 72, 12);
    lg.lineStyle(
      this.laserMode ? 3.5 : 2.5,
      this.laserMode
        ? 0xff4d5a
        : laserAdAvailable
          ? 0x3bf2a8
          : canUseLaser
            ? 0xd94848
            : 0x45454a,
      1
    );
    lg.strokeRoundedRect(-60, -36, 120, 72, 12);
    this.laserStateText.setText(
      this.laserMode ? 'ARMED!' : laserAdAvailable ? 'FREE CHARGE' : 'PICK PART'
    );
    this.laserStateText.setColor(
      this.laserMode ? '#ffffff' : laserAdAvailable ? '#9cfce2' : '#ff9191'
    );
    this.laserBadgeText.setText(
      laserCharges > 0
        ? `x${laserCharges}`
        : laserAdAvailable
          ? '+1 LASER (AD)'
          : `${TOOL_COSTS.laserScrap} SCRAP`
    );
    this.laserBadgeText.setColor(
      laserCharges > 0
        ? '#ffb3b3'
        : laserAdAvailable
          ? '#8efce0'
          : laserWithScrap
            ? '#ffe79c'
            : '#7a7a80'
    );
  }

  private updateHUD(): void {
    this.scrapText.setText(`${this.saveData.scrap}`);
    this.scoreText.setText(`${this.score}`);
    if (this.score > this.saveData.highScore) {
      this.saveData.highScore = this.score;
    }
    this.bestText.setText(`${this.saveData.highScore}`);
    this.titanWokenText.setText(
      this.isEndlessMode
        ? `ENDLESS: ${this.runTitansWoken}`
        : `TITANS ${this.runTitansWoken}/${WIN_CONFIG.titansToWinRun}`
    );
    if (LOSE_CONFIG.maxDropsAllowed !== null) {
      const left = Math.max(0, LOSE_CONFIG.maxDropsAllowed - this.runDropsUsed);
      this.dropsLeftText.setVisible(true).setText(`DROPS: ${left}`);
      this.dropsLeftText.setColor(left <= 5 ? '#ff6b6b' : '#ffe082');
    } else {
      this.dropsLeftText.setVisible(false);
    }
    this.updateNextPreviewUI();
  }

  private updateNextPreviewUI(): void {
    const lv = this.saveData.upgrades.preview;
    const fitScale = (tier: number, visualRadius: number): number =>
      (visualRadius / getPartDef(tier).radius) * 0.5;

    const t0 = this.nextQueue[0] ?? 0;
    this.nextSlots[0].icon
      .setTexture(partTextureKey(t0))
      .setScale(fitScale(t0, 12))
      .setVisible(true)
      .setAlpha(1);
    this.nextSlots[0].circle.setAlpha(1);

    const t1 = this.nextQueue[1] ?? 0;
    if (lv >= 1) {
      this.nextSlots[1].icon
        .setTexture(partTextureKey(t1))
        .setScale(fitScale(t1, 8.2))
        .setVisible(true)
        .setAlpha(lv >= 2 ? 0.95 : 0.45);
      this.nextSlots[1].circle.setAlpha(lv >= 2 ? 1 : 0.55);
    } else {
      this.nextSlots[1].icon.setVisible(false);
      this.nextSlots[1].circle.setAlpha(0.18);
    }

    const t2 = this.nextQueue[2] ?? 0;
    if (lv >= 3) {
      this.nextSlots[2].icon
        .setTexture(partTextureKey(t2))
        .setScale(fitScale(t2, 8.2))
        .setVisible(true)
        .setAlpha(0.9);
      this.nextSlots[2].circle.setAlpha(1);
    } else {
      this.nextSlots[2].icon.setVisible(false);
      this.nextSlots[2].circle.setAlpha(0.18);
    }
  }

  // ---------------------------------------------------------------------------
  // Titan Load, Blueprints & Dynamic Crusher Pressure
  // ---------------------------------------------------------------------------

  private loadTitan(index: number, flashEffect: boolean): void {
    this.titanIndex = index;
    this.titanDef = getTitanDef(index);
    const waveFloorPx = Math.min(
      PHYSICS_CONFIG.crusherCarryOverMaxPx,
      index * PHYSICS_CONFIG.crusherCarryOverPerWavePx
    );
    this.crusherPressurePx = waveFloorPx;
    this.visualCrusherPressurePx = waveFloorPx;
    this.crusherReliefUsedPx = 0;
    this.crusherLowerWarnShown = false;
    this.dropsSinceCrusherStep = 0;
    this.lastDropX = null;
    this.sameSpotStreak = 0;
    this.cryoPlates = [];
    this.cryoSpawnTimerMs = 6500;
    this.drawCryoPlates();
    for (const obj of this.activeGoalFX) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.activeGoalFX = [];

    this.redrawTitanChassis(this.titanDef);
    this.titanCodeText.setText(
      this.runMode === 'daily'
        ? `DAILY • ${this.titanDef.code}`
        : `${this.titanDef.code} ${this.titanDef.name}`
    );
    this.titanWokenText.setText(
      this.isEndlessMode
        ? `ENDLESS: ${this.runTitansWoken}`
        : this.runMode === 'daily'
          ? `DAILY ${this.runTitansWoken}/${WIN_CONFIG.titansToWinRun}`
          : `TITANS ${this.runTitansWoken}/${WIN_CONFIG.titansToWinRun}`
    );
    this.rebuildBlueprintSlots(this.titanDef);

    if (this.titanDef.mutator !== 'none') {
      const mInfo = MUTATOR_INFO[this.titanDef.mutator];
      this.showFloatingTip(GAME_WIDTH / 2, BIN_GEOMETRY.baseCrusherLineY + 72, mInfo.hint, mInfo.color);
    }

    if (flashEffect) {
      this.cameras.main.flash(280, 120, 245, 255, false);
    }
  }

  private applyCrusherPressureDelta(baseDeltaPx: number, ignoreDampener = false): void {
    const mult = ignoreDampener
      ? 1
      : getCrusherPressureMultiplier(this.saveData.upgrades.dampener);
    let delta = baseDeltaPx > 0 ? baseDeltaPx * mult : baseDeltaPx;
    if (delta < 0) {
      const remainingRelief = Math.max(
        0,
        PHYSICS_CONFIG.crusherMaxReliefPerTitanPx - this.crusherReliefUsedPx
      );
      if (remainingRelief <= 0) return;
      delta = -Math.min(-delta, remainingRelief);
      this.crusherReliefUsedPx += -delta;
    }
    const prev = this.crusherPressurePx;
    this.crusherPressurePx = Phaser.Math.Clamp(
      this.crusherPressurePx + delta,
      0,
      BIN_GEOMETRY.maxCrusherDropPx
    );
    if (this.crusherPressurePx > prev + 0.5) {
      this.audio.playCrusherStep();
      this.cameras.main.shake(90, 0.0022);
      if (!this.crusherLowerWarnShown) {
        this.crusherLowerWarnShown = true;
        this.showFloatingTip(
          GAME_WIDTH / 2,
          this.crusherLineY + 52,
          'Crusher lowering! 3× Combo eases it',
          '#ffbe8a'
        );
      }
    }
  }

  private checkSlotUnlocks(forgedTier: number, currentCombo: number): void {
    for (const slot of this.titanGoalSlots) {
      if (!slot.locked || slot.collected) continue;
      const lock = slot.def.lock;
      if (!lock) {
        slot.locked = false;
        continue;
      }

      const unlocked =
        (lock.kind === 'combo' && currentCombo >= lock.minCombo) ||
        (lock.kind === 'feed_tier' && forgedTier >= lock.tier);

      if (unlocked) {
        slot.locked = false;
        this.audio.playSlotUnlock();
        this.cyanEmitter.explode(14, slot.slotX, slot.slotY);
        this.sparkEmitter.explode(10, slot.slotX, slot.slotY);
        this.showFloatingTip(
          slot.slotX,
          slot.slotY + 26,
          'UNLOCKED!',
          '#ffe082'
        );
        this.redrawGoalSlots();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Unified Input (Mouse + Touch + Double-Tap Polarity + Keyboard)
  // ---------------------------------------------------------------------------

  private setupInput(): void {
    this.input.mouse?.disableContextMenu();

    this.input.on(
      'pointerdown',
      (pointer: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
        this.audio.unlock();
        if (platform.isAdPlaying) return;
        if (this.gameState !== 'playing') return;
        if (this.uiBlockTimerMs > 0 || currentlyOver.length > 0) return;
        if (this.activePointerId !== null) return;
        this.ensureGameplayStarted();

        // Desktop right-click flips magnet polarity immediately!
        if (pointer.rightButtonDown()) {
          this.toggleMagnetPolarity();
          return;
        }

        this.lastPointerX = pointer.x;
        this.lastPointerY = pointer.y;

        if (pointer.y < 62 || pointer.y > 860) return;

        this.activePointerId = pointer.id;

        // 1. Laser targeting mode
        if (this.laserMode) {
          const hit = this.findPartAtPoint(pointer.x, pointer.y, true, 16);
          if (hit) {
            this.fireLaserAtPart(hit);
          } else if (pointer.y < BIN_GEOMETRY.top - 20) {
            this.laserMode = false;
            this.updateToolButtons();
          }
          this.activePointerId = null;
          return;
        }

        // 2. Potential Magnet hold on settled part inside bin (only engages after 175ms steady hold;
        //    quick taps or horizontal drags always drop the overhead claw piece reliably!)
        if (
          pointer.y >= BIN_GEOMETRY.top &&
          pointer.y <= BIN_GEOMETRY.bottom &&
          this.magnetBattery >= PHYSICS_CONFIG.magnetMinStartBattery
        ) {
          const part = this.findPartAtPoint(
            pointer.x,
            pointer.y,
            false,
            PHYSICS_CONFIG.magnetTouchSlopPx
          );
          if (part) {
            this.pendingMagnetPart = part;
            this.pendingMagnetDownX = pointer.x;
            this.pendingMagnetDownY = pointer.y;
            this.pendingMagnetStartMs = this.simTimeMs;
          }
        }

        // 3. Aim overhead claw horizontally and drop on release (unless promoted to Magnet Hold)
        this.isAimingClaw = true;
        this.clawTargetX = this.clampClawX(pointer.x, this.currentDropTier);
      }
    );

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      this.lastPointerX = pointer.x;
      this.lastPointerY = pointer.y;
      if (this.gameState !== 'playing') return;

      if (
        this.pendingMagnetPart &&
        pointer.id === this.activePointerId &&
        Phaser.Math.Distance.Between(
          pointer.x,
          pointer.y,
          this.pendingMagnetDownX,
          this.pendingMagnetDownY
        ) >= 18
      ) {
        // Player dragged to aim rather than holding steady on a part -> keep claw aiming smoothly
        this.pendingMagnetPart = null;
      }

      if (this.isAimingClaw && pointer.id === this.activePointerId) {
        this.clawTargetX = this.clampClawX(pointer.x, this.currentDropTier);
      } else if (!this.magnetPart && pointer.y >= 62 && pointer.y <= 860) {
        if (!pointer.isDown && !this.laserMode) {
          this.clawTargetX = this.clampClawX(pointer.x, this.currentDropTier);
        }
      }
    });

    const releasePointer = (pointer: Phaser.Input.Pointer): void => {
      if (this.activePointerId !== null && pointer.id !== this.activePointerId) return;
      this.activePointerId = null;
      this.pendingMagnetPart = null;

      if (this.magnetPart) {
        this.isAimingClaw = false;
        this.releaseMagnetHold();
        return;
      }

      if (this.isAimingClaw) {
        this.isAimingClaw = false;
        if (this.gameState === 'playing' && this.clawCooldownMs <= 0) {
          this.clawX = this.clampClawX(pointer.x, this.currentDropTier);
          this.clawTargetX = this.clawX;
          this.dropCurrentPart();
        }
      }
    };

    this.input.on('pointerup', releasePointer);
    this.input.on('pointerupoutside', releasePointer);
    this.input.on('pointercancel', releasePointer);
    this.input.on('gameout', () => {
      // Leaving the canvas must never trap the magnet ON or leave a dangling aim drag.
      this.cancelActivePointer();
    });

    this.handleWindowBlur = () => {
      this.cancelActivePointer();
      this.audio.suspend();
    };
    this.handleWindowFocus = () => {
      if (!document.hidden && !platform.isAdPlaying) {
        this.audio.resume();
      }
    };
    this.handleVisibilityChange = () => {
      if (document.hidden) {
        this.cancelActivePointer();
        this.audio.suspend();
        if (this.gameState === 'playing' && !platform.isAdPlaying) {
          this.openPauseModal();
        }
      } else if (!platform.isAdPlaying) {
        this.audio.resume();
      }
    };
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('focus', this.handleWindowFocus);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Desktop keyboard controls
    if (this.input.keyboard) {
      this.input.keyboard.addCapture([
        Phaser.Input.Keyboard.KeyCodes.UP,
        Phaser.Input.Keyboard.KeyCodes.DOWN,
        Phaser.Input.Keyboard.KeyCodes.LEFT,
        Phaser.Input.Keyboard.KeyCodes.RIGHT,
        Phaser.Input.Keyboard.KeyCodes.SPACE,
        Phaser.Input.Keyboard.KeyCodes.BACKSPACE,
      ]);
      this.cursors = this.input.keyboard.createCursorKeys();
      this.keyA = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A);
      this.keyD = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D);

      const handleDropKey = (): void => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing' && !this.laserMode && this.clawCooldownMs <= 0) {
          this.ensureGameplayStarted();
          this.dropCurrentPart();
        } else if (
          (this.gameState === 'gameover' || this.gameState === 'win') &&
          performance.now() - this.endScreenShownAtMs >= 500
        ) {
          this.audio.playClick();
          this.closeAllModals();
          this.restartRun();
        }
      };

      this.input.keyboard.on('keydown-SPACE', handleDropKey);
      this.input.keyboard.on('keydown-DOWN', handleDropKey);
      this.input.keyboard.on('keydown-C', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing') {
          this.ensureGameplayStarted();
          this.swapHoldSlot();
        }
      });
      this.input.keyboard.on('keydown-SHIFT', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing') {
          this.ensureGameplayStarted();
          this.swapHoldSlot();
        }
      });
      this.input.keyboard.on('keydown-ENTER', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (
          (this.gameState === 'gameover' || this.gameState === 'win') &&
          performance.now() - this.endScreenShownAtMs >= 500
        ) {
          this.audio.playClick();
          this.triggerMidgameAndRestart();
        }
      });
      this.input.keyboard.on('keydown-R', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (
          (this.gameState === 'gameover' || this.gameState === 'win') &&
          performance.now() - this.endScreenShownAtMs >= 300
        ) {
          this.audio.playClick();
          this.triggerMidgameAndRestart();
        }
      });
      this.input.keyboard.on('keydown-Q', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing') this.toggleMagnetPolarity();
      });
      this.input.keyboard.on('keydown-S', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing') this.triggerShakeTool();
      });
      this.input.keyboard.on('keydown-L', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        if (this.gameState === 'playing') this.toggleLaserTool();
      });
      this.input.keyboard.on('keydown-M', () => {
        if (platform.isAdPlaying) return;
        this.audio.unlock();
        this.saveData.muted = this.audio.toggleMute();
        platform.save(this.saveData);
        this.updateMuteLabel();
      });
      this.input.keyboard.on('keydown-P', () => {
        if (platform.isAdPlaying) return;
        if (this.gameState === 'playing') this.openPauseModal();
        else if (this.gameState === 'paused') this.closePauseModal();
      });
      this.input.keyboard.on('keydown-G', () => {
        if (platform.isAdPlaying) return;
        if (this.gameState === 'playing') this.openPartsGuideModal('playing');
        else if (this.gameState === 'paused') this.openPartsGuideModal('paused');
      });
      const handleBackKey = (): void => {
        if (platform.isAdPlaying) return;
        if (this.guideModal) {
          this.closePartsGuideModal();
        } else if (this.laserMode) {
          this.laserMode = false;
          this.updateToolButtons();
        } else if (this.gameState === 'playing') {
          this.openPauseModal();
        } else if (this.gameState === 'paused') {
          this.closePauseModal();
        }
      };
      this.input.keyboard.on('keydown-ESC', handleBackKey);
      this.input.keyboard.on('keydown-BACKSPACE', handleBackKey);
    }
  }

  private clampClawX(x: number, tier: number): number {
    const r = getPartDef(tier).radius;
    return Phaser.Math.Clamp(x, BIN_GEOMETRY.left + r + 4, BIN_GEOMETRY.right - r - 4);
  }

  private findPartAtPoint(
    x: number,
    y: number,
    includeUnsettled: boolean,
    slopPx: number
  ): ScrapPart | null {
    let best: ScrapPart | null = null;
    let bestDist = Infinity;

    for (const part of this.partsByBodyId.values()) {
      if (part.isMerging) continue;
      if (!includeUnsettled && !this.isPartSettled(part)) continue;

      const d = Phaser.Math.Distance.Between(x, y, part.body.position.x, part.body.position.y);
      if (d <= part.radius + slopPx && d < bestDist) {
        best = part;
        bestDist = d;
      }
    }
    return best;
  }

  private isPartSettled(part: ScrapPart): boolean {
    if (part.hasCollided) return true;
    return (
      this.simTimeMs - part.spawnedAtMs >= PHYSICS_CONFIG.settleMinAgeMs &&
      part.body.position.y >= BIN_GEOMETRY.top + 8
    );
  }

  // ---------------------------------------------------------------------------
  // Drop Queue & Part Spawning (Circle Colliders + Mutator Traits)
  // ---------------------------------------------------------------------------

  private seedOpeningParts(): void {
    // Seed 2 rested parts so a player's very first tap creates an instant merge spark!
    const bolt = this.spawnScrapPart(
      0,
      GAME_WIDTH / 2,
      BIN_GEOMETRY.bottom - getPartDef(0).radius - 1,
      false
    );
    bolt.hasCollided = true;

    const nut = this.spawnScrapPart(
      1,
      GAME_WIDTH / 2 - 78,
      BIN_GEOMETRY.bottom - getPartDef(1).radius - 1,
      false
    );
    nut.hasCollided = true;
  }

  private resetDropQueue(): void {
    this.dropCount = 0;
    this.currentDropTier = rollDropTier(this.dropCount++, this.rng());
    this.rollNextDropMutatorFlags();
    this.nextQueue = [
      rollDropTier(this.dropCount++, this.rng()),
      rollDropTier(this.dropCount++, this.rng()),
      rollDropTier(this.dropCount++, this.rng()),
    ];
    this.clawCooldownMs = 0;
    this.clawX = GAME_WIDTH / 2;
    this.clawTargetX = GAME_WIDTH / 2;
    this.refreshClawSprite();
    this.updateNextPreviewUI();
  }

  private rollNextDropMutatorFlags(): void {
    this.currentDropRusty = false;
    this.currentDropVolatile = false;
    if (this.dropCount <= 4) return;
    const mut = this.titanDef?.mutator ?? 'none';
    if (mut === 'rusty' && this.rng() < PHYSICS_CONFIG.rustyDropChance) {
      this.currentDropRusty = true;
    } else if (mut === 'volatile') {
      let activeVol = 0;
      for (const p of this.partsByBodyId.values()) {
        if (p.isVolatile) activeVol += 1;
      }
      if (
        activeVol < PHYSICS_CONFIG.volatileMaxActive &&
        this.rng() < PHYSICS_CONFIG.volatileDropChance
      ) {
        this.currentDropVolatile = true;
      }
    }
  }

  private advanceDropQueue(): void {
    this.currentDropTier = this.nextQueue.shift() ?? rollDropTier(this.dropCount++, this.rng());
    this.nextQueue.push(rollDropTier(this.dropCount++, this.rng()));
    this.rollNextDropMutatorFlags();
    this.clawTargetX = this.clampClawX(this.clawTargetX, this.currentDropTier);
    this.refreshClawSprite();
    this.updateNextPreviewUI();
  }

  private refreshClawSprite(): void {
    const def = getPartDef(this.currentDropTier);
    this.clawPartSprite.setTexture(partTextureKey(this.currentDropTier));
    this.clawPartSprite.setScale(0.5);
    this.clawPartSprite.setVisible(this.clawCooldownMs <= 0 && this.gameState === 'playing');
    this.drawClawJaws(this.clawCooldownMs > 0, def.radius);
  }

  private dropCurrentPart(): void {
    if (this.clawCooldownMs > 0) return;
    if (
      LOSE_CONFIG.maxDropsAllowed !== null &&
      this.runDropsUsed >= LOSE_CONFIG.maxDropsAllowed
    ) {
      return;
    }

    const tier = this.currentDropTier;
    const rusty = this.currentDropRusty;
    const volatile = this.currentDropVolatile;
    const x = this.clampClawX(this.clawX, tier);
    const y = BIN_GEOMETRY.clawDropY;

    const part = this.spawnScrapPart(tier, x, y, false, rusty, volatile);
    this.matter.body.setVelocity(part.body, { x: 0, y: 2.2 });

    this.audio.playDrop();
    haptics.drop();
    this.holdUsedThisDrop = false;
    this.drawHoldPod();
    this.clawCooldownMs = PHYSICS_CONFIG.dropCooldownMs;
    this.clawPartSprite.setVisible(false);
    this.clawStatusGfx.clear();
    this.drawClawJaws(true, getPartDef(tier).radius);

    // Dynamic escalating Crusher pressure every N drops
    this.runDropsUsed += 1;
    this.dropsSinceCrusherStep += 1;
    if (this.dropsSinceCrusherStep >= PHYSICS_CONFIG.crusherDropsPerStep) {
      this.dropsSinceCrusherStep = 0;
      this.applyCrusherPressureDelta(PHYSICS_CONFIG.crusherStepPxPerCycle);
    }

    // Anti-spam check: repeated stationary drops in the same column surge the Crusher Limit down
    if (
      this.lastDropX !== null &&
      Math.abs(x - this.lastDropX) <= PHYSICS_CONFIG.sameSpotTolerancePx
    ) {
      this.sameSpotStreak += 1;
    } else {
      this.sameSpotStreak = 1;
      this.lastDropX = x;
    }
    if (this.sameSpotStreak > PHYSICS_CONFIG.sameSpotStreakLimit) {
      // Anti-spam surge bypasses Dampener so stationary stacking always triggers real loss risk
      this.applyCrusherPressureDelta(PHYSICS_CONFIG.sameSpotCrusherSurgePx, true);
      const tipY = Math.min(BIN_GEOMETRY.bottom - 180, this.crusherLineY + 62);
      this.showFloatingTip(
        GAME_WIDTH / 2,
        tipY,
        'SPREAD DROPS! CRUSHER SURGE',
        '#ffc4b0',
        0xff6644
      );
    }
    this.updateHUD();

    if (!this.sentFirstDropEvent) {
      this.sentFirstDropEvent = true;
      platform.trackEvent('first_drop');
    }

    if (this.tutorialStep === 0) {
      this.tutorialStep = 1;
      platform.trackEvent('tutorial_step', { step: 1 });
    }
    this.updateHintState();

    this.advanceDropQueue();
    this.clawPartSprite.setVisible(false);
    this.clawStatusGfx.clear();
  }

  private spawnScrapPart(
    tier: number,
    x: number,
    y: number,
    fromMerge: boolean,
    isRusty = false,
    isVolatile = false
  ): ScrapPart {
    const def = getPartDef(tier);
    const r = def.radius;

    const safeX = Phaser.Math.Clamp(x, BIN_GEOMETRY.left + r + 1, BIN_GEOMETRY.right - r - 1);
    const safeY = Math.min(y, BIN_GEOMETRY.bottom - r - 1);

    const body = this.matter.add.circle(safeX, safeY, r, {
      density: def.density,
      restitution: def.restitution,
      friction: def.friction,
      frictionAir: 0.008,
      label: `part_t${tier}`,
    });

    const sprite = this.add
      .sprite(safeX, safeY, partTextureKey(tier))
      .setScale(fromMerge ? 0.18 : 0.5)
      .setDepth(12 + tier * 0.1);

    if (fromMerge) {
      this.tweens.add({
        targets: sprite,
        scale: { from: 0.22, to: 0.5 },
        duration: 190,
        ease: 'Back.Out',
      });
    }

    const part: ScrapPart = {
      id: this.nextPartId++,
      body,
      sprite,
      tierLabel: null,
      tier,
      radius: r,
      spawnedAtMs: this.simTimeMs,
      isMerging: false,
      hasCollided: fromMerge,
      overflowTimerMs: 0,
      reachedDanger: false,
      fromMerge,
      isRusty,
      isVolatile,
      volatileFuseMs: 0,
      lastSquashMs: -99999,
    };

    if (this.saveData.showTierNumbers) {
      part.tierLabel = this.createTierLabel(part);
    }

    this.partsByBodyId.set(body.id, part);
    return part;
  }

  private createTierLabel(part: ScrapPart): Phaser.GameObjects.Text {
    return this.add
      .text(part.body.position.x, part.body.position.y, `${part.tier + 1}`, {
        fontFamily: FONT_BOLD,
        fontSize: part.tier >= 5 ? '18px' : part.tier >= 3 ? '14px' : '11px',
        color: '#ffffff',
        stroke: '#060c12',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(22 + part.tier * 0.1);
  }

  private syncTierNumberLabels(): void {
    const show = this.saveData.showTierNumbers;
    for (const part of this.partsByBodyId.values()) {
      if (show && !part.tierLabel) {
        part.tierLabel = this.createTierLabel(part);
      } else if (!show && part.tierLabel) {
        part.tierLabel.destroy();
        part.tierLabel = null;
      }
    }
  }

  private destroyPart(part: ScrapPart): void {
    const bodyId = part.body.id;
    if (this.magnetPart?.body.id === bodyId) {
      this.releaseMagnetHold();
    }
    this.partsByBodyId.delete(bodyId);
    // Unlock any partner part queued in a pending merge with this destroyed body
    // so it can never get permanently stuck with isMerging === true.
    if (this.pendingMerges.length > 0) {
      this.pendingMerges = this.pendingMerges.filter((pair) => {
        if (pair.aId === bodyId) {
          const other = this.partsByBodyId.get(pair.bId);
          if (other) other.isMerging = false;
          return false;
        }
        if (pair.bId === bodyId) {
          const other = this.partsByBodyId.get(pair.aId);
          if (other) other.isMerging = false;
          return false;
        }
        return true;
      });
    }
    this.matter.world.remove(part.body);
    part.sprite.destroy();
    if (part.tierLabel) {
      part.tierLabel.destroy();
      part.tierLabel = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Merge Resolution, Mutator Interactions & Combo Shockwaves
  // ---------------------------------------------------------------------------

  private processPendingMerges(): void {
    if (this.pendingMerges.length === 0) return;

    const batch = this.pendingMerges.splice(0, this.pendingMerges.length);
    for (const pair of batch) {
      const a = this.partsByBodyId.get(pair.aId);
      const b = this.partsByBodyId.get(pair.bId);
      if (!a || !b || a.id === b.id || a.tier !== b.tier || a.isRusty || b.isRusty) {
        if (a) a.isMerging = false;
        if (b) b.isMerging = false;
        continue;
      }

      const midX = (a.body.position.x + b.body.position.x) / 2;
      const midY = (a.body.position.y + b.body.position.y) / 2;
      const tier = a.tier;
      const defusedVolatile = a.isVolatile || b.isVolatile;
      const clutchMerged = a.reachedDanger || b.reachedDanger;

      if (this.simTimeMs - this.lastMergeTimeMs <= PHYSICS_CONFIG.comboWindowMs) {
        this.combo = Math.min(20, this.combo + 1);
      } else {
        this.combo = 1;
      }
      this.lastMergeTimeMs = this.simTimeMs;
      if (this.combo > this.saveData.bestCombo) {
        this.saveData.bestCombo = this.combo;
      }
      if (this.combo > this.runMaxCombo) {
        this.runMaxCombo = this.combo;
      }
      if (
        this.magnetPart !== null ||
        this.simTimeMs - this.lastMagnetReleaseMs <= 1400
      ) {
        this.runMagnetMerges += 1;
        this.unlockAchievement('magnet_merge');
      }
      this.unlockAchievement('first_merge');
      if (!this.sentFirstMergeEvent) {
        this.sentFirstMergeEvent = true;
        platform.trackEvent('first_merge', { tier: tier + 1 });
      }
      if (this.combo >= 3) {
        this.unlockAchievement('combo_3');
      }
      if (defusedVolatile) {
        this.unlockAchievement('bomb_defuser');
      }
      if (this.tutorialStep === 1) {
        this.tutorialStep = 2;
        platform.trackEvent('tutorial_step', { step: 2 });
        this.updateHintState();
      }

      if (
        this.magnetPart &&
        (this.magnetPart.body.id === a.body.id || this.magnetPart.body.id === b.body.id)
      ) {
        this.releaseMagnetHold();
      }

      this.destroyPart(a);
      this.destroyPart(b);

      if (clutchMerged) {
        this.awardClutchSave(midX, midY - 22);
      }

      // High combo eases dynamic crusher pressure & shatters cryo jam plates!
      if (this.combo >= 2 && this.cryoPlates.length > 0) {
        this.shatterCryoPlates(midX, midY, this.combo >= 3);
      }
      if (this.combo >= 3) {
        this.applyCrusherPressureDelta(-PHYSICS_CONFIG.crusherReliefOnBigComboPx);
        this.showFloatingTip(midX, midY - 38, 'Crusher eased!', '#7efbff');
      }

      // Adjacent merge blasts rust off neighboring Rusty parts!
      this.cleanRustNear(midX, midY, PHYSICS_CONFIG.rustyAdjacentCleanRadiusPx);

      // Max-tier Titan Head overload jackpot
      if (tier >= MAX_TIER) {
        this.awardScoreAndScrap(4000, 95, midX, midY, 'OVERLOAD!');
        this.audio.playTitanWake();
        this.spawnShockwave(midX, midY, 18, 195, 0xffe56b, 7);
        this.spawnShockwave(midX, midY, 12, 145, 0x66fbff, 5);
        this.sparkEmitter.explode(36, midX, midY);
        this.shardEmitter.explode(24, midX, midY);
        this.cyanEmitter.explode(22, midX, midY);
        this.cameras.main.shake(260, 0.012);
        this.cameras.main.flash(180, 120, 250, 255, false);
        this.hitstopTimerMs = Math.max(this.hitstopTimerMs, PHYSICS_CONFIG.hitstopBigMergeMs + 20);
        continue;
      }

      const nextTier = tier + 1;
      const nextDef = getPartDef(nextTier);
      const spawnVolatile =
        this.titanDef.mutator === 'volatile' &&
        nextTier === 4 &&
        Array.from(this.partsByBodyId.values()).filter((p) => p.isVolatile).length <
          PHYSICS_CONFIG.volatileMaxActive &&
        Math.random() < 0.45;
      const spawned = this.spawnScrapPart(nextTier, midX, midY, true, false, spawnVolatile);
      this.matter.body.setVelocity(spawned.body, {
        x: (Math.random() - 0.5) * 1.4,
        y: -2.4,
      });

      const comboMult = 1 + (this.combo - 1) * 0.25;
      const odScoreMult = this.overdriveTimerMs > 0 ? PHYSICS_CONFIG.overdriveScoreMult : 1;
      const odScrapMult = this.overdriveTimerMs > 0 ? PHYSICS_CONFIG.overdriveScrapMult : 1;
      const gainedScore = Math.round(nextDef.scoreValue * comboMult * odScoreMult);
      const gainedScrap = Math.max(
        1,
        Math.round(
          (nextDef.scrapValue * (1 + (this.combo - 1) * 0.1) + (defusedVolatile ? 5 : 0)) *
            odScrapMult
        )
      );

      if (this.overdriveTimerMs <= 0) {
        const gain =
          PHYSICS_CONFIG.overdriveFillPerMerge +
          Math.max(0, this.combo - 1) * PHYSICS_CONFIG.overdriveComboBonus;
        this.overdriveCharge = Math.min(100, this.overdriveCharge + gain);
        if (this.overdriveCharge >= 100) {
          this.activateOverdrive();
        } else {
          this.drawOverdriveBar();
        }
      }

      const prefix = defusedVolatile
        ? 'DEFUSED! '
        : this.overdriveTimerMs > 0
          ? '2× '
          : this.combo >= 2
            ? `x${this.combo} `
            : '';
      this.awardScoreAndScrap(gainedScore, gainedScrap, midX, midY, `${prefix}+${gainedScore}`);

      haptics.merge(nextTier);

      const ringColor = Phaser.Display.Color.HexStringToColor(nextDef.accent).color;
      this.spawnShockwave(
        midX,
        midY,
        nextDef.radius * 0.45,
        nextDef.radius * (this.combo >= 3 ? 2.5 : 1.9),
        ringColor,
        this.combo >= 2 ? 5 : 3.5
      );
      if (nextTier >= 4 || this.combo >= 3) {
        this.hitstopTimerMs = Math.max(this.hitstopTimerMs, PHYSICS_CONFIG.hitstopBigMergeMs);
      }

      this.audio.playMerge(nextTier, this.combo);
      this.sparkEmitter.explode(10 + nextTier * 2.5, midX, midY);
      this.shardEmitter.explode(6 + nextTier * 1.8, midX, midY);
      this.cameras.main.shake(70 + nextTier * 12, 0.0025 + nextTier * 0.0006);

      // Unlock any locked blueprint slots first, then try collecting this forged part
      this.checkSlotUnlocks(nextTier, this.combo);
      this.checkTitanGoalMatch(nextTier, spawned.body.position.x, spawned.body.position.y, this.combo);
    }
  }

  private cleanRust(part: ScrapPart): void {
    if (!part.isRusty) return;
    part.isRusty = false;
    this.unlockAchievement('rust_buster');
    this.audio.playRustClean();
    this.rustEmitter.explode(10, part.body.position.x, part.body.position.y);
    this.sparkEmitter.explode(6, part.body.position.x, part.body.position.y);
    this.showFloatingTip(part.body.position.x, part.body.position.y - part.radius - 6, 'CLEAN!', '#ffcf8f');

    // Immediately merge if already resting against a clean same-tier neighbor!
    for (const other of this.partsByBodyId.values()) {
      if (
        other.id === part.id ||
        other.isMerging ||
        other.isRusty ||
        other.tier !== part.tier
      ) {
        continue;
      }
      const dist = Phaser.Math.Distance.Between(
        part.body.position.x,
        part.body.position.y,
        other.body.position.x,
        other.body.position.y
      );
      if (dist <= part.radius + other.radius + 4) {
        part.isMerging = true;
        other.isMerging = true;
        this.pendingMerges.push({ aId: part.body.id, bId: other.body.id });
        break;
      }
    }
  }

  private cleanRustNear(x: number, y: number, radiusPx: number): void {
    for (const part of this.partsByBodyId.values()) {
      if (!part.isRusty || part.isMerging) continue;
      const d = Phaser.Math.Distance.Between(x, y, part.body.position.x, part.body.position.y);
      if (d <= radiusPx + part.radius) {
        this.cleanRust(part);
      }
    }
  }

  private shatterCryoPlates(x: number, y: number, shatterAll: boolean): void {
    const remaining: CryoPlate[] = [];
    let shattered = 0;

    for (const plate of this.cryoPlates) {
      const d = Phaser.Math.Distance.Between(x, y, plate.x, plate.y);
      if (shatterAll || d <= PHYSICS_CONFIG.cryoShockwaveRadiusPx) {
        this.iceEmitter.explode(16, plate.x, plate.y);
        this.cyanEmitter.explode(10, plate.x, plate.y);
        shattered += 1;
      } else {
        remaining.push(plate);
      }
    }

    if (shattered > 0) {
      this.cryoPlates = remaining;
      this.audio.playCryoShatter();
      const bonus = shattered * 6;
      this.saveData.scrap += bonus;
      this.runScrapEarned += bonus;
      this.updateHUD();
      this.showFloatingTip(x, y - 24, `SHATTER! +${bonus}`, '#aef7ff');
    }
  }

  private chipCryoPlates(x: number, y: number, radiusPx: number): void {
    const remaining: CryoPlate[] = [];
    let brokeAny = false;
    for (const plate of this.cryoPlates) {
      const d = Phaser.Math.Distance.Between(x, y, plate.x, plate.y);
      if (d <= radiusPx) {
        plate.hp -= 1;
        this.iceEmitter.explode(8, plate.x, plate.y);
        if (plate.hp <= 0) {
          brokeAny = true;
          this.saveData.scrap += 4;
          this.runScrapEarned += 4;
          this.updateHUD();
          continue;
        }
      }
      remaining.push(plate);
    }
    this.cryoPlates = remaining;
    if (brokeAny) this.audio.playCryoShatter();
  }

  private awardScoreAndScrap(
    pts: number,
    scrap: number,
    x: number,
    y: number,
    label: string
  ): void {
    this.score += pts;
    this.saveData.scrap += scrap;
    this.runScrapEarned += scrap;

    if (this.score > this.saveData.highScore) {
      this.saveData.highScore = this.score;
      if (!this.beatHighScoreThisRun && this.runStartHighScore > 0) {
        this.beatHighScoreThisRun = true;
        this.showFloatingTip(GAME_WIDTH / 2, BIN_GEOMETRY.top + 88, 'NEW BEST SCORE!', '#ffe082');
      }
    }

    this.updateHUD();
    this.updateToolButtons();

    this.tweens.killTweensOf(this.scrapPill);
    this.scrapPill.setScale(1.12);
    this.tweens.add({
      targets: this.scrapPill,
      scale: 1,
      duration: 160,
      ease: 'Quad.Out',
    });

    const txt = this.add
      .text(x, y - 10, label, {
        fontFamily: FONT_BOLD,
        fontSize: this.combo >= 3 ? '21px' : '16.5px',
        color: this.combo >= 2 ? '#ffe56b' : '#ffffff',
        stroke: '#0d141a',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(35);

    this.tweens.add({
      targets: txt,
      y: y - 54,
      alpha: 0,
      scale: 1.12,
      duration: 720,
      ease: 'Cubic.Out',
      onComplete: () => txt.destroy(),
    });
  }

  private showFloatingTip(
    x: number,
    y: number,
    text: string,
    color: string,
    borderHex = 0x3b5869
  ): void {
    const laneStep = 28;
    const baseY = Phaser.Math.Clamp(y, BIN_GEOMETRY.top + 56, BIN_GEOMETRY.bottom - 38);
    let slot = 0;
    while (this.activeTipLanes.includes(slot) && slot < 4) {
      slot += 1;
    }
    this.activeTipLanes.push(slot);
    const tipY = Math.max(BIN_GEOMETRY.top + 54, baseY - slot * laneStep);
    const clampedX = Phaser.Math.Clamp(x, 128, GAME_WIDTH - 128);

    const container = this.add.container(clampedX, tipY).setDepth(37);
    const label = this.add
      .text(0, 0, text, {
        fontFamily: FONT_MONO,
        fontSize: '11px',
        fontStyle: 'bold',
        color,
      })
      .setOrigin(0.5);
    const bg = this.add.graphics();
    const w = Math.max(66, label.width + 18);
    const h = 22;
    bg.fillStyle(0x060d14, 0.94);
    bg.fillRoundedRect(-w / 2, -h / 2, w, h, 11);
    bg.lineStyle(1.6, borderHex, 0.95);
    bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 11);
    container.add([bg, label]);

    this.time.delayedCall(550, () => {
      this.activeTipLanes = this.activeTipLanes.filter((l) => l !== slot);
    });
    this.tweens.add({
      targets: container,
      y: tipY - 30,
      alpha: 0,
      duration: 1250,
      ease: 'Cubic.Out',
      onComplete: () => container.destroy(),
    });
  }

  private awardClutchSave(x: number, y: number): void {
    this.runClutchSaves += 1;
    this.audio.playClutchSave();
    this.cyanEmitter.explode(14, x, y);
    this.sparkEmitter.explode(10, x, y);
    this.awardScoreAndScrap(
      PHYSICS_CONFIG.clutchSaveScoreBonus,
      PHYSICS_CONFIG.clutchSaveScrapBonus,
      x,
      y,
      `CLUTCH SAVE! +${PHYSICS_CONFIG.clutchSaveScoreBonus}`
    );
  }

  private checkTitanGoalMatch(
    tier: number,
    x: number,
    y: number,
    forgeCombo: number
  ): void {
    if (this.gameState !== 'playing') return;

    // Prefer unrestricted unlocked slot first, then combo-forged unlocked slot
    let slotIndex = this.titanGoalSlots.findIndex(
      (s) =>
        s.tier === tier &&
        !s.collected &&
        !s.flying &&
        !s.locked &&
        !s.def.minComboForge
    );

    if (slotIndex === -1) {
      slotIndex = this.titanGoalSlots.findIndex(
        (s) =>
          s.tier === tier &&
          !s.collected &&
          !s.flying &&
          !s.locked &&
          (s.def.minComboForge ?? 1) <= forgeCombo
      );
    }

    if (slotIndex === -1) {
      // Helpful feedback if the player forged the right tier but missed combo/lock requirement
      const blocked = this.titanGoalSlots.find(
        (s) => s.tier === tier && !s.collected && !s.flying
      );
      if (blocked) {
        const msg = blocked.locked
          ? `LOCKED: ${blocked.def.lock?.badge ?? 'REQ'}`
          : `NEED x${blocked.def.minComboForge}+ COMBO!`;
        this.showFloatingTip(x, y - 32, msg, '#ffcf70');
      }
      return;
    }

    const slot = this.titanGoalSlots[slotIndex];
    slot.flying = true;
    this.redrawGoalSlots();

    const def = getPartDef(tier);
    const flyCopy = this.add.sprite(x, y, partTextureKey(tier)).setScale(0.45).setDepth(36);
    const halo = this.add
      .image(x, y, 'fx_glow_cyan')
      .setScale(Math.max(0.75, def.radius / 26))
      .setAlpha(0.85)
      .setDepth(35)
      .setBlendMode(Phaser.BlendModes.ADD);

    const endScale = slot.compact ? (13 / def.radius) * 0.5 : (18 / def.radius) * 0.5;
    const targetX = slot.compact ? slot.slotX - 33 : slot.slotX;
    const targetY = slot.compact ? slot.slotY : slot.slotY - 8;
    const gen = this.runGeneration;
    this.activeGoalFX.push(flyCopy, halo);

    this.tweens.add({
      targets: [flyCopy, halo],
      x: targetX,
      y: targetY,
      duration: 500,
      ease: 'Cubic.InOut',
      onComplete: () => {
        this.activeGoalFX = this.activeGoalFX.filter((o) => o !== flyCopy && o !== halo);
        flyCopy.destroy();
        halo.destroy();

        // Guard against stale goal animations completing after a restart or Titan swap.
        if (gen !== this.runGeneration || !this.titanGoalSlots.includes(slot)) {
          return;
        }

        slot.flying = false;
        slot.collected = true;
        this.redrawGoalSlots();

        this.cyanEmitter.explode(14, targetX, targetY);
        this.sparkEmitter.explode(10, targetX, targetY);
        this.tweens.add({
          targets: slot.icon,
          scale: { from: endScale * 1.48, to: endScale },
          duration: 240,
          ease: 'Back.Out',
        });

        // Dynamic Crusher Pressure surges closer on each completed blueprint slot!
        const allDone = this.titanGoalSlots.every((s) => s.collected);
        if (!allDone) {
          this.applyCrusherPressureDelta(PHYSICS_CONFIG.crusherStepPxOnGoal);
        }

        this.audio.playGoalClank(slotIndex, allDone);
        if (allDone && this.gameState === 'playing') {
          this.wakePendingTimerMs = 280;
        }
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Signature Twist: Active Magnet (Attract / Repel Polarity + Overcharge)
  // ---------------------------------------------------------------------------

  private startMagnetHold(part: ScrapPart): void {
    this.magnetPart = part;
    this.magnetAnchorX = part.body.position.x;
    this.magnetAnchorY = part.body.position.y;
    this.magnetIdleMs = 0;
    this.magnetHoldElapsedSec = 0;
    this.wasOverchargedLastStep =
      this.magnetBattery / this.magnetMaxBattery >= PHYSICS_CONFIG.magnetOverchargeRatio;

    if (!this.sentFirstMagnetEvent) {
      this.sentFirstMagnetEvent = true;
      platform.trackEvent('magnet_used', { tier: part.tier });
    }

    if (this.tutorialStep === 2) {
      this.tutorialStep = 3;
      platform.trackEvent('tutorial_step', { step: 3 });
    }

    if (part.isRusty) {
      this.cleanRust(part);
    }

    this.updateHintState();
    this.drawMagnetGauge();
  }

  private releaseMagnetHold(): void {
    if (this.magnetPart) {
      this.lastMagnetReleaseMs = this.simTimeMs;
    }
    this.magnetPart = null;
    this.magnetAffectedTargets = [];
    this.magnetOvercharged = false;
    this.magnetHoldElapsedSec = 0;
    this.wasOverchargedLastStep = false;
    this.magnetIdleMs = 0;
    this.audio.setMagnetHum(false, 0, 1);
    this.drawMagnetGauge();
  }

  private stepMagnetPhysics(stepSec: number): void {
    this.magnetAffectedTargets = [];
    this.magnetOvercharged = false;

    if (this.magnetPart) {
      if (this.magnetPart.isMerging || !this.partsByBodyId.has(this.magnetPart.body.id)) {
        this.releaseMagnetHold();
        return;
      }

      const ratio = this.magnetBattery / this.magnetMaxBattery;
      const isRepel = this.magnetPolarity === 'repel';
      const isOver = ratio >= PHYSICS_CONFIG.magnetOverchargeRatio;
      this.magnetOvercharged = isOver;
      if (this.wasOverchargedLastStep && !isOver) {
        this.audio.playOverchargeEnd();
      }
      this.wasOverchargedLastStep = isOver;

      this.magnetHoldElapsedSec += stepSec;
      if (this.magnetHoldElapsedSec > PHYSICS_CONFIG.magnetGraceSec) {
        const drainMult =
          (isRepel ? PHYSICS_CONFIG.magnetRepelDrainMult : 1) *
          (isOver ? PHYSICS_CONFIG.magnetOverchargeDrainMult : 1) *
          (this.overdriveTimerMs > 0 ? PHYSICS_CONFIG.overdriveMagnetDrainMult : 1);
        this.magnetBattery = Phaser.Math.Clamp(
          this.magnetBattery - PHYSICS_CONFIG.magnetDrainPerSec * drainMult * stepSec,
          0,
          this.magnetMaxBattery
        );
      }

      if (this.magnetBattery / this.magnetMaxBattery <= 0.2 && !this.magnetLowBeeped) {
        this.magnetLowBeeped = true;
        this.audio.playBatteryLow();
      }
      if (this.magnetBattery <= 0) {
        this.magnetBattery = 0;
        this.releaseMagnetHold();
        return;
      }

      const held = this.magnetPart;
      const hx = held.body.position.x;
      const hy = held.body.position.y;
      const adx = this.magnetAnchorX - hx;
      const ady = this.magnetAnchorY - hy;
      this.matter.body.setVelocity(held.body, {
        x: held.body.velocity.x * PHYSICS_CONFIG.magnetHoldDamping,
        y: held.body.velocity.y * PHYSICS_CONFIG.magnetHoldDamping,
      });
      this.matter.body.applyForce(held.body, held.body.position, {
        x: adx * PHYSICS_CONFIG.magnetHoldSpringK * held.body.mass,
        y: ady * PHYSICS_CONFIG.magnetHoldSpringK * held.body.mass,
      });

      const overMult = isOver ? PHYSICS_CONFIG.magnetOverchargeMult : 1;

      if (isRepel) {
        // REPEL mode pushes ALL nearby parts away regardless of tier, clearing red-line danger!
        for (const other of this.partsByBodyId.values()) {
          if (other.id === held.id || other.isMerging) continue;
          const dx = other.body.position.x - hx;
          const dy = other.body.position.y - hy;
          const dist = Math.hypot(dx, dy);
          if (dist > 1 && dist <= PHYSICS_CONFIG.magnetRadius) {
            const proximity = 1 - dist / PHYSICS_CONFIG.magnetRadius;
            // Lighter parts scatter faster; heavy cores still move meaningfully
            const massEase = Phaser.Math.Clamp(1.16 - other.tier * 0.055, 0.78, 1.16);
            const strength =
              PHYSICS_CONFIG.magnetRepelStrength * (0.45 + proximity * 0.9) * overMult * massEase;
            const nx = dx / dist;
            const ny = dy / dist;
            this.matter.body.applyForce(other.body, other.body.position, {
              x: nx * strength * other.body.mass,
              y: ny * strength * other.body.mass,
            });
            if (other.isRusty && proximity > 0.25) {
              this.cleanRust(other);
            }
            this.magnetAffectedTargets.push(other);
          }
        }
        // Repel pulse gradually chips cryo plates in range
        if (this.cryoPlates.length > 0 && Math.random() < 0.04) {
          this.chipCryoPlates(hx, hy, PHYSICS_CONFIG.magnetRadius * 0.72);
        }
      } else {
        // ATTRACT mode pulls matching-tier parts tightly into held anchor
        for (const other of this.partsByBodyId.values()) {
          if (other.id === held.id || other.isMerging || other.tier !== held.tier) continue;
          const dx = hx - other.body.position.x;
          const dy = hy - other.body.position.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 1 && dist <= PHYSICS_CONFIG.magnetRadius) {
            const proximity = 1 - dist / PHYSICS_CONFIG.magnetRadius;
            // Minimum useful acceleration keeps heavy Cores genuinely pullable
            const massEase = Phaser.Math.Clamp(1.12 - other.tier * 0.03, 0.94, 1.12);
            const strength =
              (PHYSICS_CONFIG.magnetPullStrength + proximity * PHYSICS_CONFIG.magnetCloseBoost) *
              overMult *
              massEase;
            const nx = dx / dist;
            const ny = dy / dist;
            this.matter.body.applyForce(other.body, other.body.position, {
              x: nx * strength * other.body.mass,
              y: ny * strength * other.body.mass,
            });
            this.matter.body.applyForce(other.body, other.body.position, {
              x: 0,
              y: -0.0011 * other.body.mass * (0.4 + proximity * 0.6),
            });
            // Magnetic snap closes tiny sub-10px gaps so Magnet Pulls finish reliably
            const edgeGap = dist - held.radius - other.radius;
            if (edgeGap <= PHYSICS_CONFIG.magnetSnapEdgePx && !held.isRusty && !other.isRusty) {
              this.matter.body.applyForce(other.body, other.body.position, {
                x: nx * PHYSICS_CONFIG.magnetSnapForce * other.body.mass,
                y: ny * PHYSICS_CONFIG.magnetSnapForce * other.body.mass,
              });
            }
            if (other.isRusty) {
              this.cleanRust(other);
            }
            this.magnetAffectedTargets.push(other);
          }
        }
      }

      this.audio.setMagnetHum(
        true,
        this.magnetAffectedTargets.length,
        ratio,
        isRepel
      );
    } else {
      this.magnetIdleMs += stepSec * 1000;
      if (
        this.magnetIdleMs >= PHYSICS_CONFIG.magnetRechargeDelayMs &&
        this.magnetBattery < this.magnetMaxBattery
      ) {
        this.magnetBattery = Math.min(
          this.magnetMaxBattery,
          this.magnetBattery + PHYSICS_CONFIG.magnetRechargePerSec * stepSec
        );
        if (this.magnetBattery / this.magnetMaxBattery > 0.28) {
          this.magnetLowBeeped = false;
        }
      }
      this.audio.setMagnetHum(false, 0, 1);
    }
  }

  private stepMutators(dtMs: number): void {
    const mut = this.titanDef.mutator;

    // 1. Cryo / Jam Plates spawning, expiration & drag zones
    if (mut === 'cryo') {
      this.cryoSpawnTimerMs -= dtMs;
      if (
        this.cryoSpawnTimerMs <= 0 &&
        this.cryoPlates.length < PHYSICS_CONFIG.cryoMaxPlates
      ) {
        this.cryoSpawnTimerMs = PHYSICS_CONFIG.cryoSpawnIntervalMs;
        const w = 122 + Math.random() * 26;
        const h = 54;
        const x = Phaser.Math.FloatBetween(
          BIN_GEOMETRY.left + w / 2 + 12,
          BIN_GEOMETRY.right - w / 2 - 12
        );
        const y = Phaser.Math.FloatBetween(BIN_GEOMETRY.bottom - 190, BIN_GEOMETRY.bottom - 42);
        this.cryoPlates.push({
          id: this.nextCryoId++,
          x,
          y,
          w,
          h,
          hp: 2,
          remainingMs: PHYSICS_CONFIG.cryoDurationMs,
          pulseSeed: Math.random() * Math.PI * 2,
        });
        this.iceEmitter.explode(10, x, y);
        this.showFloatingTip(x, y - 34, 'CRYO JAM!', '#9eeeff');
      }
    }

    if (this.cryoPlates.length > 0) {
      this.cryoPlates = this.cryoPlates.filter((p) => {
        p.remainingMs -= dtMs;
        return p.remainingMs > 0;
      });
      // Apply high-friction slow zone inside Cryo plates
      for (const part of this.partsByBodyId.values()) {
        for (const plate of this.cryoPlates) {
          if (
            Math.abs(part.body.position.x - plate.x) <= plate.w / 2 + part.radius * 0.4 &&
            Math.abs(part.body.position.y - plate.y) <= plate.h / 2 + part.radius * 0.4
          ) {
            this.matter.body.setVelocity(part.body, {
              x: part.body.velocity.x * PHYSICS_CONFIG.cryoDragFactor,
              y: part.body.velocity.y * 0.94,
            });
            break;
          }
        }
      }
    }

    // 2. Volatile Cell fuses (charges while touching neighbors, cools when separated)
    const parts = Array.from(this.partsByBodyId.values());
    const toDetonate: ScrapPart[] = [];

    for (const part of parts) {
      if (!part.isVolatile || part.isMerging) continue;
      let touching = false;
      for (const other of parts) {
        if (other.id === part.id || other.isMerging) continue;
        const dist = Phaser.Math.Distance.Between(
          part.body.position.x,
          part.body.position.y,
          other.body.position.x,
          other.body.position.y
        );
        if (dist <= part.radius + other.radius + 5) {
          touching = true;
          break;
        }
      }

      const landedLongEnough =
        part.hasCollided &&
        this.simTimeMs - part.spawnedAtMs >= PHYSICS_CONFIG.volatileLandGraceMs;
      if (touching && landedLongEnough) {
        part.volatileFuseMs += dtMs;
        const urgency = Phaser.Math.Clamp(
          part.volatileFuseMs / PHYSICS_CONFIG.volatileFuseMs,
          0,
          1
        );
        if (urgency > 0.55) {
          this.audio.playVolatileTick(urgency);
        }
        if (part.volatileFuseMs >= PHYSICS_CONFIG.volatileFuseMs) {
          toDetonate.push(part);
        }
      } else {
        part.volatileFuseMs = Math.max(0, part.volatileFuseMs - dtMs * 1.4);
      }
    }

    for (const bomb of toDetonate) {
      this.detonateVolatilePart(bomb);
    }
  }

  private detonateVolatilePart(bomb: ScrapPart): void {
    const bx = bomb.body.position.x;
    const by = bomb.body.position.y;
    this.destroyPart(bomb);

    this.audio.playVolatilePop();
    haptics.boom();
    this.cameras.main.shake(220, 0.011);
    this.sparkEmitter.explode(26, bx, by);
    this.shardEmitter.explode(16, bx, by);
    this.smokeEmitter.explode(8, bx, by);
    this.applyCrusherPressureDelta(PHYSICS_CONFIG.volatileDetonatePressurePx);
    this.showFloatingTip(bx, by - 20, 'POP! CRUSHER +SURGE', '#ffae52');

    // Scatter neighboring scrap violently outward/upward
    for (const other of this.partsByBodyId.values()) {
      if (other.isMerging) continue;
      const dx = other.body.position.x - bx;
      const dy = other.body.position.y - by;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.1 && dist <= PHYSICS_CONFIG.volatileBlastRadiusPx) {
        const falloff = 1 - dist / PHYSICS_CONFIG.volatileBlastRadiusPx;
        const push = PHYSICS_CONFIG.volatileBlastStrength * (0.4 + falloff * 0.85);
        this.matter.body.setVelocity(other.body, {
          x: other.body.velocity.x + (dx / dist) * push,
          y: other.body.velocity.y + (dy / dist) * push - 2.8 * falloff,
        });
      }
    }

    // Award tiny dust Scrap for surviving detonation (or trigger loss if configured)
    this.saveData.scrap += 3;
    this.runScrapEarned += 3;
    this.updateHUD();

    if (
      LOSE_CONFIG.volatileExplosionEndsRun &&
      this.gameState === 'playing' &&
      this.wakePendingTimerMs <= 0
    ) {
      this.handleLoseCondition('VOLATILE DETONATION');
    }
  }

  private completeTutorial(): void {
    const wasIncomplete = this.tutorialStep < 4 && !this.saveData.tutorialDone;
    this.tutorialStep = 4;
    this.saveData.tutorialDone = true;
    platform.save(this.saveData);
    if (wasIncomplete) {
      platform.trackEvent('tutorial_completed');
    }
    if (this.hintBanner.visible) {
      this.tweens.add({
        targets: this.hintBanner,
        alpha: 0,
        duration: 300,
        onComplete: () => this.hintBanner.setVisible(false),
      });
    }
  }

  private updateHintState(): void {
    if (this.tutorialStep >= 4 || this.saveData.tutorialDone) {
      this.hintBanner.setVisible(false);
      return;
    }
    this.hintBanner.setVisible(true).setAlpha(1);
    const msgs = [
      '1/4  Tap anywhere to drop & merge!',
      '2/4  Match same parts to forge gears!',
      '3/4  Press & hold a part to PULL matches!',
      '4/4  Tap PULL/PUSH (or Q) to clear stacks!',
    ];
    this.hintText.setText(msgs[this.tutorialStep] ?? msgs[0]);
  }

  // ---------------------------------------------------------------------------
  // Tools: Shake & Laser
  // ---------------------------------------------------------------------------

  private triggerShakeTool(): void {
    if (this.gameState !== 'playing') return;
    this.ensureGameplayStarted();

    if (this.saveData.tools.shake > 0) {
      this.saveData.tools.shake -= 1;
    } else if (this.saveData.scrap >= TOOL_COSTS.shakeScrap) {
      this.saveData.scrap -= TOOL_COSTS.shakeScrap;
    } else if (platform.adsEnabled) {
      void (async () => {
        const ok = await platform.rewarded('free_shake');
        if (!this.scene.isActive() || !ok) return;
        this.saveData.tools.shake += 2;
        platform.save(this.saveData);
        platform.trackEvent('supply_ad_used', { placement: 'free_shake' });
        this.showFloatingTip(
          GAME_WIDTH / 2,
          BIN_GEOMETRY.bottom - 56,
          '+2 FREE SHAKES!',
          '#ffe082'
        );
        this.triggerShakeTool();
      })();
      return;
    } else {
      return;
    }

    // Disarm laser & release any held magnet so Shake acts cleanly on the whole bin.
    this.laserMode = false;
    if (this.magnetPart) this.releaseMagnetHold();

    platform.save(this.saveData);
    platform.trackEvent('shake_used');
    this.updateHUD();
    this.updateToolButtons();

    this.audio.playShake();
    haptics.shake();
    this.binVisualShake = 14;
    this.cameras.main.shake(220, 0.0085);

    for (const part of this.partsByBodyId.values()) {
      if (part.isMerging) continue;
      const vx = (Math.random() * 2 - 1) * PHYSICS_CONFIG.shakeImpulseX;
      const vy = Phaser.Math.FloatBetween(
        PHYSICS_CONFIG.shakeImpulseYMin,
        PHYSICS_CONFIG.shakeImpulseYMax
      );
      this.matter.body.setVelocity(part.body, {
        x: part.body.velocity.x + vx,
        y: part.body.velocity.y + vy,
      });
      part.overflowTimerMs = Math.max(0, part.overflowTimerMs - 850);
    }

    if (this.cryoPlates.length > 0) {
      this.chipCryoPlates(GAME_WIDTH / 2, BIN_GEOMETRY.bottom - 110, 400);
    }
  }

  private toggleLaserTool(): void {
    if (this.gameState !== 'playing') return;
    this.ensureGameplayStarted();
    if (this.laserMode) {
      this.laserMode = false;
      this.audio.playClick();
      this.updateToolButtons();
      return;
    }

    const canAfford =
      this.saveData.tools.laser > 0 || this.saveData.scrap >= TOOL_COSTS.laserScrap;
    if (!canAfford) {
      if (platform.adsEnabled) {
        void (async () => {
          const ok = await platform.rewarded('free_laser');
          if (!this.scene.isActive() || !ok) return;
          this.saveData.tools.laser += 1;
          platform.save(this.saveData);
          platform.trackEvent('supply_ad_used', { placement: 'free_laser' });
          this.showFloatingTip(
            GAME_WIDTH / 2,
            BIN_GEOMETRY.bottom - 56,
            'LASER CHARGED — PICK PART!',
            '#ff9e9e'
          );
          if (this.magnetPart) this.releaseMagnetHold();
          this.laserMode = true;
          this.updateHUD();
          this.updateToolButtons();
        })();
      }
      return;
    }

    if (this.magnetPart) this.releaseMagnetHold();
    this.laserMode = true;
    this.audio.playClick();
    this.updateToolButtons();
  }

  private fireLaserAtPart(part: ScrapPart): void {
    if (this.saveData.tools.laser > 0) {
      this.saveData.tools.laser -= 1;
    } else if (this.saveData.scrap >= TOOL_COSTS.laserScrap) {
      this.saveData.scrap -= TOOL_COSTS.laserScrap;
    } else {
      this.laserMode = false;
      this.updateToolButtons();
      return;
    }

    this.laserMode = false;
    platform.save(this.saveData);

    const tx = part.body.position.x;
    const ty = part.body.position.y;
    const originX = 270;
    const originY = 94;

    this.audio.playLaser();
    this.cameras.main.shake(110, 0.005);
    this.sparkEmitter.explode(22, tx, ty);
    this.shardEmitter.explode(14, tx, ty);
    this.smokeEmitter.explode(4, tx, ty);

    this.laserGfx.clear();
    this.laserGfx.lineStyle(12, 0xff2e4a, 0.45);
    this.laserGfx.lineBetween(originX, originY, tx, ty);
    this.laserGfx.lineStyle(5, 0xff7082, 0.9);
    this.laserGfx.lineBetween(originX, originY, tx, ty);
    this.laserGfx.lineStyle(2, 0xffffff, 1);
    this.laserGfx.lineBetween(originX, originY, tx, ty);
    this.laserGfx.fillStyle(0xffffff, 1);
    this.laserGfx.fillCircle(tx, ty, part.radius * 0.6);

    const gen = this.runGeneration;
    const laserTimer = this.time.delayedCall(PHYSICS_CONFIG.laserFlashMs, () => {
      if (gen === this.runGeneration) {
        this.laserGfx.clear();
      }
    });
    this.activeTimers.push(laserTimer);

    const scrapRefund = Math.max(2, Math.floor(getPartDef(part.tier).scrapValue * 0.5));
    this.destroyPart(part);
    this.awardScoreAndScrap(25, scrapRefund, tx, ty, `ZAP! +${scrapRefund}`);
  }

  // ---------------------------------------------------------------------------
  // Titan Wake-Up Sequence (2.15s punchy payoff)
  // ---------------------------------------------------------------------------

  private startTitanWakeUp(): void {
    if (this.gameState !== 'playing') return;
    this.gameState = 'waking';
    this.laserMode = false;
    this.isAimingClaw = false;
    this.clawPartSprite.setVisible(false);
    this.clawStatusGfx.clear();
    this.aimGuideGfx.clear();
    this.magnetFieldGfx.clear();
    this.fxGfx.clear();
    this.drawDangerLine(0);
    if (this.magnetPart) this.releaseMagnetHold();
    this.pendingMerges = [];
    this.wakeElapsedMs = 0;
    this.wakeSlammed = false;
    this.wakeNextSwapped = false;

    this.audio.playTitanWake();
    haptics.titanWake();
    this.cameras.main.shake(580, 0.006);
    this.updateToolButtons();
  }

  private updateTitanWakeUp(dtMs: number): void {
    this.wakeElapsedMs += dtMs;
    const t = this.wakeElapsedMs;
    const dur = Math.max(800, WIN_CONFIG.wakeUpSlamDurationMs);
    const slamAt = dur * 0.3;
    const waveEnd = dur * 0.48;
    const swapOrWinAt = dur * 0.78;

    const surge =
      t < dur * 0.42
        ? Phaser.Math.Clamp(t / Math.max(1, slamAt), 0, 1)
        : Math.max(0, 1 - (t - dur * 0.42) / (dur * 0.36));
    this.updateTitanDynamicVisuals(this.simTimeMs / 1000, surge);

    const og = this.wakeOverlayGfx;
    og.clear();

    if (!this.wakeSlammed && t >= slamAt) {
      this.wakeSlammed = true;
      this.cameras.main.flash(220, 175, 250, 255, false);
      this.cameras.main.shake(320, 0.015);
      this.binVisualShake = 18;

      let clearScrap = 0;
      const toClear = Array.from(this.partsByBodyId.values());
      for (const p of toClear) {
        clearScrap += Math.max(1, getPartDef(p.tier).scrapValue);
        this.sparkEmitter.explode(10, p.body.position.x, p.body.position.y);
        this.shardEmitter.explode(6, p.body.position.x, p.body.position.y);
        this.smokeEmitter.explode(2, p.body.position.x, p.body.position.y);
        this.destroyPart(p);
      }
      this.cryoPlates = [];
      this.drawCryoPlates();

      const totalBonusScrap = this.titanDef.bonusScrap + clearScrap;
      const totalBonusScore = this.titanDef.bonusScore;
      this.score += totalBonusScore;
      this.saveData.scrap += totalBonusScrap;
      this.runScrapEarned += totalBonusScrap;
      this.runTitansWoken += 1;
      this.saveData.titansWoken += 1;
      this.unlockAchievement('first_titan');
      platform.celebrate();
      if (this.score > this.saveData.highScore) {
        this.saveData.highScore = this.score;
      }

      this.magnetBattery = Math.min(
        this.magnetMaxBattery,
        this.magnetBattery + this.magnetMaxBattery * 0.5
      );
      this.magnetLowBeeped = false;

      platform.save(this.saveData);
      platform.reportPlatformEvent('level_completed');
      platform.trackEvent('titan_awoken', {
        wave: this.titanIndex + 1,
        score: this.score,
      });
      this.updateHUD();
      this.updateToolButtons();
      this.drawMagnetGauge();

      this.wakeBannerTitle.setText(`${this.titanDef.code} AWOKEN!`);
      this.wakeBannerSub.setText(`+${totalBonusScrap} SCRAP  •  +${totalBonusScore} PTS`);
      this.wakeBanner.setVisible(true).setScale(0.6).setAlpha(1);
      this.tweens.killTweensOf(this.wakeBanner);
      this.tweens.add({
        targets: this.wakeBanner,
        scale: 1,
        duration: 240,
        ease: 'Back.Out',
      });
    }

    if (t >= slamAt - 20 && t <= waveEnd) {
      const p = Phaser.Math.Clamp((t - (slamAt - 20)) / Math.max(1, waveEnd - (slamAt - 20)), 0, 1);
      const waveY = BIN_GEOMETRY.top + p * (BIN_GEOMETRY.bottom - BIN_GEOMETRY.top);
      og.fillStyle(0x66fbff, (1 - p) * 0.55);
      og.fillRect(BIN_GEOMETRY.left, waveY - 26, BIN_GEOMETRY.right - BIN_GEOMETRY.left, 52);
      og.fillStyle(0xffffff, (1 - p) * 0.9);
      og.fillRect(BIN_GEOMETRY.left, waveY - 5, BIN_GEOMETRY.right - BIN_GEOMETRY.left, 10);
    }

    const reachedWin = !this.isEndlessMode && this.runTitansWoken >= WIN_CONFIG.titansToWinRun;

    if (!this.wakeNextSwapped && t >= swapOrWinAt) {
      this.wakeNextSwapped = true;
      if (reachedWin) {
        og.clear();
        this.wakeBanner.setVisible(false);
        this.triggerWin();
        return;
      }
      this.loadTitan(this.titanIndex + 1, true);
      this.tweens.add({
        targets: this.wakeBanner,
        alpha: 0,
        scale: 1.08,
        duration: Math.max(180, dur - swapOrWinAt - 60),
      });
    }

    if (t >= dur) {
      og.clear();
      this.wakeBanner.setVisible(false);
      if (platform.adsEnabled) {
        const gen = this.runGeneration;
        this.gameState = 'paused';
        this.cancelActivePointer();
        void platform.midgame().finally(() => {
          if (!this.scene.isActive() || gen !== this.runGeneration) return;
          if (this.gameState === 'paused' && !this.pauseModal) {
            this.uiBlockTimerMs = 200;
            this.gameState = 'playing';
            this.clawCooldownMs = 0;
            this.refreshClawSprite();
            if (this.hasStartedGameplay) platform.gameplayStart();
          }
        });
        return;
      }
      this.gameState = 'playing';
      this.clawCooldownMs = 0;
      this.refreshClawSprite();
    }
  }

  // ---------------------------------------------------------------------------
  // Fixed-Step Update Loop
  // ---------------------------------------------------------------------------

  override update(_time: number, delta: number): void {
    const dtMs = Math.min(delta, PHYSICS_CONFIG.maxFrameDeltaMs);

    if (
      this.gameState === 'paused' ||
      this.gameState === 'rescue' ||
      this.gameState === 'win' ||
      this.gameState === 'gameover'
    ) {
      this.audio.setMagnetHum(false, 0, 1);
      this.audio.setAmbientState(false, false, 0);
      return;
    }

    this.simTimeMs += dtMs;
    this.runElapsedMs += dtMs;
    if (this.uiBlockTimerMs > 0) {
      this.uiBlockTimerMs = Math.max(0, this.uiBlockTimerMs - dtMs);
    }
    if (this.overdriveTimerMs > 0) {
      this.overdriveTimerMs = Math.max(0, this.overdriveTimerMs - dtMs);
      if (this.overdriveTimerMs === 0) {
        this.showFloatingTip(
          GAME_WIDTH / 2,
          BIN_GEOMETRY.top + 54,
          'Overdrive ended',
          '#9eb6c4'
        );
      }
    }

    // Smooth visual glide of the dynamic crusher ceiling
    this.visualCrusherPressurePx +=
      (this.crusherPressurePx - this.visualCrusherPressurePx) * Math.min(1, dtMs * 0.008);

    // Eye blink cycle
    this.eyeBlinkTimerMs -= dtMs;
    if (this.eyeBlinkTimerMs <= 0) {
      this.eyeBlinkProgress = Math.min(1, this.eyeBlinkProgress + dtMs / 75);
      if (this.eyeBlinkProgress >= 1) {
        this.eyeBlinkTimerMs = 2600 + Math.random() * 3400;
      }
    } else if (this.eyeBlinkProgress > 0) {
      this.eyeBlinkProgress = Math.max(0, this.eyeBlinkProgress - dtMs / 95);
    }

    // Ambient shoulder steam
    this.steamTimerMs -= dtMs;
    if (this.steamTimerMs <= 0) {
      this.steamTimerMs = 950 + Math.random() * 1400;
      this.smokeEmitter.explode(1, Math.random() < 0.5 ? 48 : 492, 92);
    }

    // Bin shake decay
    if (this.binVisualShake > 0.1) {
      this.binVisualShake *= 0.85;
      this.binContainer.x = (Math.random() - 0.5) * this.binVisualShake;
      this.binContainer.y = (Math.random() - 0.5) * this.binVisualShake * 0.6;
    } else {
      this.binVisualShake = 0;
      this.binContainer.x = 0;
      this.binContainer.y = 0;
    }

    if (this.gameState === 'waking') {
      this.updateTitanWakeUp(dtMs);
      return;
    }

    if (this.wakePendingTimerMs > 0) {
      this.wakePendingTimerMs -= dtMs;
      if (this.wakePendingTimerMs <= 0) {
        this.startTitanWakeUp();
        return;
      }
    }

    // Promote steady bin hold (>= 175ms) into active Magnet Hold without stealing quick taps
    if (
      this.pendingMagnetPart &&
      !this.magnetPart &&
      this.gameState === 'playing' &&
      this.simTimeMs - this.pendingMagnetStartMs >= 175
    ) {
      const targetPart = this.pendingMagnetPart;
      this.pendingMagnetPart = null;
      if (!targetPart.isMerging && this.partsByBodyId.has(targetPart.body.id)) {
        this.isAimingClaw = false;
        this.startMagnetHold(targetPart);
      }
    }

    // Keyboard claw nudging
    if (
      this.cursors &&
      !this.magnetPart &&
      !this.laserMode &&
      !platform.isAdPlaying
    ) {
      const moveLeft = this.cursors.left.isDown || this.keyA?.isDown;
      const moveRight = this.cursors.right.isDown || this.keyD?.isDown;
      if (moveLeft || moveRight) {
        this.ensureGameplayStarted();
      }
      if (moveLeft) this.clawTargetX -= (310 * dtMs) / 1000;
      if (moveRight) this.clawTargetX += (310 * dtMs) / 1000;
      this.clawTargetX = this.clampClawX(this.clawTargetX, this.currentDropTier);
    }

    this.clawX += (this.clawTargetX - this.clawX) * Math.min(1, dtMs * 0.025);
    this.clawContainer.x = this.clawX;

    if (this.clawCooldownMs > 0) {
      this.clawCooldownMs -= dtMs;
      if (this.clawCooldownMs <= 0) {
        this.clawCooldownMs = 0;
        this.refreshClawSprite();
      }
    }

    // Brief hit-stop freeze frame on big merges for punchy arcade feel
    if (this.hitstopTimerMs > 0) {
      this.hitstopTimerMs = Math.max(0, this.hitstopTimerMs - dtMs);
      this.updateShockwaves(dtMs);
      this.drawDynamicFX();
      return;
    }

    this.updateShockwaves(dtMs);

    // Manual fixed-step Matter.js simulation
    this.physicsAccumulatorMs += dtMs;
    let steps = 0;
    const stepMs = PHYSICS_CONFIG.fixedStepMs;
    const stepSec = stepMs / 1000;

    while (this.physicsAccumulatorMs >= stepMs && steps < PHYSICS_CONFIG.maxSubsteps) {
      this.stepMagnetPhysics(stepSec);
      this.matter.world.step(stepMs);
      this.clampAllBodyVelocities();
      this.physicsAccumulatorMs -= stepMs;
      steps++;
    }

    this.processPendingMerges();
    this.stepMutators(dtMs);

    // Sync sprites & evaluate LOSE_CONFIG overflow + optional drop cap
    let maxWarningRatio = 0;
    let dangerEyeX: number | null = null;
    let overflowTriggered = false;
    const limitY = this.crusherLineY;

    for (const part of this.partsByBodyId.values()) {
      const bx = part.body.position.x;
      const by = part.body.position.y;
      part.sprite.x = bx + this.binContainer.x;
      part.sprite.y = by + this.binContainer.y;
      part.sprite.rotation = part.body.angle;
      if (part.tierLabel) {
        part.tierLabel.x = part.sprite.x;
        part.tierLabel.y = part.sprite.y;
      }

      if (
        part.hasCollided &&
        !part.isMerging &&
        by - part.radius * PHYSICS_CONFIG.overflowBodyTopFactor < limitY
      ) {
        part.overflowTimerMs += dtMs;
        if (part.overflowTimerMs >= LOSE_CONFIG.overflowWarningMs) {
          part.reachedDanger = true;
          const warnSpan = Math.max(1, LOSE_CONFIG.overflowGraceMs - LOSE_CONFIG.overflowWarningMs);
          const ratio = Phaser.Math.Clamp(
            (part.overflowTimerMs - LOSE_CONFIG.overflowWarningMs) / warnSpan,
            0.08,
            1
          );
          if (ratio > maxWarningRatio) {
            maxWarningRatio = ratio;
            dangerEyeX = bx;
          }
        }
        if (part.overflowTimerMs >= LOSE_CONFIG.overflowGraceMs) {
          overflowTriggered = true;
        }
      } else {
        part.overflowTimerMs = Math.max(
          0,
          part.overflowTimerMs - dtMs * PHYSICS_CONFIG.overflowDecayRate
        );
        if (part.reachedDanger && part.overflowTimerMs <= 0) {
          part.reachedDanger = false;
          this.awardClutchSave(bx, by - part.radius);
        }
      }
    }

    this.currentDangerEyeX = dangerEyeX;
    this.currentMaxDangerRatio = maxWarningRatio;

    if (maxWarningRatio > 0) {
      this.audio.playWarningTick();
      if (this.simTimeMs - this.lastWarningHapticMs >= 950) {
        this.lastWarningHapticMs = this.simTimeMs;
        haptics.warning();
      }
    }

    this.audio.setAmbientState(true, this.overdriveTimerMs > 0, maxWarningRatio);
    this.updateTitanDynamicVisuals(this.simTimeMs / 1000, 0);
    this.redrawGoalSlots();
    this.drawCryoPlates();
    this.drawOverdriveBar();
    this.drawComboHud();
    this.drawDangerLine(maxWarningRatio);
    this.drawAimGuide();
    this.drawDynamicFX();
    this.drawMagnetGauge();

    if (this.gameState === 'playing' && this.wakePendingTimerMs <= 0) {
      if (overflowTriggered) {
        this.handleLoseCondition('CRUSHER OVERFLOW');
      } else if (
        LOSE_CONFIG.maxDropsAllowed !== null &&
        this.runDropsUsed >= LOSE_CONFIG.maxDropsAllowed &&
        this.clawCooldownMs <= 0 &&
        this.pendingMerges.length === 0 &&
        this.activeGoalFX.length === 0
      ) {
        this.outOfDropsWaitMs += dtMs;
        if (this.outOfDropsWaitMs >= 1400) {
          this.handleLoseCondition('OUT OF DROPS');
        }
      } else {
        this.outOfDropsWaitMs = 0;
      }
    } else {
      this.outOfDropsWaitMs = 0;
    }
  }

  private clampAllBodyVelocities(): void {
    const maxV = PHYSICS_CONFIG.maxBodyVelocity;
    const maxVSq = maxV * maxV;
    const { left, right, bottom } = BIN_GEOMETRY;

    for (const part of this.partsByBodyId.values()) {
      const b = part.body;
      const vx = b.velocity.x;
      const vy = b.velocity.y;
      const sq = vx * vx + vy * vy;
      if (sq > maxVSq) {
        const s = maxV / Math.sqrt(sq);
        this.matter.body.setVelocity(b, { x: vx * s, y: vy * s });
      }

      const minX = left + part.radius;
      const maxX = right - part.radius;
      const maxY = bottom - part.radius;
      if (b.position.x < minX || b.position.x > maxX || b.position.y > maxY) {
        const clampedX = Phaser.Math.Clamp(b.position.x, minX, maxX);
        const clampedY = Math.min(b.position.y, maxY);
        this.matter.body.setPosition(b, { x: clampedX, y: clampedY });
        this.matter.body.setVelocity(b, {
          x:
            (b.position.x < minX && b.velocity.x < 0) ||
            (b.position.x > maxX && b.velocity.x > 0)
              ? 0
              : b.velocity.x,
          y: b.position.y > maxY && b.velocity.y > 0 ? 0 : b.velocity.y,
        });
      }
    }
  }

  private triggerSquash(part: ScrapPart, impactSpeed: number): void {
    if (part.isMerging || !part.sprite.active) return;
    if (this.simTimeMs - part.lastSquashMs < 130) return;
    part.lastSquashMs = this.simTimeMs;

    const base = 0.5;
    const isSpring = part.tier === 3;
    const maxAmt = isSpring ? 0.24 : 0.16;
    const amt = Phaser.Math.Clamp((impactSpeed - 2.6) / 28, 0.04, maxAmt);
    this.tweens.killTweensOf(part.sprite);
    part.sprite.setScale(base * (1 + amt), base * (1 - amt * 0.85));
    this.tweens.add({
      targets: part.sprite,
      scaleX: base,
      scaleY: base,
      duration: isSpring ? 210 : 145,
      ease: 'Back.Out',
    });
  }

  private spawnShockwave(
    x: number,
    y: number,
    startR: number,
    maxR: number,
    color: number,
    lineWidth: number
  ): void {
    this.shockwaveRings.push({
      x,
      y,
      radius: startR,
      maxRadius: maxR,
      alpha: 0.95,
      color,
      lineWidth,
    });
  }

  private updateShockwaves(dtMs: number): void {
    if (this.shockwaveRings.length === 0) return;
    const dtSec = dtMs / 1000;
    this.shockwaveRings = this.shockwaveRings.filter((ring) => {
      ring.radius += (ring.maxRadius - ring.radius) * Math.min(1, dtSec * 12) + dtSec * 45;
      ring.alpha -= dtSec * 3.1;
      return ring.alpha > 0.04 && ring.radius < ring.maxRadius * 1.08;
    });
  }

  private drawAimGuide(): void {
    const g = this.aimGuideGfx;
    g.clear();
    if (
      this.gameState !== 'playing' ||
      this.clawCooldownMs > 0 ||
      this.laserMode ||
      this.magnetPart
    ) {
      return;
    }

    const rDrop = getPartDef(this.currentDropTier).radius;
    const startY = BIN_GEOMETRY.clawDropY + rDrop + 5;
    let landingY = BIN_GEOMETRY.bottom - rDrop;
    let willMatch = false;

    // Exact circle-circle first-impact Y prediction directly below clawX
    for (const p of this.partsByBodyId.values()) {
      if (p.isMerging) continue;
      const dx = Math.abs(p.body.position.x - this.clawX);
      const sumR = p.radius + rDrop;
      if (dx < sumR) {
        const dy = Math.sqrt(sumR * sumR - dx * dx);
        const hitY = p.body.position.y - dy;
        if (hitY < landingY) {
          landingY = hitY;
          willMatch =
            p.tier === this.currentDropTier && !p.isRusty && !this.currentDropRusty;
        }
      }
    }

    const guideColor = willMatch ? 0x4dffb8 : 0x8cf4ff;
    const lineEndY = Math.max(startY, landingY - rDrop);
    g.lineStyle(2, guideColor, willMatch ? 0.52 : 0.28);
    for (let y = startY; y < lineEndY; y += 14) {
      g.lineBetween(this.clawX, y, this.clawX, Math.min(y + 7, lineEndY));
    }

    // Translucent landing ghost preview circle shows exact fit before releasing!
    if (landingY >= BIN_GEOMETRY.clawDropY + 12) {
      g.fillStyle(guideColor, willMatch ? 0.16 : 0.08);
      g.fillCircle(this.clawX, landingY, rDrop);
      g.lineStyle(2, guideColor, willMatch ? 0.85 : 0.48);
      g.strokeCircle(this.clawX, landingY, rDrop);
      if (willMatch) {
        g.fillStyle(0xffffff, 0.75);
        g.fillCircle(this.clawX, landingY, 3.5);
      }
    }
  }

  private drawRustRing(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    r: number,
    angle: number
  ): void {
    g.lineStyle(4.5, 0x8c3a14, 0.95);
    g.strokeCircle(x, y, r - 1);
    g.lineStyle(2.5, 0xe0702b, 0.9);
    const segs = 7;
    for (let i = 0; i < segs; i++) {
      const a = angle + (i / segs) * Math.PI * 2;
      const sx = x + Math.cos(a) * (r - 2);
      const sy = y + Math.sin(a) * (r - 2);
      g.fillStyle(0xb84a1b, 0.95);
      g.fillCircle(sx, sy, Math.max(3, r * 0.14));
    }
  }

  private drawVolatileRing(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    r: number,
    urgency: number
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * (0.014 + urgency * 0.032));
    const col = urgency > 0.6 ? 0xff3b3b : 0xffbe33;
    g.lineStyle(3.5, col, 0.55 + pulse * 0.45);
    g.strokeCircle(x, y, r + 3.5);

    if (urgency > 0.02) {
      g.lineStyle(4.5, urgency > 0.65 ? 0xff5252 : 0xffe066, 0.98);
      g.beginPath();
      g.arc(x, y, r + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * urgency, false);
      g.strokePath();
    }
  }

  private drawDynamicFX(): void {
    const mg = this.magnetFieldGfx;
    const g = this.fxGfx;
    mg.clear();
    g.clear();

    // 0. Expanding merge shockwave rings
    for (const ring of this.shockwaveRings) {
      g.lineStyle(ring.lineWidth, ring.color, Math.max(0, ring.alpha));
      g.strokeCircle(ring.x + this.binContainer.x, ring.y + this.binContainer.y, ring.radius);
    }

    // 0.5 Soft matching-tier highlight halos when aiming a clean claw drop
    if (
      this.gameState === 'playing' &&
      this.clawCooldownMs <= 0 &&
      !this.magnetPart &&
      !this.laserMode &&
      !this.currentDropRusty
    ) {
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.008);
      for (const part of this.partsByBodyId.values()) {
        if (part.isMerging || part.isRusty || part.tier !== this.currentDropTier) continue;
        g.lineStyle(2, 0x8cfaff, 0.22 + pulse * 0.22);
        g.strokeCircle(
          part.body.position.x + this.binContainer.x,
          part.body.position.y + this.binContainer.y,
          part.radius + 3.5
        );
      }
    }

    // 1. Mutator overlays on individual scrap parts
    for (const part of this.partsByBodyId.values()) {
      const px = part.body.position.x + this.binContainer.x;
      const py = part.body.position.y + this.binContainer.y;
      if (part.isRusty) {
        this.drawRustRing(g, px, py, part.radius, part.body.angle);
      } else if (part.isVolatile) {
        const urgency = Phaser.Math.Clamp(
          part.volatileFuseMs / PHYSICS_CONFIG.volatileFuseMs,
          0,
          1
        );
        this.drawVolatileRing(g, px, py, part.radius, urgency);
      }
    }

    // 2. Pending steady hold lock-on ring (0..175ms before Magnet activates)
    if (this.pendingMagnetPart && !this.pendingMagnetPart.isMerging && !this.magnetPart) {
      const ratio = Phaser.Math.Clamp((this.simTimeMs - this.pendingMagnetStartMs) / 175, 0, 1);
      if (ratio >= 0.25) {
        const px = this.pendingMagnetPart.body.position.x + this.binContainer.x;
        const py = this.pendingMagnetPart.body.position.y + this.binContainer.y;
        const col = this.magnetPolarity === 'repel' ? 0xff703d : 0x3bf2ff;
        g.lineStyle(3.5, col, 0.88);
        g.beginPath();
        g.arc(
          px,
          py,
          this.pendingMagnetPart.radius + 7,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * ratio,
          false
        );
        g.strokePath();
      }
    } else if (
      this.tutorialStep === 2 &&
      !this.saveData.tutorialDone &&
      !this.magnetPart &&
      this.gameState === 'playing'
    ) {
      // Visual Magnet discovery hint: gently pulse one matching settled pair within pull radius
      const settled = Array.from(this.partsByBodyId.values()).filter(
        (p) => !p.isMerging && this.isPartSettled(p)
      );
      let pairA: ScrapPart | null = null;
      let pairB: ScrapPart | null = null;
      for (let i = 0; i < settled.length && !pairA; i++) {
        for (let j = i + 1; j < settled.length; j++) {
          if (settled[i].tier !== settled[j].tier) continue;
          const dist = Phaser.Math.Distance.Between(
            settled[i].body.position.x,
            settled[i].body.position.y,
            settled[j].body.position.x,
            settled[j].body.position.y
          );
          if (dist <= PHYSICS_CONFIG.magnetRadius && dist > settled[i].radius * 2 + 8) {
            pairA = settled[i];
            pairB = settled[j];
            break;
          }
        }
      }
      if (pairA && pairB) {
        const pAlpha = 0.22 + 0.16 * Math.sin(this.simTimeMs * 0.008);
        g.lineStyle(2, 0x3bf2ff, pAlpha);
        this.drawJaggedBolt(
          g,
          pairA.body.position.x,
          pairA.body.position.y,
          pairB.body.position.x,
          pairB.body.position.y,
          4,
          4
        );
      }
    }

    // 2. Active Magnet field (clipped cleanly inside bin interior), arcs & polarity color
    if (this.magnetPart && !this.magnetPart.isMerging) {
      const held = this.magnetPart;
      const hx = held.body.position.x;
      const hy = held.body.position.y;
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * 0.02);
      const isRepel = this.magnetPolarity === 'repel';
      const baseColor = isRepel ? 0xff703d : 0x2de6ff;
      const coreColor = this.magnetOvercharged ? 0xfff5ad : isRepel ? 0xffdec7 : 0xd9ffff;

      mg.lineStyle(this.magnetOvercharged ? 3.5 : 2.5, baseColor, 0.36 + pulse * 0.2);
      mg.strokeCircle(hx, hy, PHYSICS_CONFIG.magnetRadius);
      mg.fillStyle(baseColor, isRepel ? 0.09 : 0.075);
      mg.fillCircle(hx, hy, PHYSICS_CONFIG.magnetRadius);

      // Animated expanding/contracting polarity wave ring
      const wavePhase = (this.simTimeMs * 0.0022) % 1;
      const waveR = isRepel
        ? held.radius + wavePhase * (PHYSICS_CONFIG.magnetRadius - held.radius)
        : PHYSICS_CONFIG.magnetRadius - wavePhase * (PHYSICS_CONFIG.magnetRadius - held.radius);
      mg.lineStyle(2, coreColor, (1 - wavePhase) * 0.45);
      mg.strokeCircle(hx, hy, waveR);

      g.lineStyle(4, baseColor, 0.92);
      g.strokeCircle(hx, hy, held.radius + 5 + pulse * 2.5);
      g.lineStyle(2, coreColor, 0.95);
      g.strokeCircle(hx, hy, held.radius + 3);

      for (const target of this.magnetAffectedTargets) {
        const tx = target.body.position.x;
        const ty = target.body.position.y;
        g.lineStyle(this.magnetOvercharged ? 7.5 : 5.5, baseColor, 0.34);
        this.drawJaggedBolt(g, hx, hy, tx, ty, 6, 9);
        g.lineStyle(2.5, coreColor, 0.96);
        this.drawJaggedBolt(g, hx, hy, tx, ty, 6, 7);

        g.lineStyle(3, baseColor, 0.85);
        g.strokeCircle(tx, ty, target.radius + 4);
      }

      // Directional outward arrows in PUSH mode so polarity is unmistakable at a glance
      if (isRepel) {
        const arrowR = held.radius + 20 + ((this.simTimeMs * 0.045) % 24);
        g.lineStyle(3, 0xffaa70, 0.92);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const ax = hx + Math.cos(a) * arrowR;
          const ay = hy + Math.sin(a) * arrowR;
          const tx = hx + Math.cos(a) * (arrowR + 12);
          const ty = hy + Math.sin(a) * (arrowR + 12);
          g.lineBetween(ax, ay, tx, ty);
          g.lineBetween(tx, ty, tx + Math.cos(a + 2.5) * 6, ty + Math.sin(a + 2.5) * 6);
          g.lineBetween(tx, ty, tx + Math.cos(a - 2.5) * 6, ty + Math.sin(a - 2.5) * 6);
        }
      }
    }

    // 3. Overflow pulsing red warning ring & countdown arc (starts at LOSE_CONFIG.overflowWarningMs)
    for (const part of this.partsByBodyId.values()) {
      if (part.overflowTimerMs < LOSE_CONFIG.overflowWarningMs) continue;
      const warnSpan = Math.max(1, LOSE_CONFIG.overflowGraceMs - LOSE_CONFIG.overflowWarningMs);
      const ratio = Phaser.Math.Clamp(
        (part.overflowTimerMs - LOSE_CONFIG.overflowWarningMs) / warnSpan,
        0,
        1
      );
      const pulse = 0.5 + 0.5 * Math.sin(this.simTimeMs * (0.015 + ratio * 0.025));
      const px = part.body.position.x + this.binContainer.x;
      const py = part.body.position.y + this.binContainer.y;
      const ringR = part.radius + 6 + pulse * 4;

      g.lineStyle(4, 0xff3b3b, 0.45 + pulse * 0.5);
      g.strokeCircle(px, py, ringR);
      g.lineStyle(5, 0xffd2d2, 0.95);
      g.beginPath();
      g.arc(px, py, ringR + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false);
      g.strokePath();
    }

    // 4. Laser reticle overlay
    if (this.laserMode) {
      g.lineStyle(2.5, 0xff4252, 0.6);
      g.strokeRect(
        BIN_GEOMETRY.left + 2,
        BIN_GEOMETRY.top + 2,
        BIN_GEOMETRY.right - BIN_GEOMETRY.left - 4,
        BIN_GEOMETRY.bottom - BIN_GEOMETRY.top - 4
      );
      const hovered = this.findPartAtPoint(this.lastPointerX, this.lastPointerY, true, 16);
      if (hovered) {
        const px = hovered.body.position.x;
        const py = hovered.body.position.y;
        const rr = hovered.radius + 8;
        g.lineStyle(3, 0xff4d5a, 0.95);
        g.strokeCircle(px, py, rr);
        g.lineBetween(px - rr - 8, py, px - rr + 6, py);
        g.lineBetween(px + rr - 6, py, px + rr + 8, py);
        g.lineBetween(px, py - rr - 8, px, py - rr + 6);
        g.lineBetween(px, py + rr - 6, px, py + rr + 8);
      }
    }
  }

  private drawJaggedBolt(
    g: Phaser.GameObjects.Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    segments: number,
    jitter: number
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;

    g.beginPath();
    g.moveTo(x1, y1);
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const offset = (Math.random() * 2 - 1) * jitter;
      g.lineTo(x1 + dx * t + nx * offset, y1 + dy * t + ny * offset);
    }
    g.lineTo(x2, y2);
    g.strokePath();
  }

  // ---------------------------------------------------------------------------
  // Win / Lose State Evaluation, Rescue (ADS_ENABLED gated), Pause & Modals
  // ---------------------------------------------------------------------------

  private formatTimeMs(ms: number | null): string {
    if (ms === null || !Number.isFinite(ms)) return '--:--';
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  private handleLoseCondition(reason: string): void {
    // Prevent Lose from colliding with an already-running Win/Wake-Up/Pause state.
    if (this.gameState !== 'playing' || this.wakePendingTimerMs > 0) return;
    this.lastLoseReason = reason;
    this.cancelActivePointer();
    this.laserMode = false;
    this.aimGuideGfx.clear();
    this.magnetFieldGfx.clear();
    this.drawDynamicFX();
    this.updateToolButtons();

    platform.save(this.saveData);
    platform.gameplayStop();

    if (
      reason === 'CRUSHER OVERFLOW' &&
      platform.adsEnabled &&
      !this.usedRescueThisRun
    ) {
      this.gameState = 'rescue';
      this.openRescueModal();
    } else {
      this.triggerGameOver();
    }
  }

  private triggerWin(): void {
    if (this.gameState !== 'waking') return;
    this.gameState = 'win';
    this.endScreenShownAtMs = performance.now();
    this.cancelActivePointer();
    this.laserMode = false;
    this.aimGuideGfx.clear();
    this.magnetFieldGfx.clear();
    this.drawDynamicFX();
    this.updateToolButtons();

    // Award WIN_CONFIG bonus Scrap and record best win time
    this.saveData.scrap += WIN_CONFIG.winBonusScrap;
    this.runScrapEarned += WIN_CONFIG.winBonusScrap;
    if (this.saveData.bestWinTimeMs === null || this.runElapsedMs < this.saveData.bestWinTimeMs) {
      this.saveData.bestWinTimeMs = Math.floor(this.runElapsedMs);
    }
    if (this.score > this.saveData.highScore) {
      this.saveData.highScore = this.score;
    }
    this.recordRunHistory();
    this.unlockAchievement('campaign_win');

    platform.save(this.saveData);
    platform.postScore(this.score);
    platform.celebrate();
    platform.reportPlatformEvent('level_completed');
    platform.trackEvent('campaign_won', {
      score: this.score,
      duration_sec: Math.round(this.runElapsedMs / 1000),
      max_combo: this.runMaxCombo,
    });
    platform.gameplayStop();
    this.audio.setAmbientState(false, false, 0);
    this.updateHUD();
    this.audio.playVictoryFanfare();
    haptics.win();

    // Celebratory fireworks inside the foundry bay (cancelled automatically on restart/endless)
    const gen = this.runGeneration;
    [130, 270, 410].forEach((fx, i) => {
      const t = this.time.delayedCall(i * 140, () => {
        if (gen !== this.runGeneration) return;
        this.sparkEmitter.explode(26, fx, 460 + (i % 2) * 80);
        this.shardEmitter.explode(18, fx, 460 + (i % 2) * 80);
        this.cyanEmitter.explode(16, fx, 460 + (i % 2) * 80);
      });
      this.activeTimers.push(t);
    });

    this.openWinModal();
  }

  private openWinModal(): void {
    this.closeAllModals();
    const modal = this.add.container(0, 0).setDepth(60);
    const dim = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x03080a, 0.8)
      .setInteractive();

    const card = this.createModalCard(GAME_WIDTH / 2, GAME_HEIGHT / 2, 444, 540, 0x2df5a8);

    card.add(
      this.add
        .text(0, -218, 'YOU WIN!', {
          fontFamily: FONT_BOLD,
          fontSize: '38px',
          color: '#7efce0',
          stroke: '#06261d',
          strokeThickness: 6,
        })
        .setOrigin(0.5)
    );
    card.add(
      this.add
        .text(
          0,
          -174,
          this.beatHighScoreThisRun
            ? `NEW BEST!  •  ${WIN_CONFIG.titansToWinRun}/${WIN_CONFIG.titansToWinRun} TITANS`
            : `${WIN_CONFIG.titansToWinRun}/${WIN_CONFIG.titansToWinRun} TITANS AWOKEN`,
          {
            fontFamily: FONT_MONO,
            fontSize: '12.5px',
            fontStyle: 'bold',
            color: this.beatHighScoreThisRun ? '#ffea75' : '#ffe082',
          }
        )
        .setOrigin(0.5)
    );

    const sg = this.add.graphics();
    sg.fillStyle(0x0d1b20, 1);
    sg.fillRoundedRect(-194, -148, 388, 198, 12);
    sg.lineStyle(2, 0x23695f, 1);
    sg.strokeRoundedRect(-194, -148, 388, 198, 12);
    card.add(sg);

    const rows: readonly [string, string, string, number, number][] = [
      ['FINAL SCORE', `${this.score}`, '#f2f7fa', -96, -110],
      ['BEST SCORE', `${this.saveData.highScore}`, '#ffe082', 96, -110],
      ['RUN TIME', this.formatTimeMs(this.runElapsedMs), '#8cf4ff', -96, -56],
      ['BEST TIME', this.formatTimeMs(this.saveData.bestWinTimeMs), '#7efce0', 96, -56],
      ['WIN BONUS', `+${WIN_CONFIG.winBonusScrap} SCRAP`, '#ffd466', -96, -2],
      ['RUN SCRAP', `+${this.runScrapEarned}`, '#ffc766', 96, -2],
    ];
    for (const [label, val, col, rx, ry] of rows) {
      card.add(
        this.add
          .text(rx, ry - 12, label, {
            fontFamily: FONT_MONO,
            fontSize: '9.5px',
            fontStyle: 'bold',
            color: '#82b0aa',
          })
          .setOrigin(0.5)
      );
      card.add(
        this.add
          .text(rx, ry + 11, val, {
            fontFamily: FONT_MONO,
            fontSize: '18px',
            fontStyle: 'bold',
            color: col,
          })
          .setOrigin(0.5)
      );
    }

    card.add(
      this.add
        .text(0, 34, `Best Combo: ${this.runMaxCombo}×  ·  Magnet Merges: ${this.runMagnetMerges}`, {
          fontFamily: FONT_MONO,
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#9eeeff',
        })
        .setOrigin(0.5)
    );

    const nextDef = getTitanDef(this.titanIndex + 1);
    const nextMut = MUTATOR_INFO[nextDef.mutator];
    card.add(
      this.add
        .text(0, 72, `Keep Playing → ${nextDef.code} ${nextDef.name} (${nextMut.label})`, {
          fontFamily: FONT_MONO,
          fontSize: '10.5px',
          fontStyle: 'bold',
          color: nextMut.color,
        })
        .setOrigin(0.5)
    );

    card.add(
      this.makeActionButton(0, 120, 304, 52, 0x16a374, 'NEXT RUN', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.triggerMidgameAndRestart();
      })
    );
    card.add(
      this.makeActionButton(0, 186, 304, 52, 0x1687a3, 'KEEP PLAYING (ENDLESS)', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.closeAllModals();
        this.continueEndlessMode();
      })
    );

    modal.add([dim, card]);
    this.winModal = modal;
  }

  private continueEndlessMode(): void {
    this.runGeneration += 1;
    this.clearScheduledFX();
    this.isEndlessMode = true;
    this.uiBlockTimerMs = 240;
    this.cancelActivePointer();
    this.laserMode = false;
    this.pendingMerges = [];
    this.wakePendingTimerMs = 0;
    this.outOfDropsWaitMs = 0;
    this.physicsAccumulatorMs = 0;
    this.binVisualShake = 0;
    this.binContainer.setPosition(0, 0);
    this.combo = 0;
    this.lastMergeTimeMs = -99999;
    this.wakeOverlayGfx.clear();
    this.wakeBanner.setVisible(false);
    this.magnetBattery = this.magnetMaxBattery;
    this.magnetLowBeeped = false;
    this.loadTitan(this.titanIndex + 1, true);
    this.clawCooldownMs = 0;
    this.refreshClawSprite();
    this.drawDangerLine(0);
    this.drawMagnetGauge();
    this.updateHUD();
    this.updateToolButtons();
    this.gameState = 'playing';
    platform.gameplayStart();
  }

  private openRescueModal(): void {
    this.closeAllModals();
    const modal = this.add.container(0, 0).setDepth(60);
    const dim = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x05080b, 0.74)
      .setInteractive();

    const card = this.createModalCard(GAME_WIDTH / 2, GAME_HEIGHT / 2, 404, 290, 0xff4c4c);
    card.add(
      this.add
        .text(0, -92, 'OVERFLOW!', { fontFamily: FONT_BOLD, fontSize: '30px', color: '#ff8a8a' })
        .setOrigin(0.5)
    );
    card.add(
      this.add
        .text(0, -48, 'Clear the top third of the bin\nand keep this run alive?', {
          fontFamily: FONT_MONO,
          fontSize: '14px',
          align: 'center',
          color: '#dce8f0',
        })
        .setOrigin(0.5)
    );
    card.add(
      this.makeActionButton(0, 26, 300, 56, 0x16a374, 'CLEAR TOP THIRD (AD)', () => {
        void (async () => {
          const ok = await platform.rewarded('clear_top_third');
          if (!this.scene.isActive()) return;
          if (ok) {
            this.usedRescueThisRun = true;
            this.clearTopThird();
            this.closeAllModals();
            this.uiBlockTimerMs = 200;
            this.gameState = 'playing';
            platform.gameplayStart();
          } else {
            this.showFloatingTip(
              GAME_WIDTH / 2,
              GAME_HEIGHT / 2 + 120,
              'Ad unavailable — tap END RUN or retry',
              '#ffb8a3'
            );
          }
        })();
      })
    );
    card.add(
      this.makeActionButton(0, 96, 220, 44, 0x3b444f, 'END RUN', () => {
        this.closeAllModals();
        this.triggerGameOver();
      })
    );

    modal.add([dim, card]);
    this.rescueModal = modal;
  }

  private clearTopThird(): void {
    const { top, bottom } = BIN_GEOMETRY;
    const cutoffY = top + (bottom - top) * LOSE_CONFIG.rescueClearTopFraction;
    this.crusherPressurePx = Math.max(0, this.crusherPressurePx - 24);
    for (const part of Array.from(this.partsByBodyId.values())) {
      part.overflowTimerMs = 0;
      if (part.body.position.y < cutoffY) {
        this.sparkEmitter.explode(14, part.body.position.x, part.body.position.y);
        this.destroyPart(part);
      }
    }
    this.cameras.main.flash(180, 120, 255, 220, false);
  }

  private recordRunHistory(): void {
    const entry = {
      score: this.score,
      titans: this.runTitansWoken,
      timeMs: Math.floor(this.runElapsedMs),
      maxCombo: this.runMaxCombo,
      mode: this.runMode,
    };
    const next = [...this.saveData.runHistory, entry]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    this.saveData.runHistory = next;

    if (this.runMode === 'daily') {
      const today = getTodayDateKey();
      if (
        !this.saveData.dailyBest ||
        this.saveData.dailyBest.date !== today ||
        this.score > this.saveData.dailyBest.score
      ) {
        this.saveData.dailyBest = { date: today, score: this.score };
      }
    }
  }

  private unlockAchievement(id: string): void {
    if (this.saveData.achievements.includes(id)) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;

    this.saveData.achievements.push(id);
    this.saveData.scrap += def.scrapReward;
    this.runScrapEarned += def.scrapReward;
    if (def.unlockThemeId && !this.saveData.unlockedThemes.includes(def.unlockThemeId)) {
      this.saveData.unlockedThemes.push(def.unlockThemeId);
    }
    platform.save(this.saveData);
    platform.reportPlatformEvent('player_got_achievement');
    platform.trackEvent('achievement_unlocked', { id });
    this.updateHUD();
    this.updateToolButtons();

    this.achievementQueue.push(id);
    this.showNextAchievementToast();
  }

  private showNextAchievementToast(): void {
    if (this.achievementToastActive || this.achievementQueue.length === 0) return;
    const id = this.achievementQueue.shift()!;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;

    this.achievementToastActive = true;
    this.audio.playAchievement();

    const c = this.add.container(GAME_WIDTH / 2, 34).setDepth(75).setAlpha(0);
    const bg = this.add.graphics();
    bg.fillStyle(0x0b1d26, 0.96);
    bg.fillRoundedRect(-172, -23, 344, 46, 12);
    bg.lineStyle(2.5, 0xffd85c, 1);
    bg.strokeRoundedRect(-172, -23, 344, 46, 12);
    c.add(bg);

    c.add(
      this.add
        .text(-156, -8, `★ TROPHY: ${def.name}`, {
          fontFamily: FONT_BOLD,
          fontSize: '12px',
          color: '#ffe57f',
        })
        .setOrigin(0, 0.5)
    );
    const sub = def.unlockThemeId
      ? `+${def.scrapReward} SCRAP  •  Skin unlocked!`
      : `+${def.scrapReward} SCRAP  •  ${def.description}`;
    c.add(
      this.add
        .text(-156, 10, sub, {
          fontFamily: FONT_MONO,
          fontSize: '9.5px',
          color: '#b8f4ff',
        })
        .setOrigin(0, 0.5)
    );

    this.achievementToastContainer = c;
    this.tweens.add({
      targets: c,
      y: 86,
      alpha: 1,
      duration: 240,
      ease: 'Back.Out',
      onComplete: () => {
        const stay = this.time.delayedCall(2200, () => {
          this.tweens.add({
            targets: c,
            y: 34,
            alpha: 0,
            duration: 220,
            onComplete: () => {
              c.destroy();
              if (this.achievementToastContainer === c) {
                this.achievementToastContainer = null;
              }
              this.achievementToastActive = false;
              this.showNextAchievementToast();
            },
          });
        });
        this.activeTimers.push(stay);
      },
    });
  }

  private triggerGameOver(): void {
    this.gameState = 'gameover';
    this.endScreenShownAtMs = performance.now();
    if (this.runScrapEarned < PHYSICS_CONFIG.minRunScrapOnLoss) {
      const topUp = PHYSICS_CONFIG.minRunScrapOnLoss - this.runScrapEarned;
      this.saveData.scrap += topUp;
      this.runScrapEarned += topUp;
      this.updateHUD();
    }
    this.recordRunHistory();
    this.audio.playGameOver();
    haptics.lose();
    this.audio.setMagnetHum(false, 0, 1);
    this.audio.setAmbientState(false, false, 0);
    platform.save(this.saveData);
    platform.postScore(this.score);
    if (this.beatHighScoreThisRun) {
      platform.celebrate();
    }
    platform.reportPlatformEvent('level_failed');
    platform.trackEvent('run_ended', {
      reason: this.lastLoseReason,
      score: this.score,
      titans: this.runTitansWoken,
      duration_sec: Math.round(this.runElapsedMs / 1000),
    });
    platform.gameplayStop();
    this.openGameOverModal();
  }

  private openPartsGuideModal(
    returnState: 'playing' | 'paused',
    initialTab: HubTab = this.activeHubTab
  ): void {
    if (this.guideModal) {
      this.guideModal.destroy();
      this.guideModal = null;
    } else {
      this.guideReturnState = returnState;
      if (returnState === 'playing') {
        this.gameState = 'paused';
        this.cancelActivePointer();
        this.aimGuideGfx.clear();
        this.magnetFieldGfx.clear();
        this.drawDynamicFX();
        this.audio.setAmbientState(false, false, 0);
        platform.gameplayStop();
      }
    }
    this.activeHubTab = initialTab;

    const modal = this.add.container(0, 0).setDepth(65);
    const dim = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x04070a, 0.82)
      .setInteractive();

    const card = this.createModalCard(GAME_WIDTH / 2, GAME_HEIGHT / 2, 484, 608, 0x36c7e0);

    // 3-Tab header selector
    const tabs: readonly { id: HubTab; label: string; x: number }[] = [
      { id: 'guide', label: 'GUIDE', x: -146 },
      { id: 'trophies', label: `TROPHIES ${this.saveData.achievements.length}/${ACHIEVEMENTS.length}`, x: 0 },
      { id: 'runs', label: 'RUNS & SKINS', x: 146 },
    ];
    for (const tab of tabs) {
      const active = tab.id === this.activeHubTab;
      const tBtn = this.makeActionButton(
        tab.x,
        -258,
        136,
        36,
        active ? 0x1687a3 : 0x202d38,
        tab.label,
        () => {
          this.audio.playClick();
          this.openPartsGuideModal(this.guideReturnState, tab.id);
        }
      );
      if (!active) tBtn.setAlpha(0.84);
      card.add(tBtn);
    }

    if (this.activeHubTab === 'guide') {
      card.add(
        this.add
          .text(0, -214, 'Merge two matching parts to forge the next tier!', {
            fontFamily: FONT_MONO,
            fontSize: '10.5px',
            color: '#a3c4d4',
          })
          .setOrigin(0.5)
      );

      const targetTiers = new Set(this.titanGoalSlots.map((s) => s.tier));
      const collectedTiers = new Set(
        this.titanGoalSlots.filter((s) => s.collected).map((s) => s.tier)
      );

      for (let t = 0; t < 8; t++) {
        const def = getPartDef(t);
        const col = t % 4;
        const row = Math.floor(t / 4);
        const px = -162 + col * 108;
        const py = row === 0 ? -144 : -52;
        const isTarget = targetTiers.has(t);
        const isDone = collectedTiers.has(t);

        const g = this.add.graphics();
        g.fillStyle(isDone ? 0x123b2c : isTarget ? 0x122c38 : 0x16202a, 1);
        g.fillRoundedRect(px - 44, py - 37, 88, 74, 10);
        g.lineStyle(isTarget ? 2.5 : 1.5, isDone ? 0x2df5a8 : isTarget ? 0x3be6ff : 0x334454, 1);
        g.strokeRoundedRect(px - 44, py - 37, 88, 74, 10);
        card.add(g);

        card.add(
          this.add
            .sprite(px, py - 8, partTextureKey(t))
            .setScale((18 / def.radius) * 0.5)
        );
        card.add(
          this.add
            .text(px, py + 19, `T${t + 1} ${def.shortName}`, {
              fontFamily: FONT_MONO,
              fontSize: '8.5px',
              fontStyle: 'bold',
              color: isDone ? '#8effd1' : isTarget ? '#8cfaff' : '#dce6ed',
            })
            .setOrigin(0.5)
        );
        if (isTarget) {
          card.add(
            this.add
              .text(px, py + 30, isDone ? 'DONE' : 'TARGET', {
                fontFamily: FONT_MONO,
                fontSize: '7.5px',
                fontStyle: 'bold',
                color: isDone ? '#66f7be' : '#ffd27a',
              })
              .setOrigin(0.5)
          );
        }
        if (col < 3) {
          card.add(
            this.add
              .text(px + 54, py, '→', {
                fontFamily: FONT_BOLD,
                fontSize: '18px',
                color: '#5ec9de',
              })
              .setOrigin(0.5)
          );
        }
      }

      const lg = this.add.graphics();
      lg.fillStyle(0x0d161e, 1);
      lg.fillRoundedRect(-216, 4, 432, 214, 12);
      lg.lineStyle(1.5, 0x2c4252, 1);
      lg.strokeRoundedRect(-216, 4, 432, 214, 12);
      card.add(lg);

      const mInfo = MUTATOR_INFO[this.titanDef.mutator];
      const lines = [
        '• HOLD [C / Shift]: Save 1 part to swap later!',
        '• OVERDRIVE ×2!: Merges fill top bar → 7s 2× pts',
        '  and 50% slower Magnet battery drain!',
        '• Magnet PULL: Hold settled part to pull match.',
        '• Magnet PUSH: Press Q / pill to clear crowding.',
        '• Overcharge: Above 65% battery = +35% power!',
        '• Locked Slots: Hit 2×/3× Combo or forge Piston.',
        `• Hazard (${mInfo.label}): ${mInfo.hint || 'None — learn the loop!'}`,
      ];
      card.add(
        this.add
          .text(-200, 18, lines.join('\n'), {
            fontFamily: FONT_MONO,
            fontSize: '10px',
            color: '#c9dfeb',
            lineSpacing: 11,
          })
          .setOrigin(0, 0)
      );
    } else if (this.activeHubTab === 'trophies') {
      card.add(
        this.add
          .text(0, -214, 'Earn Scrap rewards & unlock chassis themes!', {
            fontFamily: FONT_MONO,
            fontSize: '10.5px',
            color: '#ffe082',
          })
          .setOrigin(0.5)
      );

      ACHIEVEMENTS.forEach((ach, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const ax = col === 0 ? -110 : 110;
        const ay = -152 + row * 92;
        const done = this.saveData.achievements.includes(ach.id);

        const g = this.add.graphics();
        g.fillStyle(done ? 0x113329 : 0x151e28, 1);
        g.fillRoundedRect(ax - 102, ay - 38, 204, 76, 10);
        g.lineStyle(2, done ? 0x2df5a8 : 0x334454, 1);
        g.strokeRoundedRect(ax - 102, ay - 38, 204, 76, 10);
        card.add(g);

        card.add(
          this.add
            .text(ax - 90, ay - 20, `${done ? '★' : '○'} ${ach.name}`, {
              fontFamily: FONT_BOLD,
              fontSize: '11px',
              color: done ? '#ffe57f' : '#c8d6e0',
            })
            .setOrigin(0, 0.5)
        );
        card.add(
          this.add
            .text(ax - 90, ay + 2, ach.description, {
              fontFamily: FONT_MONO,
              fontSize: '8.7px',
              color: '#8fb0c4',
              wordWrap: { width: 184 },
            })
            .setOrigin(0, 0.5)
        );
        const rewardStr = ach.unlockThemeId
          ? `+${ach.scrapReward} SCRAP · +SKIN`
          : `+${ach.scrapReward} SCRAP`;
        card.add(
          this.add
            .text(ax - 90, ay + 24, done ? 'UNLOCKED ✓' : rewardStr, {
              fontFamily: FONT_MONO,
              fontSize: '8.5px',
              fontStyle: 'bold',
              color: done ? '#66f7be' : '#ffd27a',
            })
            .setOrigin(0, 0.5)
        );
      });
    } else {
      // Tab 3: RUNS & SKINS (Daily Challenge, Top 5 History, Chassis Themes, Tier Numbers Toggle)
      const today = getTodayDateKey();
      const dailyBest =
        this.saveData.dailyBest && this.saveData.dailyBest.date === today
          ? this.saveData.dailyBest.score
          : 0;

      const dg = this.add.graphics();
      dg.fillStyle(0x162430, 1);
      dg.fillRoundedRect(-216, -214, 432, 68, 12);
      dg.lineStyle(2, 0xe5a125, 0.9);
      dg.strokeRoundedRect(-216, -214, 432, 68, 12);
      card.add(dg);

      card.add(
        this.add
          .text(-198, -192, `DAILY CHALLENGE (${today})`, {
            fontFamily: FONT_BOLD,
            fontSize: '12px',
            color: '#ffe082',
          })
          .setOrigin(0, 0.5)
      );
      card.add(
        this.add
          .text(-198, -168, `Same drop seed for everyone · Best: ${dailyBest}`, {
            fontFamily: FONT_MONO,
            fontSize: '9px',
            color: '#a8cbe0',
          })
          .setOrigin(0, 0.5)
      );
      card.add(
        this.makeActionButton(
          140,
          -180,
          122,
          40,
          this.runMode === 'daily' ? 0x1687a3 : 0xc98824,
          this.runMode === 'daily' ? 'CAMPAIGN' : 'PLAY DAILY',
          () => {
            this.audio.playClick();
            const nextMode: RunMode = this.runMode === 'daily' ? 'campaign' : 'daily';
            this.closeAllModals();
            this.restartRun(nextMode);
          }
        )
      );

      // Top 5 Run History
      card.add(
        this.add
          .text(-212, -124, 'TOP 5 RUN HISTORY', {
            fontFamily: FONT_BOLD,
            fontSize: '11.5px',
            color: '#8ef5ff',
          })
          .setOrigin(0, 0.5)
      );
      const hg = this.add.graphics();
      hg.fillStyle(0x0d161e, 1);
      hg.fillRoundedRect(-216, -108, 432, 118, 10);
      hg.lineStyle(1.5, 0x2a3f4f, 1);
      hg.strokeRoundedRect(-216, -108, 432, 118, 10);
      card.add(hg);

      if (this.saveData.runHistory.length === 0) {
        card.add(
          this.add
            .text(0, -49, 'Complete or finish a run to log scores here!', {
              fontFamily: FONT_MONO,
              fontSize: '10px',
              color: '#7a95a8',
            })
            .setOrigin(0.5)
        );
      } else {
        this.saveData.runHistory.slice(0, 5).forEach((rec, i) => {
          const ry = -92 + i * 21;
          const tag = rec.mode === 'daily' ? 'D' : 'C';
          card.add(
            this.add
              .text(
                -200,
                ry,
                `#${i + 1} [${tag}]  ${String(rec.score).padStart(6, ' ')} pts  ·  ${rec.titans}T  ·  ${this.formatTimeMs(rec.timeMs)}  ·  ${rec.maxCombo}×`,
                {
                  fontFamily: FONT_MONO,
                  fontSize: '10px',
                  color: i === 0 ? '#ffe082' : '#c6dce8',
                }
              )
              .setOrigin(0, 0.5)
          );
        });
      }

      // Chassis Theme Selector
      card.add(
        this.add
          .text(-212, 32, 'CHASSIS THEMES', {
            fontFamily: FONT_BOLD,
            fontSize: '11.5px',
            color: '#8ef5ff',
          })
          .setOrigin(0, 0.5)
      );
      CHASSIS_THEMES.forEach((theme, idx) => {
        const tx = -162 + idx * 108;
        const ty = 86;
        const unlocked = this.saveData.unlockedThemes.includes(theme.id);
        const selected = this.saveData.selectedTheme === theme.id;

        const c = this.add.container(tx, ty);
        const tg = this.add.graphics();
        tg.fillStyle(theme.bgTop, 1);
        tg.fillRoundedRect(-47, -34, 94, 68, 9);
        tg.fillStyle(theme.hazardColor, 1);
        tg.fillRect(-43, -28, 86, 10);
        tg.lineStyle(selected ? 3 : 1.5, selected ? 0x2df5a8 : unlocked ? theme.wallEdge : 0x2c3640, 1);
        tg.strokeRoundedRect(-47, -34, 94, 68, 9);
        c.add(tg);
        c.add(
          this.add
            .text(0, 4, theme.name, {
              fontFamily: FONT_BOLD,
              fontSize: '10px',
              color: unlocked ? '#ffffff' : '#7b8a96',
            })
            .setOrigin(0.5)
        );
        c.add(
          this.add
            .text(0, 20, selected ? 'ACTIVE' : unlocked ? 'EQUIP' : 'LOCKED', {
              fontFamily: FONT_MONO,
              fontSize: '7.5px',
              fontStyle: 'bold',
              color: selected ? '#66f7be' : unlocked ? '#ffd27a' : '#707e8a',
            })
            .setOrigin(0.5)
        );
        if (unlocked) {
          c.setSize(94, 68)
            .setInteractive({ useHandCursor: true })
            .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
              pointer.event?.stopPropagation();
              this.audio.playClick();
              this.saveData.selectedTheme = theme.id;
              platform.save(this.saveData);
              this.applyTheme();
              this.openPartsGuideModal(this.guideReturnState, 'runs');
            });
        } else {
          c.setAlpha(0.62);
        }
        card.add(c);
      });

      // Accessibility toggle: Tier Numbers (1-8) for colorblind clarity
      const tnOn = this.saveData.showTierNumbers;
      card.add(
        this.makeActionButton(
          0,
          174,
          312,
          44,
          tnOn ? 0x16a374 : 0x2a3947,
          `TIER NUMBERS (1-8): ${tnOn ? 'ON' : 'OFF'}`,
          () => {
            this.audio.playClick();
            this.saveData.showTierNumbers = !this.saveData.showTierNumbers;
            platform.save(this.saveData);
            this.syncTierNumberLabels();
            this.openPartsGuideModal(this.guideReturnState, 'runs');
          }
        )
      );
    }

    card.add(
      this.makeActionButton(0, 256, 240, 48, 0x1687a3, 'CLOSE', () => {
        this.audio.playClick();
        this.closePartsGuideModal();
      })
    );

    modal.add([dim, card]);
    this.guideModal = modal;
  }

  private closePartsGuideModal(): void {
    if (!this.guideModal) return;
    this.guideModal.destroy();
    this.guideModal = null;
    if (this.guideReturnState === 'playing') {
      this.uiBlockTimerMs = 200;
      this.gameState = 'playing';
      if (this.hasStartedGameplay) platform.gameplayStart();
    }
  }

  private openPauseModal(): void {
    if (this.gameState !== 'playing') return;
    this.gameState = 'paused';
    this.cancelActivePointer();
    this.aimGuideGfx.clear();
    this.magnetFieldGfx.clear();
    this.drawDynamicFX();
    this.audio.setMagnetHum(false, 0, 1);
    platform.gameplayStop();
    platform.reportPlatformEvent('level_paused');

    const modal = this.add.container(0, 0).setDepth(60);
    const dim = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x05080b, 0.72)
      .setInteractive();

    const card = this.createModalCard(GAME_WIDTH / 2, GAME_HEIGHT / 2, 392, 412, 0x36c7e0);
    card.add(
      this.add
        .text(0, -152, 'PAUSED', { fontFamily: FONT_BOLD, fontSize: '30px', color: '#8ef5ff' })
        .setOrigin(0.5)
    );
    card.add(
      this.add
        .text(
          0,
          -98,
          'Drag/Release: Drop  •  Hold part: Magnet\nQ / Pill / Double-Click: Pull ↔ Push\nKeys: A/D + Space, S Shake, L Laser, M Sound',
          {
            fontFamily: FONT_MONO,
            fontSize: '10px',
            align: 'center',
            color: '#a3b8c9',
            lineSpacing: 5,
          }
        )
        .setOrigin(0.5)
    );

    card.add(
      this.makeActionButton(0, -24, 260, 50, 0x1687a3, 'RESUME', () => {
        this.audio.playClick();
        this.closePauseModal();
      })
    );
    card.add(
      this.makeActionButton(0, 38, 260, 46, 0x265c73, 'PARTS GUIDE', () => {
        this.audio.playClick();
        this.openPartsGuideModal('paused');
      })
    );
    card.add(
      this.makeActionButton(0, 96, 260, 46, 0xa86c1e, 'RESTART RUN', () => {
        this.audio.playClick();
        this.triggerMidgameAndRestart();
      })
    );
    card.add(
      this.makeActionButton(
        0,
        154,
        210,
        42,
        0x2d3845,
        this.audio.isMuted() ? 'SOUND: OFF' : 'SOUND: ON',
        () => {
          const muted = this.audio.toggleMute();
          this.saveData.muted = muted;
          platform.save(this.saveData);
          this.updateMuteLabel();
          this.closePauseModal();
          this.openPauseModal();
        }
      )
    );

    modal.add([dim, card]);
    this.pauseModal = modal;
  }

  private closePauseModal(): void {
    this.pausedByPlatform = false;
    if (this.pauseModal) {
      this.pauseModal.destroy();
      this.pauseModal = null;
    }
    this.isAimingClaw = false;
    this.activePointerId = null;
    this.uiBlockTimerMs = 200;
    this.gameState = 'playing';
    if (this.hasStartedGameplay) {
      platform.gameplayStart();
      platform.reportPlatformEvent('level_resumed');
    }
  }

  private openGameOverModal(): void {
    this.closeAllModals();
    const modal = this.add.container(0, 0).setDepth(60);
    const dim = this.add
      .rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x04070a, 0.82)
      .setInteractive();

    const showAdBonus = platform.adsEnabled;
    const cardH = showAdBonus ? 724 : 668;
    const card = this.createModalCard(GAME_WIDTH / 2, GAME_HEIGHT / 2, 472, cardH, 0xe54c4c);

    card.add(
      this.add
        .text(0, -cardH / 2 + 34, this.beatHighScoreThisRun ? 'YOU LOSE — NEW BEST!' : 'YOU LOSE', {
          fontFamily: FONT_BOLD,
          fontSize: this.beatHighScoreThisRun ? '25px' : '30px',
          color: this.beatHighScoreThisRun ? '#ffe082' : '#ff7a7a',
          stroke: '#290808',
          strokeThickness: 5,
        })
        .setOrigin(0.5)
    );
    const remSlots = this.titanGoalSlots.filter((s) => !s.collected).length;
    const nearMissTag =
      remSlots === 1
        ? `SO CLOSE! 1 PART FROM ${this.titanDef.code}!`
        : this.runStartHighScore > 0 &&
            !this.beatHighScoreThisRun &&
            this.score >= this.runStartHighScore * 0.8
          ? `${Math.round((this.score / this.runStartHighScore) * 100)}% TO BEST SCORE!`
          : this.lastLoseReason;
    card.add(
      this.add
        .text(
          0,
          -cardH / 2 + 62,
          `${nearMissTag}  •  ${this.runMaxCombo}× Combo  ·  ${this.runClutchSaves} Clutch`,
          {
            fontFamily: FONT_MONO,
            fontSize: '9.5px',
            fontStyle: 'bold',
            color: remSlots === 1 ? '#ffe082' : '#ffb8a3',
          }
        )
        .setOrigin(0.5)
    );

    const statsGfx = this.add.graphics();
    statsGfx.fillStyle(0x101820, 1);
    statsGfx.fillRoundedRect(-212, -cardH / 2 + 84, 424, 68, 12);
    statsGfx.lineStyle(2, 0x2c3c4c, 1);
    statsGfx.strokeRoundedRect(-212, -cardH / 2 + 84, 424, 68, 12);
    card.add(statsGfx);

    const titansStat = this.isEndlessMode
      ? `${this.runTitansWoken}`
      : `${this.runTitansWoken}/${WIN_CONFIG.titansToWinRun}`;
    const stats: readonly [string, string, string, number][] = [
      ['SCORE', `${this.score}`, '#f2f7fa', -156],
      ['BEST', `${this.saveData.highScore}`, '#ffe082', -52],
      ['TITANS', titansStat, '#7ef3ff', 52],
      ['+SCRAP', `+${this.runScrapEarned}`, '#ffc766', 156],
    ];
    for (const [label, val, col, sx] of stats) {
      card.add(
        this.add
          .text(sx, -cardH / 2 + 104, label, {
            fontFamily: FONT_MONO,
            fontSize: '9.5px',
            fontStyle: 'bold',
            color: '#889db0',
          })
          .setOrigin(0.5)
      );
      card.add(
        this.add
          .text(sx, -cardH / 2 + 129, val, {
            fontFamily: FONT_MONO,
            fontSize: '19px',
            fontStyle: 'bold',
            color: col,
          })
          .setOrigin(0.5)
      );
    }

    const walletY = -cardH / 2 + 178;
    card.add(
      this.add
        .text(-208, walletY, 'UPGRADES', {
          fontFamily: FONT_BOLD,
          fontSize: '16px',
          color: '#dce8f0',
        })
        .setOrigin(0, 0.5)
    );
    card.add(
      this.add
        .text(
          -8,
          walletY,
          `DAY ${Math.max(1, this.saveData.dailyStreak)} • +50 TOMORROW`,
          {
            fontFamily: FONT_MONO,
            fontSize: '8.5px',
            fontStyle: 'bold',
            color: '#7ef3ff',
          }
        )
        .setOrigin(0.5)
    );
    card.add(
      this.add
        .text(208, walletY, `SCRAP: ${this.saveData.scrap}`, {
          fontFamily: FONT_MONO,
          fontSize: '14.5px',
          fontStyle: 'bold',
          color: '#ffe082',
        })
        .setOrigin(1, 0.5)
    );

    // 4 upgrade rows (MAG BATTERY, OPTIC PREVIEW, TOOL KIT, CRUSHER DAMPENER)
    UPGRADE_DEFS.forEach((def, idx) => {
      const rowY = -cardH / 2 + 232 + idx * 72;
      const lv = this.saveData.upgrades[def.id];
      const isMax = lv >= def.maxLevel;
      const cost = isMax ? 0 : def.costs[lv];
      const canAfford = !isMax && this.saveData.scrap >= cost;

      const rg = this.add.graphics();
      rg.fillStyle(0x16212c, 1);
      rg.fillRoundedRect(-212, rowY - 30, 424, 60, 10);
      rg.lineStyle(2, canAfford ? 0x36c7e0 : 0x2c3c4c, 1);
      rg.strokeRoundedRect(-212, rowY - 30, 424, 60, 10);
      card.add(rg);

      card.add(
        this.add
          .text(-196, rowY - 11, def.name, {
            fontFamily: FONT_BOLD,
            fontSize: '12.5px',
            color: '#f0f7fa',
          })
          .setOrigin(0, 0.5)
      );
      card.add(
        this.add
          .text(-196, rowY + 11, `${def.formatValue(lv)}  •  ${def.description}`, {
            fontFamily: FONT_MONO,
            fontSize: '10px',
            color: '#88a8bc',
          })
          .setOrigin(0, 0.5)
      );

      for (let p = 0; p < def.maxLevel; p++) {
        rg.fillStyle(p < lv ? 0x33f2ff : 0x283644, 1);
        rg.fillRoundedRect(-2 + p * 12, rowY - 15, 8.5, 7, 2);
      }

      const buyBtn = this.makeActionButton(
        140,
        rowY,
        118,
        40,
        isMax ? 0x253833 : canAfford ? 0xc98824 : 0x2a313a,
        isMax ? 'MAXED' : `${cost} SCRAP`,
        () => {
          if (!canAfford) return;
          this.buyUpgrade(def.id, cost);
        }
      );
      if (!canAfford) buyBtn.setAlpha(0.72);
      card.add(buyBtn);
    });

    let retryBtnY = cardH / 2 - 54;
    if (showAdBonus) {
      retryBtnY = cardH / 2 - 110;
      card.add(
        this.makeActionButton(0, cardH / 2 - 50, 300, 42, 0x16875f, '+50 SCRAP (AD)', () => {
          void (async () => {
            const ok = await platform.rewarded('bonus_scrap');
            if (ok) {
              this.saveData.scrap += 50;
              platform.save(this.saveData);
              this.audio.playUpgrade();
              this.updateHUD();
              this.openGameOverModal();
            }
          })();
        })
      );
    }

    card.add(
      this.makeActionButton(0, retryBtnY, 316, 56, 0xd94848, 'RETRY  [R / SPACE]', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.triggerMidgameAndRestart();
      })
    );

    modal.add([dim, card]);
    this.gameOverModal = modal;
  }

  private triggerMidgameAndRestart(): void {
    this.closeAllModals();
    void platform.midgame().finally(() => {
      if (this.scene.isActive()) this.restartRun();
    });
  }

  private buyUpgrade(id: UpgradeId, cost: number): void {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return;
    const lv = this.saveData.upgrades[id];
    if (lv >= def.maxLevel || this.saveData.scrap < cost) return;

    this.saveData.scrap -= cost;
    this.saveData.upgrades[id] = lv + 1;

    if (id === 'battery') {
      this.magnetMaxBattery = getBatteryCapacity(this.saveData.upgrades.battery);
      this.magnetBattery = this.magnetMaxBattery;
      this.drawMagnetGauge();
    } else if (id === 'startTools') {
      this.saveData.tools.shake += 1;
      this.saveData.tools.laser += 1;
    }

    platform.save(this.saveData);
    this.audio.playUpgrade();
    this.updateHUD();
    this.updateToolButtons();
    this.openGameOverModal();
  }

  private restartRun(mode: RunMode = this.runMode): void {
    this.pausedByPlatform = false;
    this.runGeneration += 1;
    this.clearScheduledFX();
    this.cancelActivePointer();
    this.runMode = mode;
    this.dailyDateKey = getTodayDateKey();
    this.rng =
      mode === 'daily'
        ? createSeededRng(`scrap_titan_${this.dailyDateKey}`)
        : Math.random;
    this.holdSlot = null;
    this.holdUsedThisDrop = false;
    this.overdriveCharge = 0;
    this.overdriveTimerMs = 0;
    this.hasStartedGameplay = true;
    this.pendingMerges = [];
    for (const part of Array.from(this.partsByBodyId.values())) {
      this.destroyPart(part);
    }
    this.partsByBodyId.clear();
    this.cryoPlates = [];
    this.drawCryoPlates();

    this.score = 0;
    this.runScrapEarned = 0;
    this.runTitansWoken = 0;
    this.runDropsUsed = 0;
    this.dropsSinceCrusherStep = 0;
    this.lastDropX = null;
    this.sameSpotStreak = 0;
    this.runElapsedMs = 0;
    this.runMaxCombo = 1;
    this.runMagnetMerges = 0;
    this.runClutchSaves = 0;
    this.runStartHighScore = this.saveData.highScore;
    this.beatHighScoreThisRun = false;
    this.currentDangerEyeX = null;
    this.currentMaxDangerRatio = 0;
    this.hitstopTimerMs = 0;
    this.shockwaveRings = [];
    this.lastMagnetReleaseMs = -99999;
    this.shownRustBlockTip = false;
    this.activeTipLanes = [];
    this.outOfDropsWaitMs = 0;
    this.physicsAccumulatorMs = 0;
    this.binVisualShake = 0;
    this.binContainer.setPosition(0, 0);
    this.isEndlessMode = false;
    this.lastLoseReason = 'CRUSHER OVERFLOW';
    this.combo = 0;
    this.lastMergeTimeMs = -99999;
    this.usedRescueThisRun = false;
    this.sentFirstDropEvent = false;
    this.sentFirstMergeEvent = false;
    this.sentFirstMagnetEvent = false;
    this.laserMode = false;
    this.uiBlockTimerMs = 240;
    this.wakePendingTimerMs = 0;
    this.magnetPolarity = 'attract';
    this.magnetIdleMs = 0;
    this.magnetHoldElapsedSec = 0;
    this.wasOverchargedLastStep = false;
    this.magnetLowBeeped = false;
    this.magnetMaxBattery = getBatteryCapacity(this.saveData.upgrades.battery);
    this.magnetBattery = this.magnetMaxBattery;

    const grant = getStartingToolGrant(this.saveData.upgrades.startTools);
    this.saveData.tools.shake = Math.max(this.saveData.tools.shake, grant.shake);
    this.saveData.tools.laser = Math.max(this.saveData.tools.laser, grant.laser);

    this.laserGfx.clear();
    this.magnetFieldGfx.clear();
    this.fxGfx.clear();
    this.aimGuideGfx.clear();
    this.wakeOverlayGfx.clear();
    this.wakeBanner.setVisible(false);

    // Switch gameState to 'playing' BEFORE resetDropQueue() so the claw part renders immediately!
    this.gameState = 'playing';
    this.loadTitan(0, false);
    this.seedOpeningParts();
    this.resetDropQueue();
    this.drawHoldPod();
    this.drawOverdriveBar();
    this.drawComboHud();
    this.drawDangerLine(0);
    this.drawMagnetGauge();
    this.updateHintState();
    this.updateHUD();
    this.updateToolButtons();

    platform.save(this.saveData);
    platform.gameplayStart();
  }

  private closeAllModals(): void {
    if (this.pauseModal) {
      this.pauseModal.destroy();
      this.pauseModal = null;
    }
    if (this.guideModal) {
      this.guideModal.destroy();
      this.guideModal = null;
    }
    if (this.rescueModal) {
      this.rescueModal.destroy();
      this.rescueModal = null;
    }
    if (this.winModal) {
      this.winModal.destroy();
      this.winModal = null;
    }
    if (this.gameOverModal) {
      this.gameOverModal.destroy();
      this.gameOverModal = null;
    }
  }

  private createModalCard(
    x: number,
    y: number,
    w: number,
    h: number,
    accentColor: number
  ): Phaser.GameObjects.Container {
    const c = this.add.container(x, y);
    const g = this.add.graphics();
    g.fillStyle(0x030508, 0.72);
    g.fillRoundedRect(-w / 2 + 4, -h / 2 + 8, w, h, 20);
    g.fillStyle(0x131b24, 0.98);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 18);
    g.lineStyle(4, accentColor, 0.95);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 18);
    const rx = w / 2 - 14;
    const ry = h / 2 - 14;
    g.fillStyle(0x3a4a5a, 1);
    [
      [-rx, -ry],
      [rx, -ry],
      [-rx, ry],
      [rx, ry],
    ].forEach(([px, py]) => g.fillCircle(px, py, 3.5));
    c.add(g);
    return c;
  }

  private makeActionButton(
    x: number,
    y: number,
    w: number,
    h: number,
    fillColor: number,
    label: string,
    onClick: () => void
  ): Phaser.GameObjects.Container {
    const btn = this.add.container(x, y);
    const g = this.add.graphics();
    g.fillStyle(fillColor, 1);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 10);
    g.fillStyle(0xffffff, 0.14);
    g.fillRoundedRect(-w / 2 + 4, -h / 2 + 3, w - 8, h * 0.38, 7);
    g.lineStyle(2.5, 0x0c1117, 0.9);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 10);

    const text = this.add
      .text(0, 0, label, {
        fontFamily: FONT_BOLD,
        fontSize: h >= 50 ? '15.5px' : '12px',
        color: '#ffffff',
        stroke: '#0a0f14',
        strokeThickness: 3,
      })
      .setOrigin(0.5);

    btn.add([g, text]);
    btn
      .setSize(w, h)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        pointer.event?.stopPropagation();
        if (platform.isAdPlaying) return;
        onClick();
      });
    return btn;
  }
}
