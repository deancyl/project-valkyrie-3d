import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';
import { HitZone, TacticalHumanoidRig } from './TacticalHumanoidRig';

export interface GroundDangerZone {
  mesh: THREE.Mesh;
  timer: number;
  duration: number;
  radius: number;
  pos: THREE.Vector3;
  mortarMesh?: THREE.Mesh;
  mortarStart?: THREE.Vector3;
}

/**
 * 第 5 / 10 波地面重装防爆机枪首领（Juggernaut Boss）
 * - 1.32× 重甲人形骨架 + M134 六管转轮机枪 + 右肩三联装迫击炮
 * - 地面绕障推进 + LOS 机枪 5 连发压制 + 高抛迫击红圈轰炸
 * - Phase 2/3 自动展开散热鳍片并切换过载红光；抗控机制：Cryo 50%强减速 + EMP 0.8s 震荡
 */
export class BossMech {
  public mesh: THREE.Group;
  public rig: TacticalHumanoidRig;
  public hp = 2600;
  public maxHp = 2600;
  public isAlive = true;
  public phase = 1;
  public scene: THREE.Scene;

  public readonly colliderRadius = 0.95;
  public readonly height = 2.35;
  public readonly speed = 2.4;

  private getGroundHeight: (x: number, z: number) => number = () => 0;
  private resolveCollision: ((pos: THREE.Vector3, radius?: number, height?: number) => void) | null = null;
  private checkBlocked: ((pos: THREE.Vector3, radius: number, height: number) => boolean) | null = null;
  private checkLineOfSight: ((from: THREE.Vector3, to: THREE.Vector3) => boolean) | null = null;
  private onEnemyFire: ((from: THREE.Vector3, to: THREE.Vector3) => void) | null = null;

  private attackTimer = 1.5;
  private minigunCycleTimer = 0.8;
  private burstRemaining = 0;
  private burstIntervalTimer = 0;
  private strafeSign = 1;

  public frozenTimer = 0;
  public stunTimer = 0;
  private hitFlinchTimer = 0;
  private shootRecoilTimer = 0;
  private mortarLiftTimer = 0;
  private dyingTimer = -1;
  private dyingDone = false;

  public dangerZones: GroundDangerZone[] = [];

  private readonly tmpTargetLook = new THREE.Vector3();
  private readonly tmpBlastEye = new THREE.Vector3();
  private readonly tmpPlayerCenter = new THREE.Vector3();
  private readonly tmpSkyAbove = new THREE.Vector3();
  private readonly tmpToPlayer = new THREE.Vector3();
  private readonly tmpMoveDir = new THREE.Vector3();
  private readonly tmpProbePos = new THREE.Vector3();
  private readonly tmpCandDir = new THREE.Vector3();
  private readonly tmpEyePos = new THREE.Vector3();
  private readonly tmpMuzzlePos = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpMortarOrigin = new THREE.Vector3();

  private readonly sharedRingGeo = new THREE.RingGeometry(0.5, 3.2, 24);
  private readonly sharedMortarShellGeo = new THREE.SphereGeometry(0.16, 8, 8);
  private readonly sharedMortarShellMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  private readonly sharedCrystalGeo = new THREE.OctahedronGeometry(1.35, 0);
  private readonly sharedCrystalMat = new THREE.MeshBasicMaterial({
    color: 0xa5f3fc,
    transparent: true,
    opacity: 0.48,
    wireframe: true,
  });

  constructor(scene: THREE.Scene, groundHeightFn?: (x: number, z: number) => number) {
    this.scene = scene;
    if (groundHeightFn) this.getGroundHeight = groundHeightFn;
    this.sharedRingGeo.rotateX(-Math.PI / 2);

    this.rig = new TacticalHumanoidRig('boss', 'farcry_cult');
    this.mesh = this.rig.root;
    this.mesh.name = 'boss_dreadnought';

    const gy = this.getGroundHeight(0, -28);
    this.mesh.position.set(0, gy, -28);
    this.mesh.lookAt(0, gy, 0);
    this.scene.add(this.mesh);
  }

  public setGroundHeightFn(fn: (x: number, z: number) => number): void {
    this.getGroundHeight = fn;
    if (this.isAlive) {
      this.mesh.position.y = this.getGroundHeight(this.mesh.position.x, this.mesh.position.z);
    }
  }

