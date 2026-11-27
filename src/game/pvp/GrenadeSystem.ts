import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';
import { ProjectileSystem } from '../combat/Projectiles';
import type { TacticalArenaLike } from '../world/TacticalWorld';
import type { GrenadeType, TeamSide } from './PvpTypes';

interface ActiveGrenade {
  type: GrenadeType;
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fuse: number;
  age: number;
  throwerId?: string;
  throwerTeam?: TeamSide;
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
  onHeDetonate?: (
    pos: THREE.Vector3,
    radius: number,
    maxDamage: number,
    throwerId?: string,
    throwerTeam?: TeamSide
  ) => void;
}

/**
 * CS:GO 战术投掷物系统（烟雾弹 / 闪光弹 / 高爆手雷）：
 * - 物理抛物线与 OBB 墙壁/地面真实碰撞反弹
 * - 透传 throwerId / throwerTeam 实现精准 HE 归属与无友伤判定
 * - 15s 羽化 Sprite 浓烟云团 + AI/玩家视线线段遮挡 (`isRayBlockedBySmoke`)
 */
export class GrenadeSystem {
  public readonly activeGrenades: ActiveGrenade[] = [];
  public readonly activeSmokes: ActiveSmokeCloud[] = [];
  private readonly flashPulses: FlashPulse[] = [];

  private readonly sharedGrenadeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 10);
  private readonly sharedHeGeo = new THREE.SphereGeometry(0.068, 10, 10);
  private readonly sharedSmokeCoreGeo = new THREE.SphereGeometry(1.55, 10, 8);
  private readonly sharedFlashOrbGeo = new THREE.SphereGeometry(1.2, 12, 10);
  private cachedSmokeSpriteTex: THREE.CanvasTexture | null = null;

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

  private getSmokeSpriteTexture(): THREE.CanvasTexture | null {
    if (this.cachedSmokeSpriteTex) return this.cachedSmokeSpriteTex;
    if (typeof document === 'undefined') return null;

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, size, size);
    const layers = [
      [64, 64, 60, 0.45],
      [48, 56, 42, 0.35],
      [80, 58, 40, 0.34],
      [64, 44, 38, 0.32],
      [60, 78, 36, 0.28],
    ];
    for (const [cx, cy, rad, alpha] of layers) {
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      grad.addColorStop(0, `rgba(248, 250, 252, ${alpha})`);
      grad.addColorStop(0.5, `rgba(226, 232, 240, ${alpha * 0.68})`);
      grad.addColorStop(1, 'rgba(203, 213, 225, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.cachedSmokeSpriteTex = tex;
    return tex;
  }

  public clearAll(): void {
    for (const g of this.activeGrenades) this.scene.remove(g.mesh);
    this.activeGrenades.length = 0;

    for (const s of this.activeSmokes) {
      this.scene.remove(s.group);
      this.disposeGroupMaterials(s.group);
    }
    this.activeSmokes.length = 0;

    for (const f of this.flashPulses) {
      this.scene.remove(f.mesh);
      f.mat.dispose();
    }
    this.flashPulses.length = 0;
  }

  private disposeGroupMaterials(group: THREE.Group): void {
    group.traverse((ch) => {
      const mat = (ch as THREE.Mesh | THREE.Sprite).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }

  public throwGrenade(
    type: GrenadeType,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed = 21.5,
    throwerId?: string,
    throwerTeam?: TeamSide
  ): void {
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
      throwerId,
      throwerTeam,
    });
    sound.playSlide();
  }

  private spawnSmokeCloud(center: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(center);

    // 1. 柔和中心不透明遮蔽核（无高光硬球感）
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xdbe2ea,
      roughness: 1.0,
      metalness: 0.0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(this.sharedSmokeCoreGeo, coreMat);
    coreMesh.position.set(0, 1.15, 0);
    coreMesh.scale.setScalar(0.35);
    coreMesh.userData.isCore = true;
    coreMesh.userData.targetScale = 1.1;
    group.add(coreMesh);

    // 2. 20 枚羽化烟云 Sprite 精灵组成软边体积烟团
    const smokeTex = this.getSmokeSpriteTexture();
    const tones = [0xdbe2ea, 0xe2e8f0, 0xedf2f7, 0xcbd5e1];
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + (i % 3) * 0.45;
      const ring = i < 10 ? 1.45 + (i % 2) * 0.45 : i < 16 ? 0.85 : 0.35;
      const py = i < 10 ? 0.8 + (i % 3) * 0.35 : i < 16 ? 1.75 + (i % 2) * 0.35 : 2.35;
      const targetSc = i < 10 ? 3.5 + (i % 3) * 0.45 : 3.0 + (i % 2) * 0.4;

      const sMat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: tones[i % tones.length],
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        rotation: (i * 0.9) % (Math.PI * 2),
      });
      const sp = new THREE.Sprite(sMat);
      sp.position.set(Math.cos(ang) * ring, py, Math.sin(ang) * ring);
      sp.scale.setScalar(0.6);
      sp.userData.targetScale = targetSc;
      sp.userData.baseOpacity = 0.68 + (i % 3) * 0.08;
      sp.userData.rotSpeed = (i % 2 === 0 ? 1 : -1) * (0.14 + (i % 4) * 0.04);
      group.add(sp);
    }

    this.scene.add(group);
    sound.playSmokeHiss();

    this.activeSmokes.push({
      group,
      center: center.clone().setY(center.y + 1.15),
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
          callbacks.onHeDetonate?.(g.pos, 6.5, 88, g.throwerId, g.throwerTeam);
        }
      }
    }

    // 2. 更新羽化体积烟雾扩散与消散
    for (let i = this.activeSmokes.length - 1; i >= 0; i--) {
      const s = this.activeSmokes[i];
      s.age += delta;
      const grow = Math.min(1.0, s.age / 0.75);
      const fade = s.age > s.duration - 1.5 ? Math.max(0, (s.duration - s.age) / 1.5) : 1.0;

      for (const ch of s.group.children) {
        const targetSc = (ch.userData.targetScale as number) || 1.0;
        ch.scale.setScalar(targetSc * (0.28 + 0.72 * grow));
        if ((ch as THREE.Sprite).isSprite) {
          const sp = ch as THREE.Sprite;
          const baseOp = (sp.userData.baseOpacity as number) || 0.72;
          const rotSpd = (sp.userData.rotSpeed as number) || 0.15;
          sp.material.opacity = baseOp * fade;
          sp.material.rotation += delta * rotSpd;
        } else if ((ch as THREE.Mesh).isMesh) {
          const mat = (ch as THREE.Mesh).material as THREE.MeshStandardMaterial;
          mat.opacity = 0.42 * fade;
        }
      }
      s.group.rotation.y += delta * 0.14;

      if (s.age >= s.duration) {
        this.scene.remove(s.group);
        this.disposeGroupMaterials(s.group);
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
