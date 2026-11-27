import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';

export interface DamageNumber {
  element: HTMLElement;
  worldPos: THREE.Vector3;
  life: number;
  maxLife: number;
  velocity: THREE.Vector3;
  active: boolean;
}

export interface GhostMesh {
  mesh: THREE.Group;
  life: number;
  maxLife: number;
}

export interface HoloDecoy {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  scale: number;
  maxScale: number;
  speed: number;
}

/**
 * 现代战争 / 孤岛惊魂 5 级射击打击感与战术物理反馈引擎 (Tactical Juice Engine)
 * - 真正接入主循环的 Hit-Stop 顿帧与子弹时间缩放
 * - 非线性 Trauma 震屏 + 落地冲击俯仰 + 开火/爆炸 FOV 脉冲
 * - 零 setInterval 泄漏的帧驱动冲击波、全息残影、全息诱饵与 3D 伤害跳字
 */
export class GameFeel {
  private trauma = 0;
  public shakeOffset = new THREE.Vector3();
  public shakeRotation = new THREE.Euler();

  // 动态镜头冲击反馈 (供 main.ts 叠加到摄像机)
  public fovKick = 0;
  public landPitchKick = 0;
  public hitStopTimer = 0;

  private container: HTMLElement;
  private readonly maxDamagePool = 28;
  private damagePool: DamageNumber[] = [];
  private readonly tmpScreenPos = new THREE.Vector3();
  private ghostMeshes: GhostMesh[] = [];
  private decoys: HoloDecoy[] = [];
  private shockwaves: ShockwaveRing[] = [];

  public isBulletTime = false;
  public timeDilation = 1.0;
  private cachedCamera?: THREE.Camera;

  constructor(private scene?: THREE.Scene) {
    let el = document.getElementById('damage-numbers-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'damage-numbers-container';
      el.style.position = 'fixed';
      el.style.top = '0';
      el.style.left = '0';
      el.style.width = '100vw';
      el.style.height = '100vh';
      el.style.pointerEvents = 'none';
      el.style.zIndex = '999';
      document.body.appendChild(el);
    }
    this.container = el;

    // 预创建 28 个伤害跳字 DOM 节点池 (彻底消除连射时每秒十数次 createElement/removeChild 重排卡顿)
    for (let i = 0; i < this.maxDamagePool; i++) {
      const node = document.createElement('div');
      node.className = 'dmg-number';
      node.style.display = 'none';
      this.container.appendChild(node);
      this.damagePool.push({
        element: node,
        worldPos: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        velocity: new THREE.Vector3(),
        active: false,
      });
    }
  }

