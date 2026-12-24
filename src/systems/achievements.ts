/**
 * Achievements, milestones, and unlockable industrial chassis themes.
 * Persisted cleanly via `platform.ts` without introducing extra currencies.
 */

export interface AchievementDef {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly scrapReward: number;
  readonly unlockThemeId?: ThemeId;
}

export type ThemeId = 'foundry' | 'hazard' | 'cobalt' | 'crimson';

export interface ChassisThemeDef {
  readonly id: ThemeId;
  readonly name: string;
  readonly unlockHint: string;
  readonly bgTop: number;
  readonly bgBottom: number;
  readonly binInner: number;
  readonly binGrid: number;
  readonly wallFill: number;
  readonly wallEdge: number;
  readonly glowColor: number;
  readonly hazardColor: number;
}

export const CHASSIS_THEMES: readonly ChassisThemeDef[] = [
  {
    id: 'foundry',
    name: 'FOUNDRY',
    unlockHint: 'Unlocked by default',
    bgTop: 0x161c24,
    bgBottom: 0x0b0f14,
    binInner: 0x131920,
    binGrid: 0x222c38,
    wallFill: 0x3a434d,
    wallEdge: 0x637180,
    glowColor: 0xd45b1f,
    hazardColor: 0xe5a125,
  },
  {
    id: 'hazard',
    name: 'HAZARD',
    unlockHint: 'Reach 3× Combo',
    bgTop: 0x241d10,
    bgBottom: 0x100c06,
    binInner: 0x1a150c,
    binGrid: 0x332a1a,
    wallFill: 0x4f432c,
    wallEdge: 0x8f7948,
    glowColor: 0xf5a623,
    hazardColor: 0xffd026,
  },
  {
    id: 'cobalt',
    name: 'ARC LAB',
    unlockHint: 'Wake 1 Titan',
    bgTop: 0x0e1c2b,
    bgBottom: 0x060d14,
    binInner: 0x0c1722,
    binGrid: 0x1a3247,
    wallFill: 0x2a4559,
    wallEdge: 0x4da4c4,
    glowColor: 0x2ad6f0,
    hazardColor: 0x40f0ff,
  },
  {
    id: 'crimson',
    name: 'SMELTER',
    unlockHint: 'Win a 3-Titan Run',
    bgTop: 0x261214,
    bgBottom: 0x110708,
    binInner: 0x1c0d0f,
    binGrid: 0x381c1f,
    wallFill: 0x4d2a2d,
    wallEdge: 0x8c4f54,
    glowColor: 0xe84a3c,
    hazardColor: 0xff7733,
  },
];

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'first_merge',
    name: 'FIRST SPARK',
    description: 'Merge two matching parts',
    scrapReward: 15,
  },
  {
    id: 'magnet_merge',
    name: 'MAGNET MASTER',
    description: 'Score a Magnet-assisted merge',
    scrapReward: 25,
  },
  {
    id: 'combo_3',
    name: 'CHAIN WELDER',
    description: 'Hit a 3× Combo chain',
    scrapReward: 35,
    unlockThemeId: 'hazard',
  },
  {
    id: 'overdrive',
    name: 'OVERDRIVE!',
    description: 'Activate Overdrive (2× mode)',
    scrapReward: 40,
  },
  {
    id: 'first_titan',
    name: 'TITAN SLAYER',
    description: 'Wake your first Titan',
    scrapReward: 60,
    unlockThemeId: 'cobalt',
  },
  {
    id: 'rust_buster',
    name: 'RUST BUSTER',
    description: 'Clean a Rusty part',
    scrapReward: 30,
  },
  {
    id: 'bomb_defuser',
    name: 'COOL HANDS',
    description: 'Merge/defuse a Volatile cell',
    scrapReward: 40,
  },
  {
    id: 'campaign_win',
    name: 'FOUNDRY BOSS',
    description: 'Complete a 3-Titan campaign',
    scrapReward: 120,
    unlockThemeId: 'crimson',
  },
];

export function getThemeDef(id: string): ChassisThemeDef {
  return CHASSIS_THEMES.find((t) => t.id === id) ?? CHASSIS_THEMES[0];
}
