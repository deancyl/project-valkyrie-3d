import * as THREE from 'three';
import { EnemyManager } from '../entities/Enemies';
import { BossMech } from '../entities/BossMech';
import { sound } from '../audio/SoundEngine';

export type PickupType = 'hp' | 'ammo' | 'buff';

export interface PickupItem {
  id: number;
  type: PickupType;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  alive: boolean;
}

/**
 * 战场波次进程、怪物生成、空投战术补给与 BOSS 战调度器
 */
export class WaveManager {
  public currentWave = 0;
  public isWaveActive = false;
  public waveTimer = 0;
  public waveState: 'countdown' | 'in_progress' | 'completed' = 'countdown';
  public countdownLeft = 5;

  public totalEnemiesInWave = 0;
  public enemiesRemainingToSpawn = 0;
  public spawnTimer = 0;

  public boss: BossMech | null = null;
  public pickups: PickupItem[] = [];
  private nextPickupId = 1;
  public readonly maxWaves = 10;
  private getGroundHeight: (x: number, z: number) => number = () => 0;
  private resolveCollision: ((pos: THREE.Vector3, radius?: number, height?: number) => void) | null = null;
  private checkBlocked: ((pos: THREE.Vector3, radius: number, height: number) => boolean) | null = null;
  private checkLineOfSight: ((from: THREE.Vector3, to: THREE.Vector3) => boolean) | null = null;
  private onBossFire: ((from: THREE.Vector3, to: THREE.Vector3) => void) | null = null;

  public get isIntermission(): boolean {
    return this.waveState === 'countdown';
  }

  public get intermissionTimer(): number {
    return this.countdownLeft;
  }

  public get isBossWave(): boolean {
    return this.currentWave === 5 || this.currentWave === 10;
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

  public setOnBossFireFn(fn: (from: THREE.Vector3, to: THREE.Vector3) => void): void {
    this.onBossFire = fn;
  }

  public reset(): void {
    this.currentWave = 0;
    this.waveState = 'countdown';
    this.countdownLeft = 5;
    this.isWaveActive = false;
    this.enemyMgr.clearAll();
    this.boss?.cleanup();
    this.boss = null;
    this.pickups.forEach((p) => this.scene.remove(p.mesh));
    this.pickups = [];
  }

  constructor(
    private scene: THREE.Scene,
    private enemyMgr: EnemyManager
  ) {}

  public startNextWave(): void {
    this.currentWave++;
    this.waveState = 'in_progress';
    this.isWaveActive = true;

    this.enemyMgr.clearAll();
    this.boss?.cleanup();

    if (this.currentWave === 5 || this.currentWave === 10) {
      this.totalEnemiesInWave = 1;
      this.enemiesRemainingToSpawn = 0;
      this.boss = new BossMech(this.scene, this.getGroundHeight);
      if (this.resolveCollision) this.boss.setResolveCollisionFn(this.resolveCollision);
      if (this.checkBlocked) this.boss.setBlockedCheckFn(this.checkBlocked);
      if (this.checkLineOfSight) this.boss.setLineOfSightFn(this.checkLineOfSight);
      if (this.onBossFire) this.boss.setOnEnemyFireFn(this.onBossFire);
      sound.playBossAlert();
    } else {
      this.boss = null;
      this.totalEnemiesInWave = 6 + this.currentWave * 4;
      this.enemiesRemainingToSpawn = this.totalEnemiesInWave;
    }
  }

  public spawnDrop(pos: THREE.Vector3): void {
    const rand = Math.random();
    let type: PickupType = 'ammo';
    let color = 0x38bdf8;

    if (rand < 0.45) {
      type = 'hp';
      color = 0x22c55e;
    } else if (rand < 0.75) {
      type = 'ammo';
      color = 0x38bdf8;
    } else {
      type = 'buff';
      color = 0xf59e0b;
    }

    const group = new THREE.Group();
    const gy = this.getGroundHeight(pos.x, pos.z);
    group.position.set(pos.x, gy + 0.45, pos.z);

    const boxGeo = new THREE.OctahedronGeometry(0.3, 0);
    const boxMat = new THREE.MeshBasicMaterial({ color });
    const box = new THREE.Mesh(boxGeo, boxMat);
    box.name = 'pickup_crystal';
    group.add(box);

    const pillarGeo = new THREE.CylinderGeometry(0.12, 0.12, 12, 12);
    const pillarMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(pillarGeo, pillarMat);
    pillar.position.y = 6;
    group.add(pillar);

    this.scene.add(group);

    this.pickups.push({
      id: this.nextPickupId++,
      type,
      mesh: group,
      pos: group.position,
      alive: true,
    });
  }

  private spawnOneEnemy(): void {
    const angle = Math.random() * Math.PI * 2;
    const r = 24 + Math.random() * 10;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = this.getGroundHeight(x, z);
    const spawnPos = new THREE.Vector3(x, y, z);

    const randType = Math.random();
    if (this.currentWave >= 3 && randType < 0.28) {
      this.enemyMgr.spawnShieldMech(spawnPos);
    } else if (randType < 0.65) {
      this.enemyMgr.spawnSoldier(spawnPos);
    } else {
      this.enemyMgr.spawnRusher(spawnPos);
    }

    this.enemiesRemainingToSpawn--;
  }

  public update(
    delta: number,
    playerPos: THREE.Vector3,
    onPickupCollected: (type: PickupType) => void,
    onPlayerDamage: (dmg: number, attackerPos?: THREE.Vector3) => void
  ): void {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      const crystal = p.mesh.getObjectByName('pickup_crystal');
      if (crystal) {
        crystal.rotation.y += delta * 3.5;
        crystal.position.y = Math.sin(Date.now() * 0.005) * 0.12;
      }

      if (playerPos.distanceTo(p.pos) < 1.8) {
        sound.playPickup();
        onPickupCollected(p.type);
        this.scene.remove(p.mesh);
        this.pickups.splice(i, 1);
      }
    }

    if (this.waveState === 'countdown') {
      this.countdownLeft -= delta;
      if (this.countdownLeft <= 0) {
        this.startNextWave();
      }
      return;
    }

    if (this.waveState === 'in_progress') {
      if (this.enemiesRemainingToSpawn > 0) {
        this.spawnTimer += delta;
        if (this.spawnTimer >= 1.2) {
          this.spawnTimer = 0;
          this.spawnOneEnemy();
        }
      }

      if (this.boss) {
        this.boss.update(delta, playerPos, onPlayerDamage);
      }

      const isBossWave = this.currentWave === 5 || this.currentWave === 10;
      const isCleared = isBossWave
        ? this.boss !== null && !this.boss.isAlive
        : this.enemiesRemainingToSpawn === 0 && this.enemyMgr.enemies.length === 0;

      if (isCleared) {
        this.waveState = 'countdown';
        this.countdownLeft = 6.0;
      }
    }
  }
}