  public setScene(scene: THREE.Scene): void {
    this.scene = scene;
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  public addFovKick(degrees: number): void {
    this.fovKick = THREE.MathUtils.clamp(this.fovKick + degrees, -6.0, 9.0);
  }

  public triggerLandingImpact(fallSpeed: number): void {
    const intensity = THREE.MathUtils.clamp((fallSpeed - 5.0) / 14.0, 0, 1);
    if (intensity <= 0.05) return;
    this.landPitchKick = Math.min(0.08, this.landPitchKick + intensity * 0.065);
    this.addTrauma(intensity * 0.24);
    sound.playLandThump(intensity);
  }

  public triggerKillConfirm(isHeadshot = false): void {
    this.triggerHitStop(isHeadshot ? 0.055 : 0.028);
    this.addFovKick(isHeadshot ? 2.8 : 1.4);
    this.addTrauma(isHeadshot ? 0.22 : 0.12);
  }

  public getTraumaShake(): THREE.Vector3 {
    return this.shakeOffset;
  }

  public triggerHitStop(duration = 0.045): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, duration);
  }

  /**
   * 生成 3D 空间伤害跳字 (不再重复播放命中音效或重复篡改 hitmarker DOM)
   */
  public spawnDamageNumber(
    worldPos: THREE.Vector3,
    damage: number,
    isCrit = false,
    isHeadshot = false
  ): void {
    let item = this.damagePool.find((d) => !d.active);
    if (!item) item = this.damagePool[0];

    const el = item.element;
    if (isHeadshot) {
      el.className = 'dmg-number dmg-headshot';
      el.textContent = `HEADSHOT! ${damage}`;
    } else if (isCrit) {
      el.className = 'dmg-number dmg-crit';
      el.textContent = `CRIT! ${damage}`;
    } else {
      el.className = 'dmg-number';
      el.textContent = `${damage}`;
    }

    item.worldPos.set(
      worldPos.x + (Math.random() - 0.5) * 0.4,
      worldPos.y + 0.45,
      worldPos.z + (Math.random() - 0.5) * 0.4
    );
    item.maxLife = isHeadshot ? 1.1 : 0.85;
    item.life = item.maxLife;
    item.velocity.set((Math.random() - 0.5) * 1.4, 3.4, (Math.random() - 0.5) * 1.4);
    item.active = true;
    el.style.display = 'block';
  }

  public spawnHologramDecoy(pos: THREE.Vector3): void {
    if (!this.scene) return;

    const group = new THREE.Group();
    group.position.copy(pos);

    const bodyMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.5,
      wireframe: true,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.6, 16), bodyMat);
    body.position.y = 0.8;
    group.add(body);

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.6, 24),
      new THREE.MeshBasicMaterial({ color: 0x06b6d4, side: THREE.DoubleSide })
    );
    halo.position.y = 1.7;
    halo.rotation.x = Math.PI / 2;
    group.add(halo);

    this.scene.add(group);

    this.decoys.push({
      mesh: group,
      pos: pos.clone(),
      life: 3.0,
      maxLife: 3.0,
    });
  }

  public spawnGhostTrail(sourceGroup: THREE.Group, color = 0x06b6d4): void {
    if (!this.scene) return;

    const ghost = new THREE.Group();
    ghost.position.copy(sourceGroup.position);
    ghost.rotation.copy(sourceGroup.rotation);

    const geo = new THREE.CylinderGeometry(0.22, 0.26, 1.55, 12);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      wireframe: true,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.y = 0.78;
    ghost.add(m);

    this.scene.add(ghost);

    this.ghostMeshes.push({
      mesh: ghost,
      life: 0.32,
      maxLife: 0.32,
    });
  }

  /**
   * 帧驱动 EMP 电磁风暴冲击环 (废除 setInterval，彻底杜绝定时器泄漏与掉帧)
   */
  public spawnEmpShockwave(pos: THREE.Vector3): void {
    if (!this.scene) return;

    sound.playEmp();
    this.addTrauma(0.7);
    this.addFovKick(4.5);
    this.triggerHitStop(0.06);

    const ringGeo = new THREE.RingGeometry(0.5, 1.25, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(pos.x, pos.y + 0.35, pos.z);
    this.scene.add(ring);

    this.shockwaves.push({
      mesh: ring,
      mat: ringMat,
      scale: 1.0,
      maxScale: 24.0,
      speed: 52.0,
    });
  }

  public toggleBulletTime(): boolean {
    this.isBulletTime = !this.isBulletTime;
    this.timeDilation = this.isBulletTime ? 0.32 : 1.0;
    this.addTrauma(0.28);
    this.addFovKick(this.isBulletTime ? -4.0 : 3.0);
    return this.isBulletTime;
  }

  public reset(): void {
    this.isBulletTime = false;
    this.timeDilation = 1.0;
    this.trauma = 0;
    this.fovKick = 0;
    this.landPitchKick = 0;
    this.hitStopTimer = 0;
    this.shakeOffset.set(0, 0, 0);
    this.shakeRotation.set(0, 0, 0);
    for (const sw of this.shockwaves) {
      this.scene?.remove(sw.mesh);
      sw.mesh.geometry.dispose();
      sw.mat.dispose();
    }
    this.shockwaves.length = 0;
    for (const g of this.ghostMeshes) this.scene?.remove(g.mesh);
    this.ghostMeshes.length = 0;
    for (const d of this.decoys) this.scene?.remove(d.mesh);
    this.decoys.length = 0;
    for (const item of this.damagePool) {
      item.active = false;
      item.element.style.display = 'none';
    }
  }

  public update(delta: number, camera?: THREE.Camera): void {
    if (camera) this.cachedCamera = camera;

    // 1. Hit-Stop 倒计时 (使用真实未缩放 delta)
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - delta);
    }

    // 2. FOV 冲击与落地俯仰弹性衰减
    const springDecay = 1 - Math.exp(-14 * delta);
    this.fovKick = THREE.MathUtils.lerp(this.fovKick, 0, springDecay);
    this.landPitchKick = THREE.MathUtils.lerp(this.landPitchKick, 0, springDecay);

    // 3. Trauma 非线性震屏计算
    if (this.trauma > 0) {
      const shakePower = this.trauma * this.trauma;
      const t = performance.now() * 0.042;

      this.shakeOffset.set(
        (Math.sin(t * 1.5) + Math.cos(t * 2.3)) * 0.11 * shakePower,
        (Math.cos(t * 1.9) + Math.sin(t * 2.7)) * 0.11 * shakePower,
        0
      );

      this.shakeRotation.set(
        Math.sin(t * 1.8) * 0.032 * shakePower,
        Math.cos(t * 1.4) * 0.032 * shakePower,
        Math.sin(t * 2.3) * 0.045 * shakePower
      );

      this.trauma = Math.max(0, this.trauma - delta * 1.9);
    } else {
      this.shakeOffset.set(0, 0, 0);
      this.shakeRotation.set(0, 0, 0);
    }

    // 4. 帧驱动冲击波推进
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.scale += sw.speed * delta;
      sw.mesh.scale.set(sw.scale, sw.scale, sw.scale);
      sw.mat.opacity = Math.max(0, 1 - sw.scale / sw.maxScale);
      if (sw.scale >= sw.maxScale) {
        this.scene?.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    // 5. 残影更新
    for (let i = this.ghostMeshes.length - 1; i >= 0; i--) {
      const g = this.ghostMeshes[i];
      g.life -= delta;
      if (g.life <= 0) {
        this.scene?.remove(g.mesh);
        this.ghostMeshes.splice(i, 1);
      }
    }

    // 6. 全息诱饵更新
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      d.life -= delta;
      d.mesh.rotation.y += delta * 3.0;
      if (d.life <= 0) {
        this.spawnEmpShockwave(d.pos);
        this.scene?.remove(d.mesh);
        this.decoys.splice(i, 1);
      }
    }

    // 7. 3D 浮动伤害跳字投射到屏幕
    const cam = camera || this.cachedCamera;
    if (!cam) return;

    const halfWidth = window.innerWidth / 2;
    const halfHeight = window.innerHeight / 2;

    for (let i = 0; i < this.damagePool.length; i++) {
      const item = this.damagePool[i];
      if (!item.active) continue;

      item.life -= delta;
      if (item.life <= 0) {
        item.active = false;
        item.element.style.display = 'none';
        continue;
      }

      item.velocity.y -= delta * 3.8;
      item.worldPos.addScaledVector(item.velocity, delta);
      this.tmpScreenPos.copy(item.worldPos).project(cam);

      if (this.tmpScreenPos.z < 1.0) {
        const x = (this.tmpScreenPos.x * halfWidth + halfWidth) | 0;
        const y = (-this.tmpScreenPos.y * halfHeight + halfHeight) | 0;
        const alpha = item.life / item.maxLife;

        item.element.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${y}px, 0)`;
        item.element.style.opacity = `${alpha.toFixed(2)}`;
      } else {
        item.element.style.opacity = '0';
      }
    }
  }
}
