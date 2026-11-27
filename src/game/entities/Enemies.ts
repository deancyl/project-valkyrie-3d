import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';
import { Stance } from '../world/CyberArena';
import { FactionId, HitZone, TacticalHumanoidRig } from './TacticalHumanoidRig';

export type EnemyType = 'rusher' | 'soldier' | 'shield_mech';
export type AlertState = 'unaware' | 'alert' | 'combat';

export interface PerceptionContext {
  stance: Stance;
  concealment: number;
  eyeHeight: number;
}

export interface Enemy {
  id: number;
  type: EnemyType;
  mesh: THREE.Group;
  rig: TacticalHumanoidRig;
  hp: number;
  maxHp: number;
  speed: number;
  attackRange: number;
  attackCooldown: number;
  attackTimer: number;
  strafeSign: number;
  isDead: boolean;
  hitFlinchTimer: number;
  shootRecoilTimer: number;
  frozenTimer: number;
  stunTimer: number;
  flashTimer: number;
  colliderRadius: number;
  height: number;
  scoreValue: number;
  creditsValue: number;
  alertState: AlertState;
  awareness: number;
  lastKnownPos: THREE.Vector3;
  lostSightTimer: number;
  searchTimer: number;
  patrolCenter: THREE.Vector3;
  patrolTarget: THREE.Vector3;
  patrolWaitTimer: number;
}

interface DyingCorpse {
  rig: TacticalHumanoidRig;
  timer: number;
  duration: number;
}

export class EnemyManager {
  public enemies: Enemy[] = [];
  private dyingCorpses: DyingCorpse[] = [];
  private nextId = 1;
  public scene: THREE.Scene;

  private getGroundHeight: (x: number, z: number) => number = () => 0;
  private resolveCollision: ((pos: THREE.Vector3, radius?: number, height?: number) => void) | null = null;
  private checkBlocked: ((pos: THREE.Vector3, radius: number, height: number) => boolean) | null = null;
  private checkLineOfSight: ((from: THREE.Vector3, to: THREE.Vector3) => boolean) | null = null;
  private onEnemyFire: ((from: THREE.Vector3, to: THREE.Vector3) => void) | null = null;

  // 复用的计算向量 (消除 update 每帧 GC)
  private readonly tmpToPlayer = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly tmpMoveDir = new THREE.Vector3();
  private readonly tmpStrafeDir = new THREE.Vector3();
  private readonly tmpEnemyForward = new THREE.Vector3();
  private readonly tmpMuzzlePos = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpEyePos = new THREE.Vector3();
  private readonly tmpPlayerTarget = new THREE.Vector3();
  private readonly tmpProbePos = new THREE.Vector3();
  private readonly tmpCandDir = new THREE.Vector3();

