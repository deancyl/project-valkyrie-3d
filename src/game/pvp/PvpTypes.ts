import * as THREE from 'three';
import type { WeaponType } from '../combat/Weapons';

export type GameModeType = 'wave' | 'pvp';
export type TeamSide = 'ct' | 't';
export type RoundPhase = 'freeze' | 'live' | 'bomb_planted' | 'round_end' | 'match_end';
export type BombSiteId = 'A' | 'B';
export type GrenadeType = 'smoke' | 'flash' | 'he';
export type PvpBuyItemId = 'smg' | 'sg' | 'ar' | 'railgun' | 'armor' | 'defuse_kit' | 'smoke' | 'flash' | 'he';

export interface PvpBuyItemConfig {
  id: PvpBuyItemId;
  name: string;
  sub: string;
  cost: number;
  category: 'weapon' | 'gear' | 'grenade';
  weaponType?: WeaponType;
  grenadeType?: GrenadeType;
  teamOnly?: TeamSide;
}

export const PVP_ECONOMY = {
  START_MONEY: 800,
  MAX_MONEY: 16000,
  WIN_REWARD: 3250,
  BOMB_WIN_REWARD: 3500,
  PLANT_BONUS: 300,
  DEFUSE_BONUS: 300,
  TEAM_PLANT_LOSS_BONUS: 800,
  LOSS_STREAK_BONUS: [1400, 1900, 2400, 2900, 3400],
  ROUNDS_TO_WIN: 7,
  HALFTIME_ROUND: 6,
  FREEZE_DURATION: 6.0,
  BUY_WINDOW_DURATION: 21.0,
  LIVE_ROUND_DURATION: 105.0,
  BOMB_TIMER_DURATION: 40.0,
  ROUND_END_DURATION: 4.5,
  PLANT_DURATION: 3.2,
  DEFUSE_NO_KIT_DURATION: 7.0,
  DEFUSE_KIT_DURATION: 3.5,
} as const;

export const PVP_WEAPON_KILL_REWARDS: Record<WeaponType, number> = {
  pistol: 300,
  smg: 600,
  sg: 900,
  ar: 300,
  railgun: 100,
  plasma: 300,
};

export const PVP_BUY_ITEMS: Record<PvpBuyItemId, PvpBuyItemConfig> = {
  smg: {
    id: 'smg',
    name: 'UMP-45 冲锋枪',
    sub: '高机动 · 击杀赏金 $600',
    cost: 1200,
    category: 'weapon',
    weaponType: 'smg',
  },
  sg: {
    id: 'sg',
    name: 'M870 破门霰弹枪',
    sub: '近战一枪 · 击杀赏金 $900',
    cost: 1500,
    category: 'weapon',
    weaponType: 'sg',
  },
  ar: {
    id: 'ar',
    name: 'M4A1 / AK 突击步枪',
    sub: '全距主力 · 高爆头致命',
    cost: 2700,
    category: 'weapon',
    weaponType: 'ar',
  },
  railgun: {
    id: 'railgun',
    name: 'AX-50 狙击步枪 (AWP)',
    sub: '中路架点 · 一枪制敌',
    cost: 4750,
    category: 'weapon',
    weaponType: 'railgun',
  },
  armor: {
    id: 'armor',
    name: '全甲防弹衣 + 头盔',
    sub: '减免 38% 躯干与手枪爆头伤',
    cost: 1000,
    category: 'gear',
  },
  defuse_kit: {
    id: 'defuse_kit',
    name: 'CT 拆弹钳 (Defuse Kit)',
    sub: '拆弹时间 7.0s -> 3.5s',
    cost: 400,
    category: 'gear',
    teamOnly: 'ct',
  },
  smoke: {
    id: 'smoke',
    name: '烟雾弹 [4]',
    sub: '15s 浓烟隔断枪线与 AI 视野',
    cost: 300,
    category: 'grenade',
    grenadeType: 'smoke',
  },
  flash: {
    id: 'flash',
    name: '闪光震撼弹 [5]',
    sub: '致盲直视范围内的敌人 2.6s',
    cost: 200,
    category: 'grenade',
    grenadeType: 'flash',
  },
  he: {
    id: 'he',
    name: 'M67 高爆手雷 [6]',
    sub: '范围破片伤害 (受掩体遮挡)',
    cost: 300,
    category: 'grenade',
    grenadeType: 'he',
  },
};

export interface BombSiteZone {
  id: BombSiteId;
  name: string;
  center: THREE.Vector3;
  radius: number;
}

export interface WaypointNode {
  id: string;
  pos: THREE.Vector3;
  neighbors: string[];
  tag?: 'ct_spawn' | 't_spawn' | 'site_a' | 'site_b' | 'mid' | 'lane_a' | 'lane_b';
}

export interface PvpKillFeedEntry {
  id: number;
  killerName: string;
  killerTeam: TeamSide;
  victimName: string;
  victimTeam: TeamSide;
  weapon: string;
  isHeadshot: boolean;
  timestamp: number;
}

export interface PvpActorSnapshot {
  id: string;
  name: string;
  team: TeamSide;
  isLocalPlayer: boolean;
  alive: boolean;
  hp: number;
  armor: number;
  hasHelmet: boolean;
  hasDefuseKit: boolean;
  money: number;
  primaryWeapon: WeaponType | null;
  hasC4: boolean;
  grenades: Record<GrenadeType, number>;
  kills: number;
  deaths: number;
  pos: THREE.Vector3;
  yaw: number;
}

export interface PvpMatchSnapshot {
  roundNumber: number;
  maxRounds: number;
  ctScore: number;
  tScore: number;
  phase: RoundPhase;
  phaseTimer: number;
  buyWindowTimer: number;
  winnerSide: TeamSide | null;
  roundReason: string;
  plantedSite: BombSiteId | null;
  plantedPos: THREE.Vector3 | null;
  droppedC4Pos: THREE.Vector3 | null;
  plantProgress: number;
  defuseProgress: number;
  canLocalPlant: boolean;
  canLocalDefuse: boolean;
  localPlayerTeam: TeamSide;
  spectateTargetId: string | null;
  spectateTargetName: string | null;
  flashBlindAlpha: number;
  actors: PvpActorSnapshot[];
  killFeed: PvpKillFeedEntry[];
}