  public setResolveCollisionFn(fn: (pos: THREE.Vector3, radius?: number, height?: number) => void): void {
    this.resolveCollision = fn;
    if (this.isAlive) {
      this.resolveCollision(this.mesh.position, this.colliderRadius, this.height);
      this.mesh.position.y = this.getGroundHeight(this.mesh.position.x, this.mesh.position.z);
    }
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

  public freeze(duration = 4.5): void {
    if (!this.isAlive) return;
    this.frozenTimer = Math.max(this.frozenTimer, duration);
    if (!this.mesh.getObjectByName('boss_frost_crystal')) {
      const crystal = new THREE.Mesh(this.sharedCrystalGeo, this.sharedCrystalMat);
      crystal.name = 'boss_frost_crystal';
      crystal.position.y = 1.0;
      this.mesh.add(crystal);
    }
  }

  public stun(duration = 0.8): void {
    if (!this.isAlive) return;
    this.stunTimer = Math.max(this.stunTimer, Math.min(duration, 1.0));
  }

  public cleanup(): void {
    this.scene.remove(this.mesh);
    for (const z of this.dangerZones) {
      this.scene.remove(z.mesh);
      (z.mesh.material as THREE.Material).dispose();
      if (z.mortarMesh) this.scene.remove(z.mortarMesh);
    }
    this.dangerZones.length = 0;
  }

  public takeDamage(
    damage: number,
    hitZoneOrCrit: HitZone | boolean = false
  ): { isDead: boolean; actualDamage: number; isWeakpointCrit: boolean; isIceShatter: boolean } {
    if (!this.isAlive) return { isDead: true, actualDamage: 0, isWeakpointCrit: false, isIceShatter: false };

    let mult = 1.0;
    let isWeakpointCrit = false;
    if (hitZoneOrCrit === true || hitZoneOrCrit === 'weakpoint') {
      mult = 1.8;
      isWeakpointCrit = true;
    } else if (hitZoneOrCrit === 'head') {
      mult = 1.65;
      isWeakpointCrit = true;
    } else if (hitZoneOrCrit === 'limb') {
      mult = 0.75;
    }

    let actualDamage = Math.floor(damage * mult);
    let isIceShatter = false;

    if (this.frozenTimer > 0) {
      isIceShatter = true;
      actualDamage = Math.floor(actualDamage * 1.5);
      this.frozenTimer = 0;
      sound.playIceShatter();
      const frost = this.mesh.getObjectByName('boss_frost_crystal');
      if (frost) this.mesh.remove(frost);
    }

    this.hp -= actualDamage;
    this.hitFlinchTimer = 0.12;

    const hpPercent = this.hp / this.maxHp;
    if (hpPercent < 0.3 && this.phase < 3) {
      this.phase = 3;
      sound.playBossAlert();
    } else if (hpPercent < 0.65 && this.phase < 2) {
      this.phase = 2;
      sound.playBossAlert();
    }

    if (this.hp <= 0) {
      this.hp = 0;
      this.isAlive = false;
      this.dyingTimer = 0;
      sound.playExplosion();

      const frost = this.mesh.getObjectByName('boss_frost_crystal');
      if (frost) this.mesh.remove(frost);
      this.mesh.traverse((child) => {
        child.raycast = () => {};
      });

      // 清理残留预警圈及飞翔中的榴弹弹体
      for (const z of this.dangerZones) {
        this.scene.remove(z.mesh);
        (z.mesh.material as THREE.Material).dispose();
        if (z.mortarMesh) this.scene.remove(z.mortarMesh);
      }
      this.dangerZones.length = 0;
      return { isDead: true, actualDamage, isWeakpointCrit, isIceShatter };
    }

    return { isDead: false, actualDamage, isWeakpointCrit, isIceShatter };
  }

  public launchMissileSalvo(playerPos: THREE.Vector3): void {
    sound.playBossAlert();
    this.mortarLiftTimer = 0.55;
    this.mesh.updateMatrixWorld(true);
    this.rig.mortarSocket.getWorldPosition(this.tmpMortarOrigin);

    for (let i = 0; i < 4; i++) {
      const tx = playerPos.x + (Math.random() - 0.5) * 12;
      const tz = playerPos.z + (Math.random() - 0.5) * 12;
      const ty = this.getGroundHeight(tx, tz) + 0.08;
      const targetPos = new THREE.Vector3(tx, ty, tz);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.sharedRingGeo, ringMat);
      ring.position.copy(targetPos);
      this.scene.add(ring);

      const mortarMesh = new THREE.Mesh(this.sharedMortarShellGeo, this.sharedMortarShellMat);
      mortarMesh.position.copy(this.tmpMortarOrigin);
      this.scene.add(mortarMesh);

      this.dangerZones.push({
        mesh: ring,
        timer: 0,
        duration: 1.8,
        radius: 3.2,
        pos: targetPos,
        mortarMesh,
        mortarStart: this.tmpMortarOrigin.clone(),
      });
    }
  }