  private readonly sharedStunRingGeo = new THREE.TorusGeometry(0.65, 0.032, 6, 16);
  private readonly sharedStunRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
  });
  private readonly sharedCrystalGeo = new THREE.OctahedronGeometry(0.95, 0);
  private readonly sharedCrystalMat = new THREE.MeshBasicMaterial({
    color: 0xa5f3fc,
    transparent: true,
    opacity: 0.58,
    wireframe: true,
  });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public setGroundHeightFn(fn: (x: number, z: number) => number): void {
    this.getGroundHeight = fn;
  }

  public setResolveCollisionFn(fn: (pos: THREE.Vector3, radius?: number, height?: number) => void): void {
    this.resolveCollision = fn;
  }

  public setBlockedCheckFn(fn: (pos: THREE.Vector3, radius: number, height: number) => boolean): void {
    this.checkBlocked = fn;
  }

  public setLineOfSightFn(fn: (from: THREE.Vector3, to: THREE.Vector3) => boolean): void {
    this.checkLineOfSight = fn;
  }

  public setOnEnemyFireFn(fn: (from: THREE.Vector3, to: THREE.Vector3) => void): void {
    this.onEnemyFire = fn;
  }

  public clearAll(): void {
    for (const e of this.enemies) {
      this.scene.remove(e.mesh);
    }
    this.enemies = [];
    for (const c of this.dyingCorpses) {
      this.scene.remove(c.rig.root);
    }
    this.dyingCorpses = [];
  }

  private createBasePerception(pos: THREE.Vector3): Pick<
    Enemy,
    | 'alertState'
    | 'awareness'
    | 'lastKnownPos'
    | 'lostSightTimer'
    | 'searchTimer'
    | 'patrolCenter'
    | 'patrolTarget'
    | 'patrolWaitTimer'
  > {
    const center = pos.clone();
    return {
      alertState: 'unaware',
      awareness: 0,
      lastKnownPos: pos.clone(),
      lostSightTimer: 0,
      searchTimer: 0,
      patrolCenter: center,
      patrolTarget: new THREE.Vector3(
        THREE.MathUtils.clamp(center.x + (Math.random() - 0.5) * 8, -46, 46),
        center.y,
        THREE.MathUtils.clamp(center.z + (Math.random() - 0.5) * 8, -46, 46)
      ),
      patrolWaitTimer: 0.8 + Math.random() * 1.4,
    };
  }

  private placeOnGround(group: THREE.Group, pos: THREE.Vector3, radius: number, height: number): void {
    const gy = this.getGroundHeight(pos.x, pos.z);
    group.position.set(pos.x, gy, pos.z);
    if (this.resolveCollision) {
      this.resolveCollision(group.position, radius, height);
    }
    group.position.y = this.getGroundHeight(group.position.x, group.position.z);
    group.lookAt(0, group.position.y, 0);
  }

  /**
   * 高速轻甲冲锋兵（替代原漂浮无人机槽位，110 HP · 6.2 m/s · SMG 短点压制）
   */
  public spawnRusher(pos: THREE.Vector3, faction?: FactionId): Enemy {
    const rig = new TacticalHumanoidRig('rusher', faction);
    const radius = 0.55;
    const height = 1.75;
    this.placeOnGround(rig.root, pos, radius, height);
    this.scene.add(rig.root);

    const enemy: Enemy = {
      id: this.nextId++,
      type: 'rusher',
      mesh: rig.root,
      rig,
      hp: 110,
      maxHp: 110,
      speed: 6.2,
      attackRange: 12.0,
      attackCooldown: 0.28,
      attackTimer: 0.1 + Math.random() * 0.2,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      isDead: false,
      hitFlinchTimer: 0,
      shootRecoilTimer: 0,
      frozenTimer: 0,
      stunTimer: 0,
      flashTimer: 0,
      colliderRadius: radius,
      height,
      scoreValue: 175,
      creditsValue: 25,
      ...this.createBasePerception(rig.root.position),
    };

    this.enemies.push(enemy);
    return enemy;
  }

  /**
   * @deprecated 历史兼容别名，内部统一转发为地面高速突击兵 spawnRusher
   */
  public spawnDrone(pos: THREE.Vector3, faction?: FactionId): Enemy {
    return this.spawnRusher(pos, faction);
  }

  /**
   * 常规战术步枪兵（180 HP · PASGT/FAST头盔+NVG+突击步枪）
   */
  public spawnSoldier(pos: THREE.Vector3, faction?: FactionId): Enemy {
    const rig = new TacticalHumanoidRig('soldier', faction);
    const radius = 0.6;
    const height = 1.8;
    this.placeOnGround(rig.root, pos, radius, height);
    this.scene.add(rig.root);

    const enemy: Enemy = {
      id: this.nextId++,
      type: 'soldier',
      mesh: rig.root,
      rig,
      hp: 180,
      maxHp: 180,
      speed: 3.9,
      attackRange: 19.0,
      attackCooldown: 1.7,
      attackTimer: 0.6 + Math.random() * 0.8,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      isDead: false,
      hitFlinchTimer: 0,
      shootRecoilTimer: 0,
      frozenTimer: 0,
      stunTimer: 0,
      flashTimer: 0,
      colliderRadius: radius,
      height,
      scoreValue: 280,
      creditsValue: 35,
      ...this.createBasePerception(rig.root.position),
    };

    this.enemies.push(enemy);
    return enemy;
  }

  /**
   * 防爆特勤盾兵（520 HP · 左手防爆钢盾 + 右手冲锋手枪 + 背部散热罐弱点）
   */
  public spawnShieldMech(pos: THREE.Vector3, faction?: FactionId): Enemy {
    const rig = new TacticalHumanoidRig('shield_mech', faction);
    const radius = 0.78;
    const height = 1.95;
    this.placeOnGround(rig.root, pos, radius, height);
    this.scene.add(rig.root);

    const enemy: Enemy = {
      id: this.nextId++,
      type: 'shield_mech',
      mesh: rig.root,
      rig,
      hp: 520,
      maxHp: 520,
      speed: 2.3,
      attackRange: 14.0,
      attackCooldown: 1.35,
      attackTimer: 0.9,
      strafeSign: 1,
      isDead: false,
      hitFlinchTimer: 0,
      shootRecoilTimer: 0,
      frozenTimer: 0,
      stunTimer: 0,
      flashTimer: 0,
      colliderRadius: radius,
      height,
      scoreValue: 550,
      creditsValue: 80,
      ...this.createBasePerception(rig.root.position),
    };

    this.enemies.push(enemy);
    return enemy;
  }

  /**
   * 声响刺激（开枪 / 近距疾跑）：将范围内敌军吸引至发声点，但不透视后续实时坐标
   */
  public notifySound(sourcePos: THREE.Vector3, radius: number): void {
    const rSq = radius * radius;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.isDead || e.frozenTimer > 0 || e.stunTimer > 0) continue;
      const dx = e.mesh.position.x - sourcePos.x;
      const dz = e.mesh.position.z - sourcePos.z;
      if (dx * dx + dz * dz > rSq) continue;

      if (e.alertState === 'unaware') {
        e.alertState = 'alert';
        e.awareness = Math.max(e.awareness, 0.45);
        e.lastKnownPos.copy(sourcePos);
        e.searchTimer = 6.0;
      } else if (e.alertState === 'alert') {
        e.lastKnownPos.copy(sourcePos);
        e.searchTimer = Math.max(e.searchTimer, 5.5);
      }
    }
  }

  public getGlobalStealthState(): 'hidden' | 'searching' | 'combat' {
    let hasAlert = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.isDead) continue;
      if (e.alertState === 'combat') return 'combat';
      if (e.alertState === 'alert') hasAlert = true;
    }
    return hasAlert ? 'searching' : 'hidden';
  }

  public applyDamage(
    enemy: Enemy,
    damage: number,
    hitPoint: THREE.Vector3,
    hitDir: THREE.Vector3,
    isExplosive = false,
    hitZone?: HitZone
  ): { isDead: boolean; actualDamage: number; isHeadshot: boolean; isIceShatter: boolean; blockedByShield: boolean } {
    if (enemy.isDead) {
      return { isDead: true, actualDamage: 0, isHeadshot: false, isIceShatter: false, blockedByShield: false };
    }

    let actualDamage = damage;
    let isIceShatter = false;
    let blockedByShield = false;
    const isHeadshot =
      hitZone === 'head' || (hitZone === undefined && hitPoint.y > enemy.mesh.position.y + 1.38 * enemy.rig.preset.scale);

    if (enemy.frozenTimer > 0) {
      isIceShatter = true;
      actualDamage = Math.floor(actualDamage * 3.0);
      enemy.frozenTimer = 0;
      sound.playIceShatter();
      const crystal = enemy.mesh.getObjectByName('frozen_crystal');
      if (crystal) enemy.mesh.remove(crystal);
    }

    if (enemy.type === 'shield_mech' && !isExplosive) {
      if (hitZone === 'shield') {
        blockedByShield = true;
        actualDamage = Math.max(1, Math.floor(actualDamage * 0.12));
      } else if (hitZone === undefined) {
        this.tmpEnemyForward.set(0, 0, 1).applyQuaternion(enemy.mesh.quaternion);
        const dot = hitDir.dot(this.tmpEnemyForward);
        if (dot < -0.2) {
          blockedByShield = true;
          actualDamage = Math.max(1, Math.floor(actualDamage * 0.12));
        }
      }
    }

    enemy.hp -= actualDamage;
    enemy.hitFlinchTimer = blockedByShield ? 0.06 : 0.16;

    // 遭暗算受击时立刻进入警戒搜寻（若直接看到玩家会在下帧转为 combat）
    if (enemy.alertState === 'unaware') {
      enemy.alertState = 'alert';
      enemy.awareness = 0.72;
      enemy.searchTimer = 6.0;
      enemy.lastKnownPos.set(
        THREE.MathUtils.clamp(enemy.mesh.position.x - hitDir.x * 12, -48, 48),
        enemy.mesh.position.y,
        THREE.MathUtils.clamp(enemy.mesh.position.z - hitDir.z * 12, -48, 48)
      );
    }

    const pushDist = blockedByShield ? 0.08 : isHeadshot ? 0.3 : 0.16;
    enemy.mesh.position.x += hitDir.x * pushDist;
    enemy.mesh.position.z += hitDir.z * pushDist;
    if (this.resolveCollision) {
      this.resolveCollision(enemy.mesh.position, enemy.colliderRadius, enemy.height);
    }
    enemy.mesh.position.y = this.getGroundHeight(enemy.mesh.position.x, enemy.mesh.position.z);

    if (enemy.hp <= 0 && !enemy.isDead) {
      enemy.isDead = true;
      sound.playExplosion();

      // 清理冻结/麻痹视觉附加物，并禁用尸体全部射线检测避免阻挡后续子弹
      const crystal = enemy.mesh.getObjectByName('frozen_crystal');
      if (crystal) enemy.mesh.remove(crystal);
      const stunRing = enemy.mesh.getObjectByName('emp_stun_ring');
      if (stunRing) enemy.mesh.remove(stunRing);
      enemy.mesh.traverse((child) => {
        child.raycast = () => {};
      });

      this.dyingCorpses.push({ rig: enemy.rig, timer: 0, duration: 0.6 });
      return { isDead: true, actualDamage, isHeadshot, isIceShatter, blockedByShield };
    }

    return { isDead: false, actualDamage, isHeadshot, isIceShatter, blockedByShield };
  }

  public stunEnemy(enemy: Enemy, duration = 3.0): void {
    if (enemy.isDead) return;
    enemy.stunTimer = Math.max(enemy.stunTimer, duration);

    if (!enemy.mesh.getObjectByName('emp_stun_ring')) {
      const ring = new THREE.Mesh(this.sharedStunRingGeo, this.sharedStunRingMat);
      ring.name = 'emp_stun_ring';
      ring.scale.setScalar(enemy.colliderRadius * 1.45);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = enemy.height * 0.72;
      enemy.mesh.add(ring);
    }
  }

  public freezeEnemy(enemy: Enemy, duration = 3.5): void {
    if (enemy.isDead) return;
    enemy.frozenTimer = duration;

    if (!enemy.mesh.getObjectByName('frozen_crystal')) {
      const crystal = new THREE.Mesh(this.sharedCrystalGeo, this.sharedCrystalMat);
      crystal.name = 'frozen_crystal';
      crystal.scale.setScalar(enemy.colliderRadius * 1.35);
      crystal.position.y = enemy.height * 0.5;
      enemy.mesh.add(crystal);
    }
  }

  /**
   * 朝目标点移动并在前方被掩体阻挡时执行 ±50° 双侧绕障探索，避免敌兵死顶集装箱
   */
  private moveWithAvoidance(e: Enemy, desiredDirX: number, desiredDirZ: number, stepDist: number): void {
    if (!this.checkBlocked) {
      e.mesh.position.x += desiredDirX * stepDist;
      e.mesh.position.z += desiredDirZ * stepDist;
      return;
    }

    const probeDist = Math.max(0.95, stepDist + e.colliderRadius * 0.6);
    const tryMove = (dx: number, dz: number): boolean => {
      this.tmpProbePos.set(
        e.mesh.position.x + dx * probeDist,
        e.mesh.position.y,
        e.mesh.position.z + dz * probeDist
      );
      if (!this.checkBlocked!(this.tmpProbePos, e.colliderRadius, e.height)) {
        e.mesh.position.x += dx * stepDist;
        e.mesh.position.z += dz * stepDist;
        return true;
      }
      return false;
    };

    if (tryMove(desiredDirX, desiredDirZ)) return;

    const angles = [e.strafeSign * 0.88, -e.strafeSign * 0.88, e.strafeSign * 1.4];
    for (let a = 0; a < angles.length; a++) {
      const cos = Math.cos(angles[a]);
      const sin = Math.sin(angles[a]);
      this.tmpCandDir.set(desiredDirX * cos - desiredDirZ * sin, 0, desiredDirX * sin + desiredDirZ * cos);
      if (tryMove(this.tmpCandDir.x, this.tmpCandDir.z)) {
        if (a === 1) e.strafeSign *= -1;
        return;
      }
    }
  }

  private evaluateSight(
    e: Enemy,
    playerPos: THREE.Vector3,
    perception: PerceptionContext
  ): { canSee: boolean; horizDist: number } {
    this.tmpToPlayer.subVectors(playerPos, e.mesh.position);
    const horizDist = Math.hypot(this.tmpToPlayer.x, this.tmpToPlayer.z);

    const stanceDist = perception.stance === 'prone' ? 14.0 : perception.stance === 'crouch' ? 24.0 : 38.0;
    const concealScale = 1.0 - THREE.MathUtils.clamp(perception.concealment, 0, 0.85) * 0.65;
    const effectiveMaxDist = Math.max(6.0, stanceDist * concealScale);

    if (horizDist > effectiveMaxDist) {
      return { canSee: false, horizDist };
    }

    // 视锥检测：巡逻与警戒 65° 半角，交火状态下放宽到 110° 半角
    if (horizDist > 1e-3) {
      this.tmpEnemyForward.set(0, 0, 1).applyQuaternion(e.mesh.quaternion);
      this.tmpEnemyForward.y = 0;
      if (this.tmpEnemyForward.lengthSq() > 1e-5) {
        this.tmpEnemyForward.normalize();
        const dot =
          (this.tmpToPlayer.x * this.tmpEnemyForward.x + this.tmpToPlayer.z * this.tmpEnemyForward.z) / horizDist;
        const minDot = e.alertState === 'combat' ? -0.34 : 0.42;
        if (dot < minDot && horizDist > 3.0) {
          return { canSee: false, horizDist };
        }
      }
    }

    if (this.checkLineOfSight) {
      this.tmpEyePos.set(e.mesh.position.x, e.mesh.position.y + e.height * 0.84, e.mesh.position.z);
      this.tmpPlayerTarget.set(playerPos.x, playerPos.y + perception.eyeHeight * 0.78, playerPos.z);
      if (!this.checkLineOfSight(this.tmpEyePos, this.tmpPlayerTarget)) {
        return { canSee: false, horizDist };
      }
    }

    return { canSee: true, horizDist };
  }

  private fireFromMuzzle(
    e: Enemy,
    playerPos: THREE.Vector3,
    perception: PerceptionContext,
    dmg: number,
    spreadRadius: number,
    baseAccuracy: number,
    onPlayerDamage: (damage: number, attackerPos?: THREE.Vector3) => void
  ): void {
    e.shootRecoilTimer = 0.14;
    if (this.onEnemyFire) {
      e.mesh.updateMatrixWorld(true);
      e.rig.muzzleSocket.getWorldPosition(this.tmpMuzzlePos);
      this.tmpTargetPos.set(
        playerPos.x + (Math.random() - 0.5) * spreadRadius,
        playerPos.y + perception.eyeHeight * 0.8 + (Math.random() - 0.5) * 0.35,
        playerPos.z + (Math.random() - 0.5) * spreadRadius
      );
      this.onEnemyFire(this.tmpMuzzlePos, this.tmpTargetPos);
    }

    const dist = Math.hypot(playerPos.x - e.mesh.position.x, playerPos.z - e.mesh.position.z);
    const stanceAccuracyPenalty = perception.stance === 'prone' ? 0.58 : perception.stance === 'crouch' ? 0.78 : 1.0;
    const hitChance = Math.max(0.16, (baseAccuracy - dist * 0.025) * stanceAccuracyPenalty);
    if (Math.random() < hitChance) {
      onPlayerDamage(dmg, e.mesh.position);
    }
  }

  public update(
    delta: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (damage: number, attackerPos?: THREE.Vector3) => void,
    perception: PerceptionContext = { stance: 'stand', concealment: 0, eyeHeight: 1.48 }
  ): void {
    const nowSec = performance.now() * 0.006;

    // 更新独立阵亡倒地尸体池（0.6s 倒地过渡完成后安全移出场景）
    for (let i = this.dyingCorpses.length - 1; i >= 0; i--) {
      const c = this.dyingCorpses[i];
      c.timer += delta;
      c.rig.updateDying(c.timer / c.duration);
      if (c.timer >= c.duration) {
        this.scene.remove(c.rig.root);
        this.dyingCorpses.splice(i, 1);
      }
    }

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.isDead) {
        this.enemies.splice(i, 1);
        continue;
      }

      if (e.hitFlinchTimer > 0) e.hitFlinchTimer = Math.max(0, e.hitFlinchTimer - delta);
      if (e.shootRecoilTimer > 0) e.shootRecoilTimer = Math.max(0, e.shootRecoilTimer - delta);

      const prevX = e.mesh.position.x;
      const prevZ = e.mesh.position.z;

      if (e.frozenTimer > 0) {
        e.frozenTimer -= delta;
        if (e.frozenTimer <= 0) {
          const crystal = e.mesh.getObjectByName('frozen_crystal');
          if (crystal) e.mesh.remove(crystal);
        }
        e.rig.updateAnimation(delta, {
          alertState: e.alertState,
          moveSpeed: 0,
          isStunned: false,
          isFrozen: true,
          hitFlinchProgress: e.hitFlinchTimer / 0.16,
          shootRecoil: 0,
        });
        continue;
      }

      if (e.stunTimer > 0) {
        e.stunTimer -= delta;
        const stunRing = e.mesh.getObjectByName('emp_stun_ring');
        if (stunRing) {
          stunRing.rotation.z += delta * 10;
          stunRing.position.y = e.height * 0.68 + Math.sin(nowSec * 4) * 0.08;
          if (e.stunTimer <= 0) e.mesh.remove(stunRing);
        }
        e.rig.updateAnimation(delta, {
          alertState: e.alertState,
          moveSpeed: 0,
          isStunned: true,
          isFrozen: false,
          hitFlinchProgress: e.hitFlinchTimer / 0.16,
          shootRecoil: 0,
        });
        continue;
      }

      const { canSee, horizDist } = this.evaluateSight(e, playerPos, perception);

      // 感知三态机流转
      if (e.alertState === 'unaware') {
        if (canSee) {
          const gainRate = horizDist < 7.0 ? 5.0 : THREE.MathUtils.clamp(2.2 - horizDist * 0.04, 0.55, 2.5);
          e.awareness = Math.min(1.0, e.awareness + delta * gainRate);
          e.lastKnownPos.copy(playerPos);
          if (e.awareness >= 1.0) {
            e.alertState = 'combat';
            e.lostSightTimer = 0;
          }
        } else {
          e.awareness = Math.max(0, e.awareness - delta * 0.35);
        }
      } else if (e.alertState === 'alert') {
        if (canSee) {
          const gainRate = horizDist < 10.0 ? 6.0 : 2.6;
          e.awareness = Math.min(1.0, e.awareness + delta * gainRate);
          e.lastKnownPos.copy(playerPos);
          if (e.awareness >= 1.0) {
            e.alertState = 'combat';
            e.lostSightTimer = 0;
          }
        } else {
          e.searchTimer -= delta;
          if (e.searchTimer <= 0) {
            e.alertState = 'unaware';
            e.awareness = 0;
          }
        }
      } else {
        if (canSee) {
          e.lastKnownPos.copy(playerPos);
          e.lostSightTimer = 0;
          e.awareness = 1.0;
        } else {
          e.lostSightTimer += delta;
          if (e.lostSightTimer >= 2.2) {
            e.alertState = 'alert';
            e.searchTimer = 5.5;
            e.awareness = 0.65;
          }
        }
      }

      // === 1. 巡逻阶段 ===
      if (e.alertState === 'unaware') {
        const dx = e.patrolTarget.x - e.mesh.position.x;
        const dz = e.patrolTarget.z - e.mesh.position.z;
        const pDist = Math.hypot(dx, dz);
        if (pDist < 1.2) {
          e.patrolWaitTimer -= delta;
          if (e.patrolWaitTimer <= 0) {
            e.patrolWaitTimer = 1.2 + Math.random() * 1.8;
            const ang = Math.random() * Math.PI * 2;
            const rad = 4.0 + Math.random() * 5.0;
            e.patrolTarget.set(
              THREE.MathUtils.clamp(e.patrolCenter.x + Math.cos(ang) * rad, -46, 46),
              e.mesh.position.y,
              THREE.MathUtils.clamp(e.patrolCenter.z + Math.sin(ang) * rad, -46, 46)
            );
          }
        } else {
          this.tmpLookTarget.set(e.patrolTarget.x, e.mesh.position.y, e.patrolTarget.z);
          e.mesh.lookAt(this.tmpLookTarget);
          this.moveWithAvoidance(e, dx / pDist, dz / pDist, e.speed * 0.45 * delta);
        }

        if (this.resolveCollision) this.resolveCollision(e.mesh.position, e.colliderRadius, e.height);
        e.mesh.position.y = this.getGroundHeight(e.mesh.position.x, e.mesh.position.z);

        const actualSpeed = delta > 1e-4 ? Math.hypot(e.mesh.position.x - prevX, e.mesh.position.z - prevZ) / delta : 0;
        e.rig.updateAnimation(delta, {
          alertState: 'unaware',
          moveSpeed: actualSpeed,
          isStunned: false,
          isFrozen: false,
          hitFlinchProgress: e.hitFlinchTimer / 0.16,
          shootRecoil: e.shootRecoilTimer / 0.14,
        });
        continue;
      }

      // === 2. 警戒搜寻阶段 ===
      if (e.alertState === 'alert') {
        const dx = e.lastKnownPos.x - e.mesh.position.x;
        const dz = e.lastKnownPos.z - e.mesh.position.z;
        const sDist = Math.hypot(dx, dz);
        if (sDist > 1.8) {
          this.tmpLookTarget.set(e.lastKnownPos.x, e.mesh.position.y, e.lastKnownPos.z);
          e.mesh.lookAt(this.tmpLookTarget);
          this.moveWithAvoidance(e, dx / sDist, dz / sDist, e.speed * 0.8 * delta);
        } else {
          e.mesh.rotation.y += Math.sin(nowSec * 0.45 + e.id) * delta * 1.4;
        }

        if (this.resolveCollision) this.resolveCollision(e.mesh.position, e.colliderRadius, e.height);
        e.mesh.position.y = this.getGroundHeight(e.mesh.position.x, e.mesh.position.z);

        const actualSpeed = delta > 1e-4 ? Math.hypot(e.mesh.position.x - prevX, e.mesh.position.z - prevZ) / delta : 0;
        e.rig.updateAnimation(delta, {
          alertState: 'alert',
          moveSpeed: actualSpeed,
          isStunned: false,
          isFrozen: false,
          hitFlinchProgress: e.hitFlinchTimer / 0.16,
          shootRecoil: e.shootRecoilTimer / 0.14,
        });
        continue;
      }

      // === 3. 交火阶段 ===
      const targetPos = canSee ? playerPos : e.lastKnownPos;
      this.tmpToPlayer.subVectors(targetPos, e.mesh.position);
      const moveDist = Math.hypot(this.tmpToPlayer.x, this.tmpToPlayer.z);
      this.tmpLookTarget.set(targetPos.x, e.mesh.position.y, targetPos.z);
      e.mesh.lookAt(this.tmpLookTarget);

      if (moveDist > 1e-4) {
        this.tmpMoveDir.set(this.tmpToPlayer.x / moveDist, 0, this.tmpToPlayer.z / moveDist);
      } else {
        this.tmpMoveDir.set(0, 0, 1);
      }

      e.attackTimer += delta;

      switch (e.type) {
        case 'rusher': {
          // 高速绕障突近至 4.5~12m 区间用 SMG 快速压制
          if (!canSee || horizDist > 6.5) {
            const zigX = this.tmpMoveDir.x * 0.85 - this.tmpMoveDir.z * e.strafeSign * 0.35;
            const zigZ = this.tmpMoveDir.z * 0.85 + this.tmpMoveDir.x * e.strafeSign * 0.35;
            this.moveWithAvoidance(e, zigX, zigZ, e.speed * delta);
          } else {
            if (Math.random() < delta * 0.9) e.strafeSign *= -1;
            this.tmpStrafeDir.set(-this.tmpMoveDir.z * e.strafeSign, 0, this.tmpMoveDir.x * e.strafeSign);
            this.moveWithAvoidance(e, this.tmpStrafeDir.x, this.tmpStrafeDir.z, e.speed * 0.78 * delta);
          }

          if (this.resolveCollision) this.resolveCollision(e.mesh.position, e.colliderRadius, e.height);
          e.mesh.position.y = this.getGroundHeight(e.mesh.position.x, e.mesh.position.z);

          if (canSee && e.attackTimer >= e.attackCooldown && horizDist <= e.attackRange + 2) {
            e.attackTimer = 0;
            this.fireFromMuzzle(e, playerPos, perception, 8, 1.15, 0.72, onPlayerDamage);
          }
          break;
        }

        case 'soldier': {
          if (!canSee) {
            if (Math.random() < delta * 0.6) e.strafeSign *= -1;
            const flx = this.tmpMoveDir.x * 0.65 - this.tmpMoveDir.z * e.strafeSign * 0.76;
            const flz = this.tmpMoveDir.z * 0.65 + this.tmpMoveDir.x * e.strafeSign * 0.76;
            this.moveWithAvoidance(e, flx, flz, e.speed * delta);
          } else if (horizDist > e.attackRange) {
            this.moveWithAvoidance(e, this.tmpMoveDir.x, this.tmpMoveDir.z, e.speed * delta);
          } else if (horizDist < 7.5 && horizDist > 0.2) {
            this.moveWithAvoidance(e, -this.tmpMoveDir.x, -this.tmpMoveDir.z, e.speed * delta * 0.72);
          } else {
            if (Math.random() < delta * 0.4) e.strafeSign *= -1;
            this.tmpStrafeDir.set(-this.tmpMoveDir.z * e.strafeSign, 0, this.tmpMoveDir.x * e.strafeSign);
            this.moveWithAvoidance(e, this.tmpStrafeDir.x, this.tmpStrafeDir.z, e.speed * delta * 0.65);
          }

          if (this.resolveCollision) this.resolveCollision(e.mesh.position, e.colliderRadius, e.height);
          e.mesh.position.y = this.getGroundHeight(e.mesh.position.x, e.mesh.position.z);

          if (canSee && e.attackTimer >= e.attackCooldown && horizDist <= e.attackRange + 5) {
            e.attackTimer = 0;
            this.fireFromMuzzle(e, playerPos, perception, 14, 0.85, 0.78, onPlayerDamage);
          }
          break;
        }

        case 'shield_mech': {
          // 举盾稳步逼近，3m 内触发强力盾击，14m 内右侧冲锋手枪低频探射
          if (!canSee || horizDist > 3.2) {
            this.moveWithAvoidance(e, this.tmpMoveDir.x, this.tmpMoveDir.z, e.speed * delta);
          }

          if (this.resolveCollision) this.resolveCollision(e.mesh.position, e.colliderRadius, e.height);
          e.mesh.position.y = this.getGroundHeight(e.mesh.position.x, e.mesh.position.z);

          if (canSee && e.attackTimer >= e.attackCooldown) {
            if (horizDist <= 3.0) {
              e.attackTimer = 0;
              e.shootRecoilTimer = 0.2;
              onPlayerDamage(38, e.mesh.position);
            } else if (horizDist <= e.attackRange) {
              e.attackTimer = 0;
              this.fireFromMuzzle(e, playerPos, perception, 10, 1.0, 0.74, onPlayerDamage);
            }
          }
          break;
        }
      }

      const actualSpeed = delta > 1e-4 ? Math.hypot(e.mesh.position.x - prevX, e.mesh.position.z - prevZ) / delta : 0;
      e.rig.updateAnimation(delta, {
        alertState: 'combat',
        moveSpeed: actualSpeed,
        isStunned: false,
        isFrozen: false,
        hitFlinchProgress: e.hitFlinchTimer / 0.16,
        shootRecoil: e.shootRecoilTimer / 0.14,
      });
    }
  }
}
