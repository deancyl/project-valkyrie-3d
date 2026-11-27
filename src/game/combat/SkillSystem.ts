import * as THREE from 'three';
import { EnemyManager, Enemy } from '../entities/Enemies';
import { GameFeel } from '../feedback/GameFeel';
import { ProjectileSystem } from './Projectiles';
import { WaveManager } from './WaveManager';
import { WeaponManager } from './Weapons';
import { CyberHud } from '../ui/CyberHud';
import { sound } from '../audio/SoundEngine';

export type SkillCastType = 'none' | 'emp' | 'cryo' | 'blink';

export interface SkillHudSnapshot {
  betaEnergy: number;
  maxBetaEnergy: number;
  empCooldown: number;
  empMaxCooldown: number;
  cryoCooldown: number;
  cryoMaxCooldown: number;
  blinkCooldown: number;
  blinkMaxCooldown: number;
  bulletTimeActive: boolean;
}

/**
 * 战术与女武神贝塔技能系统 (Beta Energy + 4 核心联动技能)
 * - [Q] EMP 电磁过载震荡：大范围破盾 + 感电麻痹 3.0s (禁用移动与射击) + 垂直电弧冲击
 * - [G] 极寒氮气集束弹：发射冷霜弹头，急冻敌人 4.5s (配合枪械触发 3x 碎冰暴击)
 * - [E] 超频神经子弹时间：消耗贝塔能量维持 0.34x 时空缓流 + +30% 射速补偿 + +25% 暴击率
 * - [T] 女武神瞬身充能：向前相位闪现 9.5m、瞬间恢复 +45 护盾、自动完成当前武器战术补弹并产生落地冲击波
 */
export class SkillSystem {
  public betaEnergy = 100;
  public readonly maxBetaEnergy = 100;

  public empCooldown = 0;
  public readonly empMaxCooldown = 9.0;

  public cryoCooldown = 0;
  public readonly cryoMaxCooldown = 6.0;

  public blinkCooldown = 0;
  public readonly blinkMaxCooldown = 8.0;

  public activeCastType: SkillCastType = 'none';
  public castTimer = 0;
  public castDuration = 0.28;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpBlinkTarget = new THREE.Vector3();

  constructor(
    private enemyMgr: EnemyManager,
    private waveMgr: WaveManager,
    private projectileSys: ProjectileSystem,
    private gameFeel: GameFeel,
    private weaponMgr: WeaponManager,
    private hud: CyberHud
  ) {}

  public reset(): void {
    this.betaEnergy = this.maxBetaEnergy;
    this.empCooldown = 0;
    this.cryoCooldown = 0;
    this.blinkCooldown = 0;
    this.activeCastType = 'none';
    this.castTimer = 0;
    if (this.gameFeel.isBulletTime) {
      this.gameFeel.toggleBulletTime();
    }
  }

  public addBetaEnergy(amount: number): void {
    this.betaEnergy = Math.min(this.maxBetaEnergy, this.betaEnergy + amount);
  }

  public update(rawDelta: number): void {
    if (this.empCooldown > 0) this.empCooldown = Math.max(0, this.empCooldown - rawDelta);
    if (this.cryoCooldown > 0) this.cryoCooldown = Math.max(0, this.cryoCooldown - rawDelta);
    if (this.blinkCooldown > 0) this.blinkCooldown = Math.max(0, this.blinkCooldown - rawDelta);

    if (this.castTimer > 0) {
      this.castTimer = Math.max(0, this.castTimer - rawDelta);
      if (this.castTimer <= 0) {
        this.activeCastType = 'none';
      }
    }

    if (this.gameFeel.isBulletTime) {
      this.betaEnergy -= 22.0 * rawDelta;
      if (this.betaEnergy <= 0) {
        this.betaEnergy = 0;
        this.gameFeel.toggleBulletTime();
        this.hud.showKillBanner('TIME DILATION END', '贝塔能量耗尽 · 神经超频结束', false);
      }
    } else {
      this.betaEnergy = Math.min(this.maxBetaEnergy, this.betaEnergy + 8.5 * rawDelta);
    }
  }

  public triggerEmpBlast(
    playerPos: THREE.Vector3,
    onEnemyKilled: (e: Enemy) => void,
    onBossKilled: () => void
  ): void {
    const energyCost = 20;
    if (this.empCooldown > 0 || this.betaEnergy < energyCost) {
      sound.playEmptyMag();
      return;
    }

    this.betaEnergy -= energyCost;
    this.empCooldown = this.empMaxCooldown;
    this.activeCastType = 'emp';
    this.castDuration = 0.32;
    this.castTimer = 0.32;

    this.gameFeel.spawnEmpShockwave(playerPos);

    this.enemyMgr.enemies.forEach((e) => {
      if (e.isDead) return;
      const dist = e.mesh.position.distanceTo(playerPos);
      if (dist <= 28) {
        const empDmg = 220;
        const { isDead } = this.enemyMgr.applyDamage(
          e,
          empDmg,
          e.mesh.position,
          new THREE.Vector3(0, 1, 0),
          true
        );
        this.gameFeel.spawnDamageNumber(e.mesh.position, empDmg, true);
        if (isDead) {
          onEnemyKilled(e);
        } else {
          // 对存活目标施加 3 秒强力感电麻痹
          this.enemyMgr.stunEnemy(e, 3.0);
        }
      }
    });

    if (this.waveMgr.boss && this.waveMgr.boss.isAlive) {
      const bDist = this.waveMgr.boss.mesh.position.distanceTo(playerPos);
      if (bDist <= 32) {
        const { isDead, actualDamage } = this.waveMgr.boss.takeDamage(350, true);
        this.gameFeel.spawnDamageNumber(this.waveMgr.boss.mesh.position, actualDamage, true);
        if (isDead) onBossKilled();
        else this.waveMgr.boss.stun(0.8);
      }
    }

    this.hud.showKillBanner('EMP OVERLOAD', '电磁过载冲击 · 28m 敌军感电麻痹 3 秒!', false);
  }

