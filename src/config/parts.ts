/**
 * Single tuning source for Scrap Titan:
 * - Expanded 9:16 playfield & higher-capacity crusher bin geometry
 * - Heavy vs. light scrap mass physics, dynamic crusher pressure & magnet polarity/overcharge
 * - 8 industrial robot part tiers (circle-only colliders)
 * - Staged multi-part Titan blueprints (4–6 slots, tier/combo thresholds, locked slots)
 * - Per-Titan mutators (Rusty Parts, Volatile Cells, Cryo/Jam Plates)
 * - Rebalanced multi-run Scrap economy & 4 upgrades (including Crusher Dampener)
 */

export const GAME_WIDTH = 540;
export const GAME_HEIGHT = 960;

/**
 * Expanded bin interior geometry in logical world coordinates.
 * Increased width (+24px) & height (+36px) paired with tuned part radii
 * unlocks ~30% greater effective stacking capacity for 4–7 min Titan runs.
 */
export const BIN_GEOMETRY = {
  left: 30,
  right: 510,
  top: 354,
  bottom: 842,
  /** Starting safe Crusher Limit Y (before dynamic pressure descends it). */
  baseCrusherLineY: 428,
  /** Maximum downward travel (px) of the dynamic Crusher Limit ceiling (reaches y=678, forcing real spreading). */
  maxCrusherDropPx: 250,
  drawnWallThickness: 18,
  physicsWallThickness: 150,
  clawRailY: 274,
  clawDropY: 320,
} as const;

export const WIN_CONFIG = {
  /** Number of Titans woken in a single run to trigger the "YOU WIN" victory screen. */
  titansToWinRun: 3,
  /** Blueprint target slot counts for each campaign Titan wave (MK-I, MK-II, MK-III). */
  targetPartsPerTitan: [4, 5, 6] as readonly number[],
  /** Bonus Scrap awarded when completing the campaign run (reaching `titansToWinRun`). */
  winBonusScrap: 500,
  /** Duration of the Titan wake-up slam sequence (ms). */
  wakeUpSlamDurationMs: 2000,
} as const;

export const LOSE_CONFIG = {
  /** Duration (ms) a settled part may stay above the Crusher Limit before triggering YOU LOSE. */
  overflowGraceMs: 1850,
  /** Elapsed overflow duration (ms) when the pulsing red warning ring & ticks begin. */
  overflowWarningMs: 550,
  /** Optional drop move cap per run (`null` for endless drops). */
  maxDropsAllowed: null as number | null,
  /** If true, a detonated Volatile Cell immediately ends the run. */
  volatileExplosionEndsRun: false,
  /** Fraction of bin height from the top cleared by a once-per-run ad rescue (when ADS_ENABLED). */
  rescueClearTopFraction: 0.33,
} as const;

/**
 * Tunable physics, crusher pressure, magnet polarity, mutators & pacing constants.
 */
