import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';
import { WeaponType } from '../combat/Weapons';
import { HitZone, RigRole, TacticalHumanoidRig } from '../entities/TacticalHumanoidRig';
import { BombDefusalMap } from './BombDefusalMap';
import { GrenadeSystem } from './GrenadeSystem';
import {
  BombSiteId,
  GrenadeType,
  PVP_BUY_ITEMS,
  PVP_ECONOMY,
  PVP_WEAPON_KILL_REWARDS,
  PvpActorSnapshot,
  PvpBuyItemId,
  PvpKillFeedEntry,
  PvpMatchSnapshot,
  RoundPhase,
  TeamSide,
} from './PvpTypes';

export interface PvpActorInternal extends PvpActorSnapshot {
  rig: TacticalHumanoidRig | null;
  rigWeaponStyle: 'smg' | 'rifle' | 'pistol_smg' | null;
  blindTimer: number;
  hitFlinchTimer: number;
  shootRecoilTimer: number;
  fireCooldown: number;
  strafeSign: number;
  targetSite: BombSiteId;
  targetOffsetX: number;
  targetOffsetZ: number;
  path: THREE.Vector3[];
  pathIdx: number;
  pathRepathTimer: number;
  smokeThrownRound: boolean;
  flashThrownRound: boolean;
  lastEnemySeenPos: THREE.Vector3 | null;
}

export interface PvpMatchHooks {
  onFireTracer?: (from: THREE.Vector3, to: THREE.Vector3, color?: number) => void;
  onBotGunshot?: (weapon: WeaponType, pos: THREE.Vector3) => void;
  onLocalPlayerReset?: (pos: THREE.Vector3, yaw: number, primary: WeaponType | null) => void;
  onLocalLoadoutChanged?: (primary: WeaponType | null) => void;
  onLocalDamaged?: (hpDmg: number, attackerPos?: THREE.Vector3) => void;
  onBombExplosion?: (pos: THREE.Vector3) => void;
  onMatchEnd?: (winner: TeamSide) => void;
  onBanner?: (title: string, sub: string, isAlert?: boolean) => void;
}

interface DyingBotCorpse {
  rig: TacticalHumanoidRig;
  timer: number;
  duration: number;
}

const CT_NAMES = ['Ghost-1', 'Bishop-2', 'Rook-3', 'Valkyrie-4', 'Knight-5'];
const T_NAMES = ['Viper-1', 'Kestrel-2', 'Jackal-3', 'Cobra-4', 'Nomad-5'];

/**
 * CS:GO 5v5 爆破竞技核心裁判与 Bot 协同引擎（状态与指令严格解耦，预留 B2 联机替换）
 */
export class PvpMatchManager {
  public readonly actors: PvpActorInternal[] = [];
  public roundNumber = 0;
  public readonly maxRounds = 12; // BO13 (先赢7局)
  public ctScore = 0;
  public tScore = 0;
  public ctLossStreak = 0;
  public tLossStreak = 0;
  public phase: RoundPhase = 'freeze';
  public phaseTimer = 0;
  public buyWindowTimer = 0;
  public winnerSide: TeamSide | null = null;
  public roundReason = '';

  public plantedSite: BombSiteId | null = null;
  public plantedPos: THREE.Vector3 | null = null;
  public droppedC4Pos: THREE.Vector3 | null = null;
  private bombPlantedThisRound = false;
  private plantProgress = 0;
  private defuseProgress = 0;
  private activePlanterId: string | null = null;
  private activeDefuserId: string | null = null;
  private localInteractAnchor = new THREE.Vector3();
  private localHoldInteract = false;
  private bombBeepTimer = 0;

  public playerTeam: TeamSide = 'ct';
  public spectateTargetId: string | null = null;
  public flashBlindAlpha = 0;

  public killFeed: PvpKillFeedEntry[] = [];
  private nextKillId = 1;
  private dyingCorpses: DyingBotCorpse[] = [];
  private roundAttackSite: BombSiteId = 'A';