  private moveWithAvoidance(desiredDirX: number, desiredDirZ: number, stepDist: number): void {
    if (!this.checkBlocked) {
      this.mesh.position.x += desiredDirX * stepDist;
      this.mesh.position.z += desiredDirZ * stepDist;
      return;
    }

    const probeDist = Math.max(1.2, stepDist + this.colliderRadius * 0.65);
    const tryMove = (dx: number, dz: number): boolean => {
      this.tmpProbePos.set(
        this.mesh.position.x + dx * probeDist,
        this.mesh.position.y,
        this.mesh.position.z + dz * probeDist
      );
      if (!this.checkBlocked!(this.tmpProbePos, this.colliderRadius, this.height)) {
        this.mesh.position.x += dx * stepDist;
        this.mesh.position.z += dz * stepDist;
        return true;
      }
      return false;
    };

    if (tryMove(desiredDirX, desiredDirZ)) return;

    const angles = [this.strafeSign * 0.88, -this.strafeSign * 0.88, this.strafeSign * 1.38];
    for (let a = 0; a < angles.length; a++) {
      const cos = Math.cos(angles[a]);
      const sin = Math.sin(angles[a]);
      this.tmpCandDir.set(desiredDirX * cos - desiredDirZ * sin, 0, desiredDirX * sin + desiredDirZ * cos);
      if (tryMove(this.tmpCandDir.x, this.tmpCandDir.z)) {
        if (a === 1) this.strafeSign *= -1;
        return;
      }
    }
  }

  private updateDying(delta: number): void {
    if (this.dyingDone || this.dyingTimer < 0) return;
    this.dyingTimer += delta;
    const duration = 0.8;
    this.rig.updateDying(this.dyingTimer / duration);
    if (this.dyingTimer >= duration) {
      this.dyingDone = true;
      this.scene.remove(this.mesh);
    }
  }