export const PHYSICS_CONFIG = {
  /** Gravity acceleration along +Y in Matter.js units. */
  gravityY: 1.55,
  /** Fixed physics timestep (ms) at 60 Hz for deterministic, tunnel-proof stepping. */
  fixedStepMs: 1000 / 60,
  /** Max clamped delta per animation frame (ms). */
  maxFrameDeltaMs: 50,
  /** Max physics substeps executed per frame. */
  maxSubsteps: 4,
  /** Hard velocity cap (px per physics step) to prevent tunneling. */
  maxBodyVelocity: 16,
  /** Position/velocity solver iterations inside Matter.js. */
  positionIterations: 8,
  velocityIterations: 6,
  /** Delay between releasing a part and reloading the claw. */
  dropCooldownMs: 440,
  /** Grace duration a settled part may stay above the dynamic Crusher Limit before Game Over. */
  overflowGraceMs: LOSE_CONFIG.overflowGraceMs,
  /** Fraction of radius above center checked against the Crusher Limit (near top edge). */
  overflowBodyTopFactor: 0.78,
  /** Overflow timer decay multiplier when a part dips back below the line (prevents bounce-cheating). */
  overflowDecayRate: 0.65,
  /** Dynamic crusher descent: every N drops lowers the ceiling meaningfully. */
  crusherDropsPerStep: 3,
  /** Base downward shift (px) every `crusherDropsPerStep` drops (gentle for players who spread drops). */
  crusherStepPxPerCycle: 7.0,
  /** Downward surge (px) whenever a Titan blueprint slot is completed. */
  crusherStepPxOnGoal: 14,
  /** Upward relief (px) earned when hitting a 3x+ combo chain merge. */
  crusherReliefOnBigComboPx: 8,
  /** Cap total combo pressure relief (px) per Titan so cascades help without stalling tension. */
  crusherMaxReliefPerTitanPx: 20,
  /** Minimum multiplier applied to crusher descent at max Dampener upgrade. */
  crusherMinMultiplier: 0.62,
  /** Anti-spam: consecutive drops within ±X px punish stationary column-stacking with a crusher surge (bypasses Dampener). */
  sameSpotTolerancePx: 22,
  sameSpotStreakLimit: 3,
  sameSpotCrusherSurgePx: 22,
  /** Extra crusher floor carried into each new Titan wave (px per wave, capped). */
  crusherCarryOverPerWavePx: 14,
  crusherCarryOverMaxPx: 36,
  /** Hit-test slop (px) when grabbing a settled part inside the bin. */
  magnetTouchSlopPx: 14,
  /** Double-tap window (ms) inside the bin to toggle Pull/Push polarity. */
  magnetDoubleTapMs: 280,
  /** Pull/push radius (px) around the held anchor part. */
  magnetRadius: 245,
  /** Base force multiplier pulling matching-tier parts in Pull mode. */
  magnetPullStrength: 0.0026,
  /** Extra close-range snap force multiplier in Pull mode. */
  magnetCloseBoost: 0.0038,
  /** Outward push strength multiplier applied to ALL nearby parts in Push mode. */
  magnetRepelStrength: 0.0049,
  /** Brief grace period (sec) at the start of a magnet hold before battery starts draining. */
  magnetGraceSec: 0.12,
  /** Battery threshold ratio (>=) that activates Overcharge surge (+35% power). */
  magnetOverchargeRatio: 0.65,
  /** Force multiplier while Overcharged. */
  magnetOverchargeMult: 1.35,
  /** Damping applied to held part velocity each fixed step while magnetized. */
  magnetHoldDamping: 0.52,
  /** Critically damped spring stiffness holding the magnetized part near its anchor point. */
  magnetHoldSpringK: 0.00072,
  /** Base battery drain rate per second while actively holding Attract. */
  magnetDrainPerSec: 26,
  /** Extra battery drain rate multiplier while Repelling. */
  magnetRepelDrainMult: 1.28,
  /** Extra battery drain rate multiplier while Overcharged. */
  magnetOverchargeDrainMult: 1.15,
  /** Battery recharge rate per second while idle. */
  magnetRechargePerSec: 10.5,
  /** Delay (ms) after releasing magnet before idle recharge begins. */
  magnetRechargeDelayMs: 450,
  /** Minimum battery percentage required to initiate a fresh magnet hold. */
  magnetMinStartBattery: 4,
  /** Combo chain window (ms) between consecutive merges. */
  comboWindowMs: 1850,
  /** Shake tool upward impulse range. */
  shakeImpulseYMin: -10.8,
  shakeImpulseYMax: -6.4,
  /** Shake tool lateral impulse magnitude. */
  shakeImpulseX: 5.8,
  /** Laser tool beam flash duration (ms). */
  laserFlashMs: 220,
  /** Duration of the full Titan wake-up payoff sequence (ms). */
  titanWakeDurationMs: WIN_CONFIG.wakeUpSlamDurationMs,
  /** Max part tier index allowed from the overhead claw (0..2 = Bolt, Nut, Gear). */
  maxDropTier: 2,
  /** Minimum age (ms) or collision before a dropped part counts as settled/magnetizable. */
  settleMinAgeMs: 280,
  /** Mutator tuning constants. */
  rustyAdjacentCleanRadiusPx: 64,
  rustyDropChance: 0.3,
  volatileFuseMs: 5500,
  volatileLandGraceMs: 1200,
  volatileMaxActive: 2,
  volatileDropChance: 0.28,
  volatileBlastRadiusPx: 185,
  volatileBlastStrength: 10.5,
  volatileDetonatePressurePx: 12,
  cryoSpawnIntervalMs: 17500,
  cryoMaxPlates: 2,
  cryoDurationMs: 26000,
  cryoDragFactor: 0.87,
  cryoShockwaveRadiusPx: 235,
  /** Guaranteed minimum Scrap awarded when ending a run early so progression always moves. */
  minRunScrapOnLoss: 18,
  /** Game juice: hit-stop freeze duration (ms) on big merges (T4+ or 3×+ combos). */
  hitstopBigMergeMs: 38,
  /** Minimum impact speed required to trigger landing squash-and-stretch. */
  squashMinImpactSpeed: 3.1,
  /** Overdrive (Fever) furnace meter tuning: merges fill it; full triggers 2× surge. */
  overdriveFillPerMerge: 16,
  overdriveComboBonus: 8,
  overdriveDurationMs: 7000,
  overdriveScoreMult: 2,
  overdriveScrapMult: 2,
  overdriveMagnetDrainMult: 0.5,
  /** Magnetic snap assist when Pull brings a match almost touching (< edge px). */
  magnetSnapEdgePx: 10,
  magnetSnapForce: 0.0052,
  /** Reward when pulling a critically overflowing part back to safety. */
  clutchSaveScoreBonus: 150,
  clutchSaveScrapBonus: 12,
} as const;

