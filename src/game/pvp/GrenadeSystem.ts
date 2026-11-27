import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';
import { ProjectileSystem } from '../combat/Projectiles';
import type { TacticalArenaLike } from '../world/TacticalWorld';
import type { GrenadeType } from './PvpTypes';

interface ActiveGrenade {
  type: GrenadeType;
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fuse: number;
  age: number;
}

export interface ActiveSmokeCloud {
  group: THREE.Group;
  center: THREE.Vector3;
  age: number;
  duration: number;
  baseRadius: number;
}

interface FlashPulse {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
}

export interface GrenadeCallbacks {
  onFlashDetonate?: (pos: THREE.Vector3) => void;
  onHeDetonate?: (pos: THREE.Vector3, radius: number, maxDamage: number) => void;
}

/**
 * CS:GO 战术投掷物系统（烟雾弹 / 闪光弹 / 高爆手雷）：
 * - 物理抛物线与 OBB 墙壁/地面真实碰撞反弹
 * - 15s 浓烟球群支持精准线段-球体遮挡校验 (`isRayBlockedBySmoke`)
 */
export class GrenadeSystem {
  public readonly activeGrenades: ActiveGrenade[] = [];
  public readonly activeSmokes: ActiveSmokeCloud[] = [];
  private readonly flashPulses: FlashPulse[] = [];