  public update(
    delta: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (damage: number, attackerPos?: THREE.Vector3) => void
  ): void {
    if (!this.isAlive) {
      this.updateDying(delta);
      return;
    }

    if (this.hitFlinchTimer > 0) this.hitFlinchTimer = Math.max(0, this.hitFlinchTimer - delta);
    if (this.shootRecoilTimer > 0) this.shootRecoilTimer = Math.max(0, this.shootRecoilTimer - delta);
    if (this.mortarLiftTimer > 0) this.mortarLiftTimer = Math.max(0, this.mortarLiftTimer - delta);

    let speedScale = 1.0;
    if (this.frozenTimer > 0) {
      this.frozenTimer -= delta;
      speedScale = 0.5; // Boss 冰冻抗性：仅强减速 50% 而不定身
      if (this.frozenTimer <= 0) {
        const frost = this.mesh.getObjectByName('boss_frost_crystal');
        if (frost) this.mesh.remove(frost);
      }
    }

    if (this.stunTimer > 0) {
      this.stunTimer -= delta;
      speedScale = 0;
    }

    const prevX = this.mesh.position.x;
    const prevZ = this.mesh.position.z;

    // 地面朝向与绕障推进（保持 16~24m 交火距离）
    this.tmpToPlayer.subVectors(playerPos, this.mesh.position);
    const horizDist = Math.hypot(this.tmpToPlayer.x, this.tmpToPlayer.z);
    if (this.stunTimer <= 0) {
      this.tmpTargetLook.set(playerPos.x, this.mesh.position.y, playerPos.z);
      this.mesh.lookAt(this.tmpTargetLook);
    }

    if (horizDist > 1e-4) {
      this.tmpMoveDir.set(this.tmpToPlayer.x / horizDist, 0, this.tmpToPlayer.z / horizDist);
    } else {
      this.tmpMoveDir.set(0, 0, 1);
    }

    const hasLos = !this.checkLineOfSight
      ? true
      : (() => {
          this.tmpEyePos.set(this.mesh.position.x, this.mesh.position.y + 1.95, this.mesh.position.z);
          this.tmpPlayerCenter.set(playerPos.x, playerPos.y + 1.15, playerPos.z);
          return this.checkLineOfSight!(this.tmpEyePos, this.tmpPlayerCenter);
        })();

    const effSpeed = this.speed * speedScale;
    if (effSpeed > 0.05) {
      if (!hasLos || horizDist > 24.0) {
        this.moveWithAvoidance(this.tmpMoveDir.x, this.tmpMoveDir.z, effSpeed * delta);
      } else if (horizDist < 12.0 && horizDist > 0.2) {
        this.moveWithAvoidance(-this.tmpMoveDir.x, -this.tmpMoveDir.z, effSpeed * 0.7 * delta);
      } else {
        if (Math.random() < delta * 0.35) this.strafeSign *= -1;
        this.moveWithAvoidance(
          -this.tmpMoveDir.z * this.strafeSign,
          this.tmpMoveDir.x * this.strafeSign,
          effSpeed * 0.55 * delta
        );
      }
    }

    if (this.resolveCollision) {
      this.resolveCollision(this.mesh.position, this.colliderRadius, this.height);
    }
    this.mesh.position.y = this.getGroundHeight(this.mesh.position.x, this.mesh.position.z);

    // 转轮机枪 5 连发点压（严格受 LOS 阻挡）
    const actionDt = delta * speedScale;
    this.minigunCycleTimer -= actionDt;
    if (this.minigunCycleTimer <= 0 && hasLos && horizDist <= 34.0 && this.stunTimer <= 0) {
      this.minigunCycleTimer = this.phase >= 2 ? 1.05 : 1.4;
      this.burstRemaining = 5;
      this.burstIntervalTimer = 0;
    }

    if (this.burstRemaining > 0 && this.stunTimer <= 0) {
      this.burstIntervalTimer -= delta;
      if (this.burstIntervalTimer <= 0) {
        this.burstIntervalTimer = 0.09;
        this.burstRemaining--;
        if (hasLos) {
          this.shootRecoilTimer = 0.1;
          if (this.onEnemyFire) {
            this.mesh.updateMatrixWorld(true);
            this.rig.muzzleSocket.getWorldPosition(this.tmpMuzzlePos);
            this.tmpTargetPos.set(
              playerPos.x + (Math.random() - 0.5) * 1.15,
              playerPos.y + 1.05 + (Math.random() - 0.5) * 0.4,
              playerPos.z + (Math.random() - 0.5) * 1.15
            );
            this.onEnemyFire(this.tmpMuzzlePos, this.tmpTargetPos);
          }
          const hitProb = Math.max(0.18, 0.72 - horizDist * 0.018);
          if (Math.random() < hitProb) {
            onPlayerDamage(9, this.mesh.position);
          }
        }
      }
    }

    // 肩炮高抛迫击榴弹
    this.attackTimer += actionDt;
    const attackInterval = this.phase === 3 ? 3.2 : this.phase === 2 ? 4.2 : 5.5;
    if (this.attackTimer >= attackInterval && this.stunTimer <= 0) {
      this.attackTimer = 0;
      this.launchMissileSalvo(playerPos);
    }

    const actualSpeed = delta > 1e-4 ? Math.hypot(this.mesh.position.x - prevX, this.mesh.position.z - prevZ) / delta : 0;
    this.rig.updateAnimation(delta, {
      alertState: 'combat',
      moveSpeed: actualSpeed,
      isStunned: this.stunTimer > 0,
      isFrozen: this.frozenTimer > 0,
      hitFlinchProgress: this.hitFlinchTimer / 0.12,
      shootRecoil: this.shootRecoilTimer / 0.1,
      phase: this.phase,
      mortarLiftProgress: this.mortarLiftTimer / 0.55,
    });

    // 更新落地红圈与高抛榴弹飞行轨迹
    for (let i = this.dangerZones.length - 1; i >= 0; i--) {
      const zone = this.dangerZones[i];
      zone.timer += delta;

      const flashAlpha = 0.4 + Math.sin(zone.timer * 15) * 0.35;
      (zone.mesh.material as THREE.MeshBasicMaterial).opacity = flashAlpha;

      if (zone.mortarMesh && zone.mortarStart) {
        const tNorm = THREE.MathUtils.clamp(zone.timer / zone.duration, 0, 1);
        zone.mortarMesh.position.lerpVectors(zone.mortarStart, zone.pos, tNorm);
        zone.mortarMesh.position.y += Math.sin(tNorm * Math.PI) * 9.5;
      }

      if (zone.timer >= zone.duration) {
        sound.playExplosion();
        this.scene.remove(zone.mesh);
        (zone.mesh.material as THREE.Material).dispose();
        if (zone.mortarMesh) this.scene.remove(zone.mortarMesh);

        const dist = playerPos.distanceTo(zone.pos);
        if (dist <= zone.radius) {
          let blocked = false;
          if (this.checkLineOfSight) {
            this.tmpBlastEye.set(zone.pos.x, zone.pos.y + 0.45, zone.pos.z);
            this.tmpPlayerCenter.set(playerPos.x, playerPos.y + 0.85, playerPos.z);
            this.tmpSkyAbove.set(playerPos.x, playerPos.y + 8.0, playerPos.z);
            const hasHorizLos = this.checkLineOfSight(this.tmpBlastEye, this.tmpPlayerCenter);
            const hasRoofAbove = !this.checkLineOfSight(this.tmpSkyAbove, this.tmpPlayerCenter);
            blocked = !hasHorizLos || hasRoofAbove;
          }
          if (!blocked) {
            const falloff = 1 - dist / zone.radius;
            onPlayerDamage(Math.floor(25 + falloff * 30), zone.pos);
          }
        }

        this.dangerZones.splice(i, 1);
      }
    }
  }
}