export const TOOL_COSTS = {
  shakeScrap: 40,
  laserScrap: 65,
} as const;

export type MagnetPolarity = 'attract' | 'repel';
export type MutatorId = 'none' | 'rusty' | 'volatile' | 'cryo';

export type PartShape =
  | 'bolt'
  | 'nut'
  | 'gear'
  | 'spring'
  | 'battery'
  | 'piston'
  | 'core'
  | 'titan_head';

export interface PartTierDef {
  readonly tier: number;
  readonly id: PartShape;
  readonly name: string;
  readonly shortName: string;
  readonly radius: number;
  readonly color: string;
  readonly secondaryColor: string;
  readonly outline: string;
  readonly accent: string;
  readonly scoreValue: number;
  readonly scrapValue: number;
  /** Steep heavy-vs-light mass scaling: high tiers sink and wedge light scrap pockets. */
  readonly density: number;
  readonly restitution: number;
  readonly friction: number;
  readonly shape: PartShape;
}

/**
 * 8 chunky industrial robot part tiers.
 * Compact radii (~12% tighter than initial MVP) increase bin capacity by ~30%
 * while dramatic density scaling creates genuine heavy-vs-light stacking strategy.
 */
export const PART_TIERS: readonly PartTierDef[] = [
  {
    tier: 0,
    id: 'bolt',
    name: 'Hex Bolt',
    shortName: 'BOLT',
    radius: 17,
    color: '#6f8799',
    secondaryColor: '#3f5260',
    outline: '#161f26',
    accent: '#c2d8e8',
    scoreValue: 10,
    scrapValue: 1,
    density: 0.0014,
    restitution: 0.24,
    friction: 0.42,
    shape: 'bolt',
  },
  {
    tier: 1,
    id: 'nut',
    name: 'Flange Nut',
    shortName: 'NUT',
    radius: 22,
    color: '#d49a3a',
    secondaryColor: '#875b16',
    outline: '#241808',
    accent: '#ffe099',
    scoreValue: 25,
    scrapValue: 1,
    density: 0.0018,
    restitution: 0.21,
    friction: 0.47,
    shape: 'nut',
  },
  {
    tier: 2,
    id: 'gear',
    name: 'Spur Gear',
    shortName: 'GEAR',
    radius: 28,
    color: '#e56f2e',
    secondaryColor: '#913811',
    outline: '#260e05',
    accent: '#ffc491',
    scoreValue: 60,
    scrapValue: 2,
    density: 0.0024,
    restitution: 0.18,
    friction: 0.52,
    shape: 'gear',
  },
  {
    tier: 3,
    id: 'spring',
    name: 'Coil Spring',
    shortName: 'SPRING',
    radius: 35,
    color: '#3eb489',
    secondaryColor: '#1d694f',
    outline: '#09241b',
    accent: '#a8ffdf',
    scoreValue: 120,
    scrapValue: 4,
    density: 0.0019,
    restitution: 0.38,
    friction: 0.46,
    shape: 'spring',
  },
  {
    tier: 4,
    id: 'battery',
    name: 'Power Cell',
    shortName: 'CELL',
    radius: 42,
    color: '#c8d62f',
    secondaryColor: '#757f10',
    outline: '#1e2103',
    accent: '#f7ff9c',
    scoreValue: 240,
    scrapValue: 8,
    density: 0.0038,
    restitution: 0.14,
    friction: 0.58,
    shape: 'battery',
  },
  {
    tier: 5,
    id: 'piston',
    name: 'Hydro Piston',
    shortName: 'PISTON',
    radius: 50,
    color: '#d94545',
    secondaryColor: '#7a1f1f',
    outline: '#260808',
    accent: '#ffb3b3',
    scoreValue: 480,
    scrapValue: 14,
    density: 0.0056,
    restitution: 0.12,
    friction: 0.63,
    shape: 'piston',
  },
  {
    tier: 6,
    id: 'core',
    name: 'Arc Core',
    shortName: 'CORE',
    radius: 58,
    color: '#2ad6f0',
    secondaryColor: '#0e6982',
    outline: '#04222c',
    accent: '#c4faff',
    scoreValue: 960,
    scrapValue: 24,
    density: 0.0074,
    restitution: 0.14,
    friction: 0.56,
    shape: 'core',
  },
  {
    tier: 7,
    id: 'titan_head',
    name: 'Titan Head',
    shortName: 'TITAN',
    radius: 67,
    color: '#e5b84b',
    secondaryColor: '#7d5714',
    outline: '#211503',
    accent: '#42f2ff',
    scoreValue: 2000,
    scrapValue: 50,
    density: 0.0095,
    restitution: 0.1,
    friction: 0.66,
    shape: 'titan_head',
  },
] as const;