  public triggerCryoOrb(playerPos: THREE.Vector3, camera: THREE.Camera): void {
    const energyCost = 15;
    if (this.cryoCooldown > 0 || this.betaEnergy < energyCost) {
      sound.playEmptyMag();
      return;
    }

    this.betaEnergy -= energyCost;
    this.cryoCooldown = this.cryoMaxCooldown;
    this.activeCastType = 'cryo';
    this.castDuration = 0.25;
    this.castTimer = 0.25;
    sound.playFreeze();

    camera.getWorldDirection(this.tmpForward);
    const spawnPos = playerPos.clone().add(new THREE.Vector3(0, 1.25, 0)).addScaledVector(this.tmpForward, 0.85);
    this.projectileSys.spawnCryoOrb(spawnPos, this.tmpForward.clone());

    this.hud.showKillBanner('❄️ CRYO CLUSTER', '极寒氮气弹发射 · 冻结目标触发 3x 碎冰暴击!', false);
  }

  public toggleBulletTime(): void {
    if (!this.gameFeel.isBulletTime && this.betaEnergy < 15) {
      sound.playEmptyMag();
      this.hud.showKillBanner('LOW BETA ENERGY', '贝塔能量不足 (需至少 15%)', false);
      return;
    }
    const active = this.gameFeel.toggleBulletTime();
    if (active) {
      sound.playBossAlert();
      this.hud.showKillBanner('HYPER REFLEX', '神经超频子弹时间激活 · +30% 射速补偿 & +25% 暴击', false);
    }
  }

  public triggerBlinkSurge(
    playerPos: THREE.Vector3,
    playerYaw: number,
    heroineRoot: THREE.Group,
    getFloorHeight: (x: number, z: number, curY: number) => number,
    resolveCollision: (pos: THREE.Vector3, radius?: number, height?: number) => void,
    restoreShield: (amount: number) => void,
    onEnemyKilled: (e: Enemy) => void
  ): void {
    const energyCost = 25;
    if (this.blinkCooldown > 0 || this.betaEnergy < energyCost) {
      sound.playEmptyMag();
      return;
    }

    this.betaEnergy -= energyCost;
    this.blinkCooldown = this.blinkMaxCooldown;
    this.activeCastType = 'blink';
    this.castDuration = 0.24;
    this.castTimer = 0.24;

    this.gameFeel.spawnGhostTrail(heroineRoot, 0x38bdf8);
    sound.playDash();

    // 沿角色朝向突进 9.5m（带掩体碰撞与地面高度贴合）
    this.tmpForward.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw)).normalize();
    this.tmpBlinkTarget.copy(playerPos);
    const steps = 6;
    const stepLen = 9.5 / steps;
    for (let s = 0; s < steps; s++) {
      this.tmpBlinkTarget.addScaledVector(this.tmpForward, stepLen);
      resolveCollision(this.tmpBlinkTarget, 0.45, 1.65);
    }
    this.tmpBlinkTarget.y = getFloorHeight(this.tmpBlinkTarget.x, this.tmpBlinkTarget.z, playerPos.y + 0.5);
    playerPos.copy(this.tmpBlinkTarget);

    this.gameFeel.spawnGhostTrail(heroineRoot, 0x22d3ee);
    this.gameFeel.spawnEmpShockwave(playerPos);
    this.gameFeel.addFovKick(5.2);

    // 瞬间充能护盾 + 战术满膛补弹
    restoreShield(45);
    this.weaponMgr.instantTacticalTopUp();

    // 落点 7m 范围冲击杀伤
    this.enemyMgr.enemies.forEach((e) => {
      if (e.isDead) return;
      if (e.mesh.position.distanceTo(playerPos) <= 7.5) {
        const { isDead } = this.enemyMgr.applyDamage(
          e,
          180,
          e.mesh.position,
          this.tmpForward,
          true
        );
        this.gameFeel.spawnDamageNumber(e.mesh.position, 180, true);
        if (isDead) onEnemyKilled(e);
      }
    });

    this.hud.showKillBanner('VALKYRIE BLINK', '瞬身充能 · +45 护盾 & 弹药即时补满!', false);
  }

  public getHudSnapshot(): SkillHudSnapshot {
    return {
      betaEnergy: this.betaEnergy,
      maxBetaEnergy: this.maxBetaEnergy,
      empCooldown: this.empCooldown,
      empMaxCooldown: this.empMaxCooldown,
      cryoCooldown: this.cryoCooldown,
      cryoMaxCooldown: this.cryoMaxCooldown,
      blinkCooldown: this.blinkCooldown,
      blinkMaxCooldown: this.blinkMaxCooldown,
      bulletTimeActive: this.gameFeel.isBulletTime,
    };
  }
}