  private c4Mesh: THREE.Group | null = null;
  private c4LedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  private droppedC4Mesh: THREE.Group | null = null;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpTargetEye = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();
  private readonly tmpAimTarget = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpFlashDir = new THREE.Vector3();
  private readonly tmpProbe = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    public readonly map: BombDefusalMap,
    public readonly grenades: GrenadeSystem,
    private hooks: PvpMatchHooks = {}
  ) {}

  public setHooks(hooks: PvpMatchHooks): void {
    this.hooks = hooks;
  }

  public getLocalPlayer(): PvpActorInternal | undefined {
    return this.actors.find((a) => a.isLocalPlayer);
  }

  public startMatch(playerTeam: TeamSide): void {
    this.clearAllVisuals();
    this.playerTeam = playerTeam;
    this.roundNumber = 0;
    this.ctScore = 0;
    this.tScore = 0;
    this.ctLossStreak = 0;
    this.tLossStreak = 0;
    this.winnerSide = null;
    this.roundReason = '';
    this.killFeed = [];
    this.actors.length = 0;

    for (let i = 0; i < 5; i++) {
      this.actors.push(this.createActor(`ct-${i}`, CT_NAMES[i], 'ct', playerTeam === 'ct' && i === 0));
    }
    for (let i = 0; i < 5; i++) {
      this.actors.push(this.createActor(`t-${i}`, T_NAMES[i], 't', playerTeam === 't' && i === 0));
    }

    this.startRound();
  }

  private createActor(id: string, name: string, team: TeamSide, isLocalPlayer: boolean): PvpActorInternal {
    return {
      id,
      name,
      team,
      isLocalPlayer,
      alive: true,
      hp: 100,
      armor: 0,
      hasHelmet: false,
      hasDefuseKit: false,
      money: PVP_ECONOMY.START_MONEY,
      primaryWeapon: null,
      hasC4: false,
      grenades: { smoke: 0, flash: 0, he: 0 },
      kills: 0,
      deaths: 0,
      pos: new THREE.Vector3(),
      yaw: 0,
      rig: null,
      rigWeaponStyle: null,
      blindTimer: 0,
      hitFlinchTimer: 0,
      shootRecoilTimer: 0,
      fireCooldown: 0.3,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      targetSite: 'A',
      targetOffsetX: 0,
      targetOffsetZ: 0,
      path: [],
      pathIdx: 0,
      pathRepathTimer: 0,
      smokeThrownRound: false,
      flashThrownRound: false,
      lastEnemySeenPos: null,
    };
  }

  public clearAllVisuals(): void {
    for (const a of this.actors) {
      if (a.rig) {
        this.scene.remove(a.rig.root);
        a.rig = null;
        a.rigWeaponStyle = null;
      }
    }
    for (const c of this.dyingCorpses) {
      this.scene.remove(c.rig.root);
    }
    this.dyingCorpses.length = 0;
    this.clearC4Meshes();
    this.grenades.clearAll();
  }

  private clearC4Meshes(): void {
    if (this.c4Mesh) {
      this.scene.remove(this.c4Mesh);
      this.c4Mesh = null;
    }
    if (this.droppedC4Mesh) {
      this.scene.remove(this.droppedC4Mesh);
      this.droppedC4Mesh = null;
    }
  }

  private performHalftimeSwap(): void {
    [this.ctScore, this.tScore] = [this.tScore, this.ctScore];
    this.ctLossStreak = 0;
    this.tLossStreak = 0;
    this.playerTeam = this.playerTeam === 'ct' ? 't' : 'ct';

    for (const a of this.actors) {
      if (a.rig) {
        this.scene.remove(a.rig.root);
        a.rig = null;
        a.rigWeaponStyle = null;
      }
      a.team = a.team === 'ct' ? 't' : 'ct';
      a.money = PVP_ECONOMY.START_MONEY;
      a.primaryWeapon = null;
      a.armor = 0;
      a.hasHelmet = false;
      a.hasDefuseKit = false;
      a.grenades = { smoke: 0, flash: 0, he: 0 };
      a.hasC4 = false;
    }
    this.hooks.onBanner?.('HALFTIME SWAP', '半场阵营互换 · 手枪局经济重置 $800', true);
  }

  public startRound(): void {
    this.roundNumber++;
    this.grenades.clearAll();
    this.clearC4Meshes();
    for (const c of this.dyingCorpses) this.scene.remove(c.rig.root);
    this.dyingCorpses.length = 0;

    this.plantedSite = null;
    this.plantedPos = null;
    this.droppedC4Pos = null;
    this.bombPlantedThisRound = false;
    this.plantProgress = 0;
    this.defuseProgress = 0;
    this.activePlanterId = null;
    this.activeDefuserId = null;
    this.spectateTargetId = null;
    this.flashBlindAlpha = 0;
    this.winnerSide = null;
    this.roundReason = '';
    this.roundAttackSite = Math.random() < 0.5 ? 'A' : 'B';

    const ctList = this.actors.filter((a) => a.team === 'ct');
    const tList = this.actors.filter((a) => a.team === 't');

    const resetTeamSide = (list: PvpActorInternal[], side: TeamSide) => {
      const spawns = side === 'ct' ? this.map.ctSpawns : this.map.tSpawns;
      const baseYaw = side === 'ct' ? Math.PI : 0; // CT 朝南 (+Z), T 朝北 (-Z)
      const spreadAngles = [-2.6, 2.6, 0.0, -2.2, 2.2];
      list.forEach((a, idx) => {
        const wasDead = !a.alive;
        a.alive = true;
        a.hp = 100;
        a.blindTimer = 0;
        a.hitFlinchTimer = 0;
        a.shootRecoilTimer = 0;
        a.fireCooldown = 0.25 + Math.random() * 0.25;
        a.hasC4 = false;
        a.path = [];
        a.pathIdx = 0;
        a.pathRepathTimer = 0;
        a.smokeThrownRound = false;
        a.flashThrownRound = false;
        a.lastEnemySeenPos = null;

        if (wasDead) {
          a.primaryWeapon = null;
          a.armor = 0;
          a.hasHelmet = false;
          a.hasDefuseKit = false;
          a.grenades = { smoke: 0, flash: 0, he: 0 };
        }

        const sp = spawns[idx % spawns.length];
        a.pos.copy(sp);
        a.yaw = baseYaw;
        a.targetOffsetX = spreadAngles[idx % spreadAngles.length];
        a.targetOffsetZ = (idx % 2 === 0 ? -1 : 1) * 1.8;

        // 分配阵营防守/进攻路点
        if (side === 'ct') {
          a.targetSite = idx < 3 ? 'A' : 'B';
        } else {
          a.targetSite = this.roundAttackSite;
        }
      });
    };

    resetTeamSide(ctList, 'ct');
    resetTeamSide(tList, 't');

    // 分配 C4 给 T 队玩家或 T 队 0 号 Bot
    const carrier = tList.find((a) => a.isLocalPlayer) ?? tList[0];
    if (carrier) carrier.hasC4 = true;

    // 同步 Bot 经济购买与模型重建
    for (const a of this.actors) {
      if (!a.isLocalPlayer) {
        this.runBotEconomyBuy(a);
        this.ensureBotRig(a);
      }
    }

    const local = this.getLocalPlayer();
    if (local) {
      this.hooks.onLocalPlayerReset?.(local.pos, local.yaw, local.primaryWeapon);
    }

    this.phase = 'freeze';
    this.phaseTimer = PVP_ECONOMY.FREEZE_DURATION;
    this.buyWindowTimer = PVP_ECONOMY.BUY_WINDOW_DURATION;
    this.hooks.onBanner?.(`ROUND ${this.roundNumber}`, '冻结准备期 · 按 [B] 打开战术军火购买菜单', false);
  }

  private getBotWeaponStyle(primary: WeaponType | null): 'smg' | 'rifle' | 'pistol_smg' {
    if (primary === 'ar' || primary === 'railgun') return 'rifle';
    if (primary === 'smg' || primary === 'sg') return 'smg';
    return 'pistol_smg';
  }

  private ensureBotRig(a: PvpActorInternal): void {
    const desiredStyle = this.getBotWeaponStyle(a.primaryWeapon);
    if (a.rig && a.rigWeaponStyle === desiredStyle && a.rig.preset.faction === (a.team === 'ct' ? 'cs_ct' : 'cs_t')) {
      a.rig.root.visible = true;
      a.rig.root.position.copy(a.pos);
      a.rig.root.rotation.set(0, a.yaw + Math.PI, 0);
      return;
    }

    if (a.rig) this.scene.remove(a.rig.root);
    const role: RigRole = a.team === 'ct' ? 'soldier' : 'rusher';
    const faction = a.team === 'ct' ? 'cs_ct' : 'cs_t';
    const rig = new TacticalHumanoidRig(role, faction, desiredStyle);
    rig.root.userData.pvpActorId = a.id;
    rig.root.position.copy(a.pos);
    rig.root.rotation.set(0, a.yaw + Math.PI, 0);
    this.scene.add(rig.root);

    a.rig = rig;
    a.rigWeaponStyle = desiredStyle;
  }

  private runBotEconomyBuy(bot: PvpActorInternal): void {
    if (bot.money >= 3700 && !bot.primaryWeapon) {
      this.buyItem(bot.id, 'armor');
      this.buyItem(bot.id, Math.random() < 0.18 ? 'railgun' : 'ar');
    } else if (bot.money >= 2300 && !bot.primaryWeapon) {
      this.buyItem(bot.id, 'armor');
      this.buyItem(bot.id, 'smg');
    } else if (bot.primaryWeapon && bot.armor < 80) {
      this.buyItem(bot.id, 'armor');
    }

    if (bot.team === 'ct' && !bot.hasDefuseKit && bot.money >= 900) {
      this.buyItem(bot.id, 'defuse_kit');
    }
    if (bot.money >= 600 && bot.grenades.smoke === 0) this.buyItem(bot.id, 'smoke');
    if (bot.money >= 500 && bot.grenades.flash === 0) this.buyItem(bot.id, 'flash');
  }

  public canActorBuy(actorId: string): boolean {
    const a = this.actors.find((x) => x.id === actorId);
    if (!a || !a.alive) return false;
    if (this.phase === 'freeze') return true;
    if (this.phase === 'live' && this.buyWindowTimer > 0 && this.map.isInsideBuyZone(a.pos, a.team)) return true;
    return false;
  }

  public buyItem(actorId: string, itemId: PvpBuyItemId): { ok: boolean; reason?: string } {
    const a = this.actors.find((x) => x.id === actorId);
    const cfg = PVP_BUY_ITEMS[itemId];
    if (!a || !cfg) return { ok: false, reason: '无效购买请求' };
    if (!this.canActorBuy(actorId)) return { ok: false, reason: '已超过购买时间或离开出生补给区' };
    if (cfg.teamOnly && cfg.teamOnly !== a.team) return { ok: false, reason: '仅限指定阵营购买' };
    if (a.money < cfg.cost) return { ok: false, reason: `资金不足 (需要 $${cfg.cost})` };

    if (itemId === 'armor') {
      if (a.armor >= 100 && a.hasHelmet) return { ok: false, reason: '全甲已满' };
      a.money -= cfg.cost;
      a.armor = 100;
      a.hasHelmet = true;
      if (a.isLocalPlayer) sound.playUpgrade();
      return { ok: true };
    }

    if (itemId === 'defuse_kit') {
      if (a.hasDefuseKit) return { ok: false, reason: '已装备拆弹钳' };
      a.money -= cfg.cost;
      a.hasDefuseKit = true;
      if (a.isLocalPlayer) sound.playUpgrade();
      return { ok: true };
    }

    if (cfg.category === 'grenade' && cfg.grenadeType) {
      const total = a.grenades.smoke + a.grenades.flash + a.grenades.he;
      if (a.grenades[cfg.grenadeType] >= 1 || total >= 3) {
        return { ok: false, reason: '该战术投掷物已达携行上限' };
      }
      a.money -= cfg.cost;
      a.grenades[cfg.grenadeType]++;
      if (a.isLocalPlayer) sound.playUpgrade();
      return { ok: true };
    }

    if (cfg.category === 'weapon' && cfg.weaponType) {
      if (a.primaryWeapon === cfg.weaponType) return { ok: false, reason: '已装备该主武器' };
      a.money -= cfg.cost;
      a.primaryWeapon = cfg.weaponType;
      if (a.isLocalPlayer) {
        sound.playReload();
        this.hooks.onLocalLoadoutChanged?.(a.primaryWeapon);
      } else {
        this.ensureBotRig(a);
      }
      return { ok: true };
    }

    return { ok: false, reason: '未知商品' };
  }

  public useGrenade(actorId: string, type: GrenadeType, origin: THREE.Vector3, dir: THREE.Vector3): boolean {
    if (this.phase === 'freeze' || this.phase === 'round_end' || this.phase === 'match_end') return false;
    const a = this.actors.find((x) => x.id === actorId);
    if (!a || !a.alive || a.grenades[type] <= 0) return false;
    a.grenades[type]--;
    this.grenades.throwGrenade(type, origin, dir, 21.5, a.id, a.team);
    return true;
  }

  public setLocalDefuseOrPlantHeld(held: boolean): void {
    this.localHoldInteract = held;
  }

  public skipFreeze(): void {
    if (this.phase === 'freeze') {
      this.phaseTimer = 0.05;
    }
  }

  public cycleSpectateTarget(): void {
    const local = this.getLocalPlayer();
    if (!local || local.alive) return;
    const aliveMates = this.actors.filter((a) => a.team === local.team && a.alive && !a.isLocalPlayer);
    if (aliveMates.length === 0) {
      this.spectateTargetId = null;
      return;
    }
    const idx = aliveMates.findIndex((m) => m.id === this.spectateTargetId);
    this.spectateTargetId = aliveMates[(idx + 1) % aliveMates.length].id;
  }

  public applyBulletHit(
    attackerId: string,
    victimId: string,
    baseDamage: number,
    hitZone: HitZone,
    weaponType: WeaponType,
    _hitPoint: THREE.Vector3,
    hitDir: THREE.Vector3
  ): { hit: boolean; actualDamage: number; isHeadshot: boolean; killed: boolean } {
    const attacker = this.actors.find((a) => a.id === attackerId);
    const victim = this.actors.find((a) => a.id === victimId);
    if (!attacker || !victim || !victim.alive || attacker.team === victim.team) {
      return { hit: false, actualDamage: 0, isHeadshot: false, killed: false };
    }

    const isHeadshot = hitZone === 'head';
    let partMult = hitZone === 'limb' ? 0.75 : 1.0;
    if (isHeadshot) {
      partMult = victim.hasHelmet && weaponType === 'pistol' ? 2.0 : 2.6;
    }

    const rawDmg = baseDamage * partMult;
    let finalDmg = Math.floor(rawDmg);

    if (victim.armor > 0 && (hitZone === 'torso' || (isHeadshot && victim.hasHelmet))) {
      const absorbed = Math.min(victim.armor, Math.ceil(rawDmg * 0.38));
      victim.armor = Math.max(0, victim.armor - absorbed);
      finalDmg = Math.max(1, Math.floor(rawDmg - absorbed * 0.85));
    }

    victim.hp = Math.max(0, victim.hp - finalDmg);
    victim.hitFlinchTimer = 0.14;

    if (victim.isLocalPlayer) {
      this.hooks.onLocalDamaged?.(finalDmg, attacker.pos);
    }

    if (victim.hp <= 0) {
      this.handleActorKilled(attacker, victim, weaponType, isHeadshot, hitDir);
      return { hit: true, actualDamage: finalDmg, isHeadshot, killed: true };
    }

    return { hit: true, actualDamage: finalDmg, isHeadshot, killed: false };
  }

  private handleActorKilled(
    attacker: PvpActorInternal,
    victim: PvpActorInternal,
    weaponLabel: string,
    isHeadshot: boolean,
    _hitDir: THREE.Vector3
  ): void {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    if (attacker.id !== victim.id) {
      attacker.kills++;
      const reward = PVP_WEAPON_KILL_REWARDS[(weaponLabel as WeaponType)] ?? 300;
      attacker.money = Math.min(PVP_ECONOMY.MAX_MONEY, attacker.money + reward);
    }

    this.killFeed.unshift({
      id: this.nextKillId++,
      killerName: attacker.name,
      killerTeam: attacker.team,
      victimName: victim.name,
      victimTeam: victim.team,
      weapon: weaponLabel.toUpperCase(),
      isHeadshot,
      timestamp: performance.now() * 0.001,
    });
    if (this.killFeed.length > 5) this.killFeed.length = 5;

    if (victim.id === this.activePlanterId) {
      this.activePlanterId = null;
      this.plantProgress = 0;
    }
    if (victim.id === this.activeDefuserId) {
      this.activeDefuserId = null;
      this.defuseProgress = 0;
    }

    if (victim.hasC4 && this.phase === 'live') {
      victim.hasC4 = false;
      this.dropC4(victim.pos);
    }

    if (victim.rig) {
      victim.rig.root.traverse((ch) => {
        ch.raycast = () => {};
      });
      this.dyingCorpses.push({ rig: victim.rig, timer: 0, duration: 0.6 });
      victim.rig = null;
      victim.rigWeaponStyle = null;
    }

    if (victim.isLocalPlayer) {
      this.localHoldInteract = false;
      this.cycleSpectateTarget();
    }

    this.evaluateTeamElimination();
  }

  private evaluateTeamElimination(): void {
    if (this.phase !== 'live' && this.phase !== 'bomb_planted') return;
    const ctAlive = this.actors.some((a) => a.team === 'ct' && a.alive);
    const tAlive = this.actors.some((a) => a.team === 't' && a.alive);

    if (!ctAlive && tAlive) {
      this.endRound('t', 'CT 阵亡全灭');
    } else if (!tAlive && this.phase === 'live') {
      this.endRound('ct', 'T 阵亡全灭');
    }
  }

  private dropC4(pos: THREE.Vector3): void {
    this.droppedC4Pos = pos.clone();
    this.droppedC4Pos.y = 0.08;
    if (!this.droppedC4Mesh) {
      const g = new THREE.Group();
      const brick = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.08, 0.2),
        new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.6, metalness: 0.4 })
      );
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.09, 0.1),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b })
      );
      g.add(brick, pad);
      this.droppedC4Mesh = g;
      this.scene.add(g);
    }
    this.droppedC4Mesh.position.copy(this.droppedC4Pos);
    this.droppedC4Mesh.visible = true;
  }

  public plantBomb(planter: PvpActorInternal, siteId: BombSiteId): void {
    if (this.phase !== 'live') return;
    planter.hasC4 = false;
    this.plantProgress = 0;
    this.activePlanterId = null;
    this.plantedSite = siteId;
    this.plantedPos = planter.pos.clone();
    this.plantedPos.y = 0.06;
    this.bombPlantedThisRound = true;
    this.phase = 'bomb_planted';
    this.phaseTimer = PVP_ECONOMY.BOMB_TIMER_DURATION;
    this.bombBeepTimer = 0.8;

    planter.money = Math.min(PVP_ECONOMY.MAX_MONEY, planter.money + PVP_ECONOMY.PLANT_BONUS);

    if (!this.c4Mesh) {
      const g = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.1, 0.22),
        new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.55, roughness: 0.45 })
      );
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), this.c4LedMat);
      led.position.set(0, 0.07, 0);
      g.add(box, led);
      this.c4Mesh = g;
      this.scene.add(g);
    }
    this.c4Mesh.position.copy(this.plantedPos);
    this.c4Mesh.visible = true;

    sound.playBombBeep(true);
    this.hooks.onBanner?.('BOMB HAS BEEN PLANTED', `C4 已安装于 ${siteId} 包点 · 40 秒后引爆!`, true);
  }

  public defuseBomb(defuser: PvpActorInternal): void {
    if (this.phase !== 'bomb_planted') return;
    this.defuseProgress = 0;
    this.activeDefuserId = null;
    defuser.money = Math.min(PVP_ECONOMY.MAX_MONEY, defuser.money + PVP_ECONOMY.DEFUSE_BONUS);
    this.clearC4Meshes();
    this.endRound('ct', 'C4 炸弹已成功拆除');
  }

  public endRound(winner: TeamSide, reason: string): void {
    if (this.phase === 'round_end' || this.phase === 'match_end') return;
    this.phase = 'round_end';
    this.phaseTimer = PVP_ECONOMY.ROUND_END_DURATION;
    this.winnerSide = winner;
    this.roundReason = reason;
    this.localHoldInteract = false;
    this.activePlanterId = null;
    this.activeDefuserId = null;
    this.plantProgress = 0;
    this.defuseProgress = 0;

    const loserPrevStreak = winner === 'ct' ? this.tLossStreak : this.ctLossStreak;
    if (winner === 'ct') {
      this.ctScore++;
      this.ctLossStreak = 0;
      this.tLossStreak = Math.min(4, this.tLossStreak + 1);
    } else {
      this.tScore++;
      this.tLossStreak = 0;
      this.ctLossStreak = Math.min(4, this.ctLossStreak + 1);
    }

    const winPay =
      reason.includes('C4') || reason.includes('引爆') || reason.includes('拆除')
        ? PVP_ECONOMY.BOMB_WIN_REWARD
        : PVP_ECONOMY.WIN_REWARD;
    const losePay = PVP_ECONOMY.LOSS_STREAK_BONUS[THREE.MathUtils.clamp(loserPrevStreak, 0, 4)];

    for (const a of this.actors) {
      if (a.team === winner) {
        a.money = Math.min(PVP_ECONOMY.MAX_MONEY, a.money + winPay);
      } else {
        let extra = 0;
        if (this.bombPlantedThisRound && winner === 'ct' && a.team === 't') {
          extra = PVP_ECONOMY.TEAM_PLANT_LOSS_BONUS;
        }
        a.money = Math.min(PVP_ECONOMY.MAX_MONEY, a.money + losePay + extra);
      }
    }

    sound.playRoundHorn(winner === this.playerTeam);
    this.hooks.onBanner?.(
      winner === 'ct' ? 'COUNTER-TERRORISTS WIN' : 'TERRORISTS WIN',
      reason,
      winner !== this.playerTeam
    );

    if (this.ctScore >= PVP_ECONOMY.ROUNDS_TO_WIN || this.tScore >= PVP_ECONOMY.ROUNDS_TO_WIN) {
      this.phase = 'match_end';
      this.phaseTimer = 0;
      this.hooks.onMatchEnd?.(winner);
    }
  }

  public syncLocalPlayerPose(pos: THREE.Vector3, yaw: number): void {
    const local = this.getLocalPlayer();
    if (!local || !local.alive) return;
    local.pos.copy(pos);
    local.yaw = yaw;
  }

  public update(delta: number): void {
    // 1. 尸体倒地动画
    for (let i = this.dyingCorpses.length - 1; i >= 0; i--) {
      const c = this.dyingCorpses[i];
      c.timer += delta;
      c.rig.updateDying(c.timer / c.duration);
      if (c.timer >= c.duration) {
        this.scene.remove(c.rig.root);
        this.dyingCorpses.splice(i, 1);
      }
    }

    // 2. 更新手雷与烟雾、闪光、HE
    this.grenades.update(delta, this.map, {
      onFlashDetonate: (fPos) => this.handleFlashDetonation(fPos),
      onHeDetonate: (hPos, rad, maxDmg, tId, tTeam) => this.handleHeDetonation(hPos, rad, maxDmg, tId, tTeam),
    });

    if (this.flashBlindAlpha > 0) {
      this.flashBlindAlpha = Math.max(0, this.flashBlindAlpha - delta * 0.42);
    }

    if (this.phase === 'match_end') return;

    this.phaseTimer -= delta;
    if (this.buyWindowTimer > 0) this.buyWindowTimer = Math.max(0, this.buyWindowTimer - delta);

    // 3. 回合主状态机流转
    if (this.phase === 'freeze') {
      this.updateActorIdleVisuals(delta);
      if (this.phaseTimer <= 0) {
        this.phase = 'live';
        this.phaseTimer = PVP_ECONOMY.LIVE_ROUND_DURATION;
        this.hooks.onBanner?.('LIVE! FIGHT!', '回合开始 · 夺取并控制 A / B 爆破点', false);
      }
      return;
    }

    if (this.phase === 'round_end') {
      this.updateActorIdleVisuals(delta);
      if (this.phaseTimer <= 0) {
        if (this.roundNumber === PVP_ECONOMY.HALFTIME_ROUND) {
          this.performHalftimeSwap();
        }
        this.startRound();
      }
      return;
    }

    // 4. 地上掉落 C4 拾取判定
    if (this.phase === 'live' && this.droppedC4Pos) {
      for (const a of this.actors) {
        if (a.team === 't' && a.alive && a.pos.distanceTo(this.droppedC4Pos) < 1.8) {
          a.hasC4 = true;
          this.droppedC4Pos = null;
          if (this.droppedC4Mesh) this.droppedC4Mesh.visible = false;
          sound.playPickup();
          break;
        }
      }
    }

    // 5. 本地玩家 C4 交互 (下包 / 拆包，独占锁 + 位移超过 0.65m 自动打断重置)
    const local = this.getLocalPlayer();
    if (local && local.alive) {
      if (this.phase === 'live' && local.team === 't' && local.hasC4 && this.map.getSiteAt(local.pos)) {
        if (this.localHoldInteract && (this.activePlanterId === null || this.activePlanterId === local.id)) {
          if (this.activePlanterId === null) {
            this.activePlanterId = local.id;
            this.localInteractAnchor.copy(local.pos);
          }
          if (local.pos.distanceTo(this.localInteractAnchor) > 0.65) {
            this.plantProgress = 0;
            this.activePlanterId = null;
          } else {
            this.plantProgress += delta / PVP_ECONOMY.PLANT_DURATION;
            if (this.plantProgress >= 1.0) {
              this.plantBomb(local, this.map.getSiteAt(local.pos)!.id);
            }
          }
        } else if (this.activePlanterId === local.id) {
          this.plantProgress = 0;
          this.activePlanterId = null;
        }
      } else if (
        this.phase === 'bomb_planted' &&
        local.team === 'ct' &&
        this.plantedPos &&
        local.pos.distanceTo(this.plantedPos) <= 2.7
      ) {
        if (this.localHoldInteract && (this.activeDefuserId === null || this.activeDefuserId === local.id)) {
          if (this.activeDefuserId === null) {
            this.activeDefuserId = local.id;
            this.localInteractAnchor.copy(local.pos);
          }
          if (local.pos.distanceTo(this.localInteractAnchor) > 0.65) {
            this.defuseProgress = 0;
            this.activeDefuserId = null;
          } else {
            const dur = local.hasDefuseKit ? PVP_ECONOMY.DEFUSE_KIT_DURATION : PVP_ECONOMY.DEFUSE_NO_KIT_DURATION;
            this.defuseProgress += delta / dur;
            if (this.defuseProgress >= 1.0) {
              this.defuseBomb(local);
            }
          }
        } else if (this.activeDefuserId === local.id) {
          this.defuseProgress = 0;
          this.activeDefuserId = null;
        }
      } else {
        if (this.activePlanterId === local.id) {
          this.plantProgress = 0;
          this.activePlanterId = null;
        }
        if (this.activeDefuserId === local.id) {
          this.defuseProgress = 0;
          this.activeDefuserId = null;
        }
      }
    }

    // 6. C4 计时与蜂鸣闪烁
    if (this.phase === 'bomb_planted') {
      this.bombBeepTimer -= delta;
      const beepStep = this.phaseTimer < 5 ? 0.22 : this.phaseTimer < 12 ? 0.45 : 0.9;
      if (this.bombBeepTimer <= 0) {
        this.bombBeepTimer = beepStep;
        sound.playBombBeep(this.phaseTimer < 10);
        this.c4LedMat.color.setHex(0xffffff);
      } else {
        this.c4LedMat.color.setHex(0xef4444);
      }

      if (this.phaseTimer <= 0 && this.plantedPos) {
        sound.playExplosion();
        this.hooks.onBombExplosion?.(this.plantedPos);
        this.clearC4Meshes();
        this.endRound('t', 'C4 炸弹成功引爆');
        return;
      }
    } else if (this.phase === 'live' && this.phaseTimer <= 0) {
      this.endRound('ct', '时间耗尽 · 防守方获胜');
      return;
    }

    // 7. Bot 寻路、烟闪投掷、交火、下包/拆包 AI
    this.updateBots(delta);
  }

  private updateActorIdleVisuals(delta: number): void {
    for (const a of this.actors) {
      if (a.isLocalPlayer || !a.alive || !a.rig) continue;
      a.rig.root.position.copy(a.pos);
      a.rig.root.rotation.set(0, a.yaw + Math.PI, 0);
      a.rig.updateAnimation(delta, {
        alertState: 'alert',
        moveSpeed: 0,
        isStunned: false,
        isFrozen: false,
        hitFlinchProgress: 0,
        shootRecoil: 0,
      });
    }
  }

  private handleFlashDetonation(flashPos: THREE.Vector3): void {
    for (const a of this.actors) {
      if (!a.alive) continue;
      this.tmpEye.set(a.pos.x, a.pos.y + 1.48, a.pos.z);
      const dist = this.tmpEye.distanceTo(flashPos);
      if (dist > 28) continue;
      if (!this.map.hasLineOfSight(flashPos, this.tmpEye)) continue;

      this.tmpForward.set(-Math.sin(a.yaw), 0, -Math.cos(a.yaw)).normalize();
      this.tmpFlashDir.subVectors(flashPos, this.tmpEye).normalize();
      const lookDot = this.tmpForward.dot(this.tmpFlashDir);
      const blindDur = lookDot > 0.15 ? 2.6 * (1 - dist / 34) : 0.45;
      a.blindTimer = Math.max(a.blindTimer, blindDur);
      if (a.isLocalPlayer) {
        this.flashBlindAlpha = Math.max(this.flashBlindAlpha, lookDot > 0.15 ? 0.96 : 0.35);
      }
    }
  }

  private handleHeDetonation(
    hePos: THREE.Vector3,
    radius: number,
    maxDamage: number,
    throwerId?: string,
    throwerTeam?: TeamSide
  ): void {
    this.tmpAimTarget.set(hePos.x, hePos.y + 0.35, hePos.z);
    for (const a of this.actors) {
      if (!a.alive) continue;
      if (throwerTeam && a.team === throwerTeam) continue;
      const dist = a.pos.distanceTo(hePos);
      if (dist > radius) continue;
      this.tmpEye.set(a.pos.x, a.pos.y + 0.9, a.pos.z);
      if (!this.map.hasLineOfSight(this.tmpAimTarget, this.tmpEye)) continue;

      const falloff = Math.max(0.25, 1 - dist / radius);
      const dmg = Math.floor(maxDamage * falloff * (a.armor > 0 ? 0.68 : 1.0));
      a.hp = Math.max(0, a.hp - dmg);
      if (a.isLocalPlayer) this.hooks.onLocalDamaged?.(dmg, hePos);
      if (a.hp <= 0) {
        const killer =
          (throwerId ? this.actors.find((x) => x.id === throwerId) : undefined) ??
          this.actors.find((x) => x.team !== a.team) ??
          a;
        this.handleActorKilled(killer, a, 'he', false, new THREE.Vector3(0, 1, 0));
      }
    }
  }

  private updateBots(delta: number): void {
    for (const bot of this.actors) {
      if (bot.isLocalPlayer || !bot.alive || !bot.rig) continue;

      if (bot.blindTimer > 0) bot.blindTimer = Math.max(0, bot.blindTimer - delta);
      if (bot.hitFlinchTimer > 0) bot.hitFlinchTimer = Math.max(0, bot.hitFlinchTimer - delta);
      if (bot.shootRecoilTimer > 0) bot.shootRecoilTimer = Math.max(0, bot.shootRecoilTimer - delta);
      if (bot.fireCooldown > 0) bot.fireCooldown = Math.max(0, bot.fireCooldown - delta);

      const prevX = bot.pos.x;
      const prevZ = bot.pos.z;

      // 1. 视野索敌（受 OBB 墙体 + 15s 体积烟雾双重阻断 + 致盲失效）
      let visibleTarget: PvpActorInternal | null = null;
      let visibleDist = Infinity;

      if (bot.blindTimer <= 0.15) {
        this.tmpEye.set(bot.pos.x, bot.pos.y + 1.5, bot.pos.z);
        for (const opp of this.actors) {
          if (opp.team === bot.team || !opp.alive) continue;
          const d = bot.pos.distanceTo(opp.pos);
          if (d > 42 || d >= visibleDist) continue;
          this.tmpTargetEye.set(opp.pos.x, opp.pos.y + 1.38, opp.pos.z);
          if (!this.map.hasLineOfSight(this.tmpEye, this.tmpTargetEye)) continue;
          if (this.grenades.isRayBlockedBySmoke(this.tmpEye, this.tmpTargetEye)) continue;
          visibleTarget = opp;
          visibleDist = d;
        }
      }

      // 2. 战略移动目标选择（按 Bot 偏移分散架枪点位，避免抱团重合）
      let goalPos: THREE.Vector3;
      if (this.phase === 'bomb_planted' && this.plantedPos) {
        goalPos = this.tmpAimTarget.set(
          this.plantedPos.x + bot.targetOffsetX * 0.65,
          0,
          this.plantedPos.z + bot.targetOffsetZ * 0.65
        );
      } else if (bot.team === 't' && this.droppedC4Pos && !bot.hasC4) {
        goalPos = this.droppedC4Pos;
      } else if (visibleTarget) {
        bot.lastEnemySeenPos = visibleTarget.pos.clone();
        goalPos = visibleTarget.pos;
      } else {
        const site = this.map.sites[bot.targetSite];
        goalPos = this.tmpAimTarget.set(site.center.x + bot.targetOffsetX, 0, site.center.z + bot.targetOffsetZ);
      }

      // 3. 烟雾/闪光战术投掷 (进入中区/包点前释放一次)
      if (!bot.smokeThrownRound && bot.grenades.smoke > 0 && bot.pos.distanceTo(goalPos) < 22) {
        bot.smokeThrownRound = true;
        const dir = goalPos.clone().sub(bot.pos).normalize();
        this.useGrenade(bot.id, 'smoke', bot.pos.clone().setY(1.45), dir);
      } else if (!bot.flashThrownRound && bot.grenades.flash > 0 && visibleTarget && visibleDist > 9 && visibleDist < 24) {
        bot.flashThrownRound = true;
        const dir = visibleTarget.pos.clone().sub(bot.pos).normalize();
        this.useGrenade(bot.id, 'flash', bot.pos.clone().setY(1.45), dir);
      }

      // 4. 下包 / 拆包 AI 判定（严格独占锁，同一时间仅 1 名队员推进进度）
      let busyPlantingOrDefusing = false;
      if (
        this.phase === 'live' &&
        bot.team === 't' &&
        bot.hasC4 &&
        this.map.getSiteAt(bot.pos) &&
        (!visibleTarget || visibleDist > 12) &&
        (this.activePlanterId === null || this.activePlanterId === bot.id)
      ) {
        this.activePlanterId = bot.id;
        busyPlantingOrDefusing = true;
        this.plantProgress += delta / PVP_ECONOMY.PLANT_DURATION;
        if (this.plantProgress >= 1.0) {
          this.plantBomb(bot, this.map.getSiteAt(bot.pos)!.id);
        }
      } else if (
        this.phase === 'bomb_planted' &&
        bot.team === 'ct' &&
        this.plantedPos &&
        bot.pos.distanceTo(this.plantedPos) <= 2.5 &&
        (!visibleTarget || visibleDist > 11) &&
        (this.activeDefuserId === null || this.activeDefuserId === bot.id)
      ) {
        this.activeDefuserId = bot.id;
        busyPlantingOrDefusing = true;
        const dur = bot.hasDefuseKit ? PVP_ECONOMY.DEFUSE_KIT_DURATION : PVP_ECONOMY.DEFUSE_NO_KIT_DURATION;
        this.defuseProgress += delta / dur;
        if (this.defuseProgress >= 1.0) {
          this.defuseBomb(bot);
          return;
        }
      } else {
        if (this.activePlanterId === bot.id) {
          this.activePlanterId = null;
          this.plantProgress = 0;
        }
        if (this.activeDefuserId === bot.id) {
          this.activeDefuserId = null;
          this.defuseProgress = 0;
        }
      }

      // 5. 移动与战斗逻辑
      if (!busyPlantingOrDefusing) {
        if (visibleTarget) {
          // 交战面向目标、侧移对枪
          const dx = visibleTarget.pos.x - bot.pos.x;
          const dz = visibleTarget.pos.z - bot.pos.z;
          bot.yaw = Math.atan2(-dx, -dz);

          if (visibleDist > 15) {
            this.moveBotStep(bot, dx / visibleDist, dz / visibleDist, 4.6 * delta);
          } else {
            if (Math.random() < delta * 0.8) bot.strafeSign *= -1;
            const len = Math.max(0.01, visibleDist);
            this.moveBotStep(bot, (-dz / len) * bot.strafeSign, (dx / len) * bot.strafeSign, 3.6 * delta);
          }

          if (bot.fireCooldown <= 0) {
            const wep: WeaponType = bot.primaryWeapon ?? 'pistol';
            bot.fireCooldown = wep === 'smg' ? 0.16 : wep === 'railgun' ? 1.25 : wep === 'sg' ? 0.78 : wep === 'ar' ? 0.22 : 0.36;
            bot.shootRecoilTimer = 0.14;

            bot.rig.root.updateMatrixWorld(true);
            bot.rig.muzzleSocket.getWorldPosition(this.tmpMuzzle);
            this.tmpAimTarget.set(
              visibleTarget.pos.x + (Math.random() - 0.5) * 0.65,
              visibleTarget.pos.y + 1.25 + (Math.random() - 0.5) * 0.35,
              visibleTarget.pos.z + (Math.random() - 0.5) * 0.65
            );
            this.hooks.onFireTracer?.(this.tmpMuzzle, this.tmpAimTarget, bot.team === 'ct' ? 0x60a5fa : 0xfacc15);
            this.hooks.onBotGunshot?.(wep, bot.pos);

            const hitChance = wep === 'railgun' ? 0.52 : Math.max(0.18, 0.58 - visibleDist * 0.012);
            if (Math.random() < hitChance) {
              const zone: HitZone = Math.random() < 0.14 ? 'head' : Math.random() < 0.72 ? 'torso' : 'limb';
              const baseDmg = wep === 'railgun' ? 88 : wep === 'ar' ? 28 : wep === 'smg' ? 18 : wep === 'sg' ? 42 : 20;
              const hitDir = visibleTarget.pos.clone().sub(bot.pos).normalize();
              this.applyBulletHit(bot.id, visibleTarget.id, baseDmg, zone, wep, visibleTarget.pos, hitDir);
            }
          }
        } else {
          // 沿路点寻路推进/回防
          bot.pathRepathTimer -= delta;
          if (bot.path.length === 0 || bot.pathRepathTimer <= 0) {
            bot.path = this.map.findPath(bot.pos, goalPos);
            bot.pathIdx = 0;
            bot.pathRepathTimer = 1.6 + Math.random() * 0.6;
          }

          const wp = bot.path[bot.pathIdx] ?? goalPos;
          const dx = wp.x - bot.pos.x;
          const dz = wp.z - bot.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 1.25 && bot.pathIdx < bot.path.length - 1) {
            bot.pathIdx++;
          } else if (d > 0.4) {
            const targetYaw = Math.atan2(-dx, -dz);
            bot.yaw = targetYaw;
            this.moveBotStep(bot, dx / d, dz / d, 4.9 * delta);
          } else {
            this.moveBotStep(bot, 0, 0, 2.2 * delta);
          }
        }
      }

      const speed = delta > 1e-4 ? Math.hypot(bot.pos.x - prevX, bot.pos.z - prevZ) / delta : 0;
      bot.rig.root.position.copy(bot.pos);
      bot.rig.root.rotation.set(0, bot.yaw + Math.PI, 0);
      bot.rig.updateAnimation(delta, {
        alertState: visibleTarget ? 'combat' : 'alert',
        moveSpeed: speed,
        isStunned: bot.blindTimer > 0.3,
        isFrozen: false,
        hitFlinchProgress: bot.hitFlinchTimer / 0.14,
        shootRecoil: bot.shootRecoilTimer / 0.14,
      });
    }
  }

  private moveBotStep(bot: PvpActorInternal, dx: number, dz: number, dist: number): void {
    // 软分离排斥力：避免多个 Bot 重合挤成一团
    let sepX = 0;
    let sepZ = 0;
    const minSep = 1.15;
    for (const other of this.actors) {
      if (other.id === bot.id || !other.alive) continue;
      const ox = bot.pos.x - other.pos.x;
      const oz = bot.pos.z - other.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < minSep) {
        if (d < 1e-4) {
          sepX += bot.strafeSign * 0.8;
          sepZ += 0.6;
        } else {
          const push = (minSep - d) / minSep;
          sepX += (ox / d) * push;
          sepZ += (oz / d) * push;
        }
      }
    }

    let moveX = dx + sepX * 0.95;
    let moveZ = dz + sepZ * 0.95;
    const mLen = Math.hypot(moveX, moveZ);
    if (mLen < 1e-4 || dist <= 0) return;
    moveX /= mLen;
    moveZ /= mLen;

    const tryMove = (mx: number, mz: number): boolean => {
      this.tmpProbe.set(bot.pos.x + mx * (dist + 0.55), 0, bot.pos.z + mz * (dist + 0.55));
      if (!this.map.isBlockedHorizontal(this.tmpProbe, 0.5, 1.8)) {
        bot.pos.x += mx * dist;
        bot.pos.z += mz * dist;
        this.map.resolveHorizontalCollision(bot.pos, 0.5, 1.8);
        return true;
      }
      return false;
    };

    if (tryMove(moveX, moveZ)) return;
    for (const ang of [bot.strafeSign * 0.88, -bot.strafeSign * 0.88, bot.strafeSign * 1.38]) {
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const rx = moveX * c - moveZ * s;
      const rz = moveX * s + moveZ * c;
      if (tryMove(rx, rz)) return;
    }
  }

  public getSnapshot(): PvpMatchSnapshot {
    const local = this.getLocalPlayer();
    const canLocalPlant = Boolean(
      local &&
        local.alive &&
        this.phase === 'live' &&
        local.team === 't' &&
        local.hasC4 &&
        this.map.getSiteAt(local.pos)
    );
    const canLocalDefuse = Boolean(
      local &&
        local.alive &&
        this.phase === 'bomb_planted' &&
        local.team === 'ct' &&
        this.plantedPos &&
        local.pos.distanceTo(this.plantedPos) <= 2.7
    );
    const spec = this.spectateTargetId ? this.actors.find((a) => a.id === this.spectateTargetId && a.alive) : null;

    return {
      roundNumber: this.roundNumber,
      maxRounds: this.maxRounds,
      ctScore: this.ctScore,
      tScore: this.tScore,
      phase: this.phase,
      phaseTimer: Math.max(0, this.phaseTimer),
      buyWindowTimer: Math.max(0, this.buyWindowTimer),
      winnerSide: this.winnerSide,
      roundReason: this.roundReason,
      plantedSite: this.plantedSite,
      plantedPos: this.plantedPos ? this.plantedPos.clone() : null,
      droppedC4Pos: this.droppedC4Pos ? this.droppedC4Pos.clone() : null,
      plantProgress: this.plantProgress,
      defuseProgress: this.defuseProgress,
      canLocalPlant,
      canLocalDefuse,
      localPlayerTeam: this.playerTeam,
      spectateTargetId: spec?.id ?? null,
      spectateTargetName: spec?.name ?? null,
      flashBlindAlpha: this.flashBlindAlpha,
      actors: this.actors.map((a) => ({
        id: a.id,
        name: a.name,
        team: a.team,
        isLocalPlayer: a.isLocalPlayer,
        alive: a.alive,
        hp: a.hp,
        armor: a.armor,
        hasHelmet: a.hasHelmet,
        hasDefuseKit: a.hasDefuseKit,
        money: a.money,
        primaryWeapon: a.primaryWeapon,
        hasC4: a.hasC4,
        grenades: { ...a.grenades },
        kills: a.kills,
        deaths: a.deaths,
        pos: a.pos.clone(),
        yaw: a.yaw,
      })),
      killFeed: this.killFeed.slice(),
    };
  }
}