export const MAX_TIER = PART_TIERS.length - 1;

export function getPartDef(tier: number): PartTierDef {
  const clamped = Math.max(0, Math.min(MAX_TIER, Math.floor(tier)));
  return PART_TIERS[clamped];
}

export const MUTATOR_INFO: Record<
  MutatorId,
  {
    readonly label: string;
    readonly color: string;
    readonly bgHex: number;
    readonly borderHex: number;
    readonly hint: string;
  }
> = {
  none: {
    label: 'NORMAL',
    color: '#8cf4ff',
    bgHex: 0x102833,
    borderHex: 0x2a889e,
    hint: '',
  },
  rusty: {
    label: 'RUSTY',
    color: '#ffb074',
    bgHex: 0x382012,
    borderHex: 0xd96b27,
    hint: 'Rust blocks merge — Magnet scrubs it off!',
  },
  volatile: {
    label: 'VOLATILE',
    color: '#ffdf6b',
    bgHex: 0x38270d,
    borderHex: 0xe6a119,
    hint: 'Timed cells! Merge or push apart before pop.',
  },
  cryo: {
    label: 'CRYO JAM',
    color: '#9eeeff',
    bgHex: 0x102e3d,
    borderHex: 0x3ad1f5,
    hint: '2× Combo shockwave shatters frost plates!',
  },
};

export type SlotLock =
  | { readonly kind: 'combo'; readonly minCombo: number; readonly badge: string }
  | { readonly kind: 'feed_tier'; readonly tier: number; readonly badge: string };

export interface BlueprintSlotDef {
  readonly tier: number;
  /** Optional minimum combo required when forging this target part. */
  readonly minComboForge?: number;
  /** Optional lock condition preventing collection until player proves mastery. */
  readonly lock?: SlotLock;
}

export interface TitanDef {
  readonly code: string;
  readonly name: string;
  readonly armorColor: number;
  readonly armorDark: number;
  readonly trimColor: number;
  readonly rustColor: number;
  readonly eyeColor: number;
  readonly bonusScrap: number;
  readonly bonusScore: number;
  readonly mutator: MutatorId;
  readonly blueprint: readonly BlueprintSlotDef[];
}