  private readonly sharedGrenadeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 10);
  private readonly sharedHeGeo = new THREE.SphereGeometry(0.068, 10, 10);
  private readonly sharedSmokePuffGeo = new THREE.SphereGeometry(1.75, 12, 10);
  private readonly sharedFlashOrbGeo = new THREE.SphereGeometry(1.2, 12, 10);

  private readonly smokeGrenadeMat = new THREE.MeshStandardMaterial({ color: 0x3b6e4c, roughness: 0.5, metalness: 0.4 });
  private readonly flashGrenadeMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.75 });
  private readonly heGrenadeMat = new THREE.MeshStandardMaterial({ color: 0x3f4d34, roughness: 0.65, metalness: 0.35 });

  private readonly tmpStepDir = new THREE.Vector3();
  private readonly tmpNextPos = new THREE.Vector3();
  private readonly tmpSeg = new THREE.Vector3();
  private readonly tmpToCenter = new THREE.Vector3();
  private readonly tmpClosest = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private projectileSys: ProjectileSystem
  ) {}

  public clearAll(): void {
    for (const g of this.activeGrenades) this.scene.remove(g.mesh);
    this.activeGrenades.length = 0;

    for (const s of this.activeSmokes) {
      this.scene.remove(s.group);
      s.group.traverse((ch) => {
        if ((ch as THREE.Mesh).isMesh) {
          const mat = (ch as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        }
      });
    }
    this.activeSmokes.length = 0;

    for (const f of this.flashPulses) {
      this.scene.remove(f.mesh);
      f.mat.dispose();
    }
    this.flashPulses.length = 0;
  }

  public throwGrenade(type: GrenadeType, origin: THREE.Vector3, dir: THREE.Vector3, speed = 21.5): void {
    const geo = type === 'he' ? this.sharedHeGeo : this.sharedGrenadeGeo;
    const mat =
      type === 'smoke' ? this.smokeGrenadeMat : type === 'flash' ? this.flashGrenadeMat : this.heGrenadeMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(origin);
    mesh.castShadow = true;
    this.scene.add(mesh);

    const vel = dir.clone().normalize().multiplyScalar(speed);
    vel.y += 4.2;

    this.activeGrenades.push({
      type,
      mesh,
      pos: origin.clone(),
      vel,
      fuse: type === 'flash' ? 1.35 : type === 'he' ? 1.55 : 2.0,
      age: 0,
    });
    sound.playSlide();
  }

  private spawnSmokeCloud(center: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(center);

    const offsets = [
      [0, 0.9, 0, 1.15],
      [1.35, 0.75, 0.55, 0.95],
      [-1.3, 0.8, 0.65, 0.95],
      [0.5, 0.85, -1.35, 0.95],
      [-0.7, 0.75, -1.25, 0.92],
      [0.2, 2.0, 0.15, 0.88],
    ];

    for (const [ox, oy, oz, sc] of offsets) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd1d5db,
        roughness: 0.96,
        metalness: 0.0,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const puff = new THREE.Mesh(this.sharedSmokePuffGeo, mat);
      puff.position.set(ox, oy, oz);
      puff.scale.setScalar(0.15 * sc);
      puff.userData.targetScale = sc;
      group.add(puff);
    }

    this.scene.add(group);
    sound.playSmokeHiss();

    this.activeSmokes.push({
      group,
      center: center.clone().setY(center.y + 1.1),
      age: 0,
      duration: 15.0,
      baseRadius: 3.6,
    });
  }

  private spawnFlashOrb(pos: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sharedFlashOrbGeo, mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.flashPulses.push({ mesh, mat, age: 0 });
  }

  public isRayBlockedBySmoke(from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (this.activeSmokes.length === 0) return false;
    this.tmpSeg.subVectors(to, from);
    const segLenSq = this.tmpSeg.lengthSq();
    if (segLenSq < 1e-6) return false;

    for (let i = 0; i < this.activeSmokes.length; i++) {
      const s = this.activeSmokes[i];
      if (s.age > s.duration - 0.6) continue;
      const growFactor = Math.min(1.0, Math.max(0.25, s.age / 0.65));
      const r = s.baseRadius * growFactor;

      this.tmpToCenter.subVectors(s.center, from);
      const t = THREE.MathUtils.clamp(this.tmpToCenter.dot(this.tmpSeg) / segLenSq, 0, 1);
      this.tmpClosest.copy(from).addScaledVector(this.tmpSeg, t);
      if (this.tmpClosest.distanceToSquared(s.center) <= r * r) {
        return true;
      }
    }
    return false;
  }

  public update(delta: number, map: TacticalArenaLike, callbacks: GrenadeCallbacks = {}): void {
    // 1. 更新飞行中手雷与 OBB 碰撞反弹
    for (let i = this.activeGrenades.length - 1; i >= 0; i--) {
      const g = this.activeGrenades[i];
      g.age += delta;
      g.vel.y -= 17.5 * delta;

      this.tmpNextPos.copy(g.pos).addScaledVector(g.vel, delta);
      this.tmpStepDir.subVectors(this.tmpNextPos, g.pos);
      const stepDist = this.tmpStepDir.length();

      if (stepDist > 1e-4) {
        this.tmpStepDir.divideScalar(stepDist);
        const hit = map.raycastWorld(g.pos, this.tmpStepDir, stepDist + 0.14, 'bullet');
        if (hit) {
          g.pos.copy(hit.point).addScaledVector(hit.normal, 0.14);
          g.vel.reflect(hit.normal).multiplyScalar(0.45);
        } else {
          g.pos.copy(this.tmpNextPos);
        }
      }

      const groundY = map.getTerrainHeight(g.pos.x, g.pos.z) + 0.1;
      if (g.pos.y <= groundY) {
        g.pos.y = groundY;
        if (Math.abs(g.vel.y) > 1.2) {
          g.vel.y = Math.abs(g.vel.y) * 0.42;
          g.vel.x *= 0.68;
          g.vel.z *= 0.68;
        } else {
          g.vel.set(g.vel.x * 0.85, 0, g.vel.z * 0.85);
        }
      }

      g.mesh.position.copy(g.pos);
      g.mesh.rotation.x += delta * 9;
      g.mesh.rotation.z += delta * 6;

      const settledSmoke = g.type === 'smoke' && g.age >= 0.7 && g.vel.lengthSq() < 0.8;
      if (g.age >= g.fuse || settledSmoke) {
        this.scene.remove(g.mesh);
        this.activeGrenades.splice(i, 1);

        if (g.type === 'smoke') {
          this.spawnSmokeCloud(g.pos);
        } else if (g.type === 'flash') {
          sound.playFlashbang();
          this.spawnFlashOrb(g.pos);
          callbacks.onFlashDetonate?.(g.pos);
        } else {
          sound.playExplosion();
          this.projectileSys.spawnPlasmaExplosion(g.pos, 0xff5500, 0xfacc15);
          callbacks.onHeDetonate?.(g.pos, 6.5, 88);
        }
      }
    }

    // 2. 更新体积烟雾扩散与消散
    for (let i = this.activeSmokes.length - 1; i >= 0; i--) {
      const s = this.activeSmokes[i];
      s.age += delta;
      const grow = Math.min(1.0, s.age / 0.75);
      const fade = s.age > s.duration - 1.5 ? Math.max(0, (s.duration - s.age) / 1.5) : 1.0;

      for (const ch of s.group.children) {
        const mesh = ch as THREE.Mesh;
        const targetSc = (mesh.userData.targetScale as number) || 1.0;
        mesh.scale.setScalar(targetSc * (0.25 + 0.75 * grow));
        const mat = mesh.material as THREE.MeshStandardMaterial;
        mat.opacity = 0.88 * fade;
      }
      s.group.rotation.y += delta * 0.12;

      if (s.age >= s.duration) {
        this.scene.remove(s.group);
        s.group.traverse((ch) => {
          if ((ch as THREE.Mesh).isMesh) {
            (ch as THREE.Mesh).material && ((ch as THREE.Mesh).material as THREE.Material).dispose();
          }
        });
        this.activeSmokes.splice(i, 1);
      }
    }

    // 3. 闪光弹爆心闪光衰减
    for (let i = this.flashPulses.length - 1; i >= 0; i--) {
      const f = this.flashPulses[i];
      f.age += delta;
      const p = f.age / 0.24;
      f.mesh.scale.setScalar(1 + p * 3.5);
      f.mat.opacity = Math.max(0, 1 - p);
      if (p >= 1) {
        this.scene.remove(f.mesh);
        f.mat.dispose();
        this.flashPulses.splice(i, 1);
      }
    }
  }
}