const TITAN_PRESETS: readonly TitanDef[] = [
  {
    code: 'MK-I',
    name: 'RUSTHOUND',
    armorColor: 0x5c463b,
    armorDark: 0x382820,
    trimColor: 0x8f6b47,
    rustColor: 0x9c4623,
    eyeColor: 0x33e6ff,
    bonusScrap: 60,
    bonusScore: 900,
    mutator: 'none',
    blueprint: [
      { tier: 2 }, // Spur Gear (instant 2-merge payoff teaches blueprint collection fast)
      { tier: 3 }, // Coil Spring
      { tier: 4 }, // Power Cell
      { tier: 5, lock: { kind: 'combo', minCombo: 2, badge: '2× COMBO' } }, // Piston unlocked by 2x combo!
    ],
  },
  {
    code: 'MK-II',
    name: 'FOUNDRY',
    armorColor: 0x4b5563,
    armorDark: 0x2b323b,
    trimColor: 0xb87333,
    rustColor: 0x9e421c,
    eyeColor: 0x33ffd4,
    bonusScrap: 90,
    bonusScore: 1450,
    mutator: 'rusty',
    blueprint: [
      { tier: 3 },
      { tier: 4 },
      { tier: 5 },
      { tier: 5 },
      { tier: 6, lock: { kind: 'combo', minCombo: 3, badge: '3× COMBO' } },
    ],
  },
  {
    code: 'MK-III',
    name: 'VOLTBRIG',
    armorColor: 0x3e5259,
    armorDark: 0x213036,
    trimColor: 0xd9a13b,
    rustColor: 0x7d4628,
    eyeColor: 0x70f8ff,
    bonusScrap: 125,
    bonusScore: 2000,
    mutator: 'volatile',
    blueprint: [
      { tier: 3 },
      { tier: 4 },
      { tier: 5 },
      { tier: 5 },
      { tier: 6, lock: { kind: 'feed_tier', tier: 5, badge: 'FORGE PISTON' } },
      { tier: 6, minComboForge: 2 },
    ],
  },
  {
    code: 'MK-IV',
    name: 'SLAGCORE',
    armorColor: 0x523e4a,
    armorDark: 0x2c1f27,
    trimColor: 0x7ad6f0,
    rustColor: 0x6b455e,
    eyeColor: 0x8ef2ff,
    bonusScrap: 155,
    bonusScore: 2600,
    mutator: 'cryo',
    blueprint: [
      { tier: 4 },
      { tier: 4 },
      { tier: 5 },
      { tier: 5 },
      { tier: 6, lock: { kind: 'combo', minCombo: 3, badge: '3× COMBO' } },
      { tier: 7 },
    ],
  },
  {
    code: 'MK-V',
    name: 'AEGIS-09',
    armorColor: 0x4f4e3c,
    armorDark: 0x2c2b20,
    trimColor: 0xd4b255,
    rustColor: 0x875126,
    eyeColor: 0x42e8ff,
    bonusScrap: 205,
    bonusScore: 3400,
    mutator: 'rusty',
    blueprint: [
      { tier: 5 },
      { tier: 5 },
      { tier: 6 },
      { tier: 6, minComboForge: 2 },
      { tier: 6, lock: { kind: 'combo', minCombo: 3, badge: '3× COMBO' } },
      { tier: 7 },
    ],
  },
];

function toRoman(num: number): string {
  const pairs: readonly [number, string][] = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = num;
  let out = '';
  for (const [val, sym] of pairs) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out || `${num}`;
}

function resolveTargetCount(titanIndex: number): number {
  const counts = WIN_CONFIG.targetPartsPerTitan;
  if (counts.length === 0) return 4;
  return Math.max(
    1,
    Math.min(6, counts[Math.min(titanIndex, counts.length - 1)])
  );
}

export function getTitanDef(titanIndex: number): TitanDef {
  if (titanIndex < TITAN_PRESETS.length) {
    const preset = TITAN_PRESETS[titanIndex];
    const desiredCount = resolveTargetCount(titanIndex);
    if (desiredCount === preset.blueprint.length) {
      return preset;
    }
    const blueprint =
      desiredCount < preset.blueprint.length
        ? preset.blueprint.slice(0, desiredCount)
        : [
            ...preset.blueprint,
            ...Array.from({ length: desiredCount - preset.blueprint.length }, () => ({
              tier: 5,
            })),
          ];
    return {
      ...preset,
      blueprint,
    };
  }
  const preset = TITAN_PRESETS[titanIndex % TITAN_PRESETS.length];
  const wave = titanIndex + 1;
  const mutators: readonly MutatorId[] = ['rusty', 'volatile', 'cryo'];
  const mutator = mutators[(titanIndex - TITAN_PRESETS.length) % mutators.length];

  const baseBlueprint: readonly BlueprintSlotDef[] = [
    { tier: 5 },
    { tier: 5 },
    { tier: 6 },
    { tier: 6, minComboForge: 2 },
    {
      tier: 6,
      lock:
        titanIndex % 2 === 0
          ? { kind: 'combo', minCombo: 3, badge: '3× COMBO' }
          : { kind: 'feed_tier', tier: 5, badge: 'FORGE PISTON' },
    },
    { tier: 7 },
  ];
  const desiredCount = resolveTargetCount(titanIndex);
  const blueprint = baseBlueprint.slice(0, desiredCount);

  return {
    ...preset,
    code: `MK-${toRoman(wave)}`,
    name: `${preset.name}+`,
    bonusScrap: Math.round(preset.bonusScrap + (wave - TITAN_PRESETS.length) * 40),
    bonusScore: Math.round(preset.bonusScore + (wave - TITAN_PRESETS.length) * 650),
    mutator,
    blueprint,
  };
}

/**
 * Rebalanced multi-run upgrades purchasable with Scrap in the Game Over modal.
 */
export type UpgradeId = 'battery' | 'preview' | 'startTools' | 'dampener';

export interface UpgradeDef {
  readonly id: UpgradeId;
  readonly name: string;
  readonly description: string;
  readonly maxLevel: number;
  readonly costs: readonly number[];
  readonly formatValue: (level: number) => string;
}

export const UPGRADE_DEFS: readonly UpgradeDef[] = [
  {
    id: 'battery',
    name: 'MAG BATTERY',
    description: 'Longer Magnet hold',
    maxLevel: 5,
    costs: [45, 115, 220, 380, 580],
    formatValue: (lv) => `${100 + lv * 25} / ${100 + lv * 25}`,
  },
  {
    id: 'preview',
    name: 'OPTIC PREVIEW',
    description: 'See upcoming drops',
    maxLevel: 3,
    costs: [65, 165, 340],
    formatValue: (lv) =>
      lv === 0 ? 'Next 1' : lv === 1 ? 'Next 1 + Peek' : lv === 2 ? 'Next 2' : 'Next 3',
  },
  {
    id: 'startTools',
    name: 'TOOL KIT',
    description: 'Starting free tools',
    maxLevel: 4,
    costs: [80, 190, 360, 580],
    formatValue: (lv) => `Shake ${1 + lv} · Laser ${lv}`,
  },
  {
    id: 'dampener',
    name: 'CRUSHER DAMPENER',
    description: 'Slows ceiling drop',
    maxLevel: 5,
    costs: [70, 165, 300, 490, 740],
    formatValue: (lv) => `-${Math.round((1 - getCrusherPressureMultiplier(lv)) * 100)}% Drop speed`,
  },
];

export function getBatteryCapacity(level: number): number {
  return 100 + Math.max(0, Math.min(5, level)) * 25;
}

export function getStartingToolGrant(level: number): { shake: number; laser: number } {
  const clamped = Math.max(0, Math.min(4, level));
  return {
    shake: 1 + clamped,
    laser: clamped,
  };
}

export function getCrusherPressureMultiplier(dampenerLevel: number): number {
  const clamped = Math.max(0, Math.min(5, dampenerLevel));
  return Math.max(PHYSICS_CONFIG.crusherMinMultiplier, 1 - clamped * 0.076);
}

/**
 * Weighted spawn generator for the overhead claw.
 * Opens with Bolt -> Nut -> Gear alongside starter bin pieces so players trigger instant
 * early merges and discover Blueprint targets + Active Magnet within seconds.
 */
export function rollDropTier(dropCount: number, rand: number = Math.random()): number {
  if (dropCount === 0) return 0;
  if (dropCount === 1) return 1;
  if (dropCount === 2) return 2;
  if (dropCount < 8) {
    return rand < 0.42 ? 0 : rand < 0.76 ? 1 : 2;
  }
  return rand < 0.38 ? 0 : rand < 0.74 ? 1 : 2;
}

/** Local calendar date key (`YYYYMMDD`) for Daily Seeded Challenges. */
export function getTodayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/**
 * Deterministic Mulberry32 PRNG seeded from any string (FNV-1a hash).
 * Used so every player gets the exact same drop sequence in Daily Run mode.
 */
export function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
