import * as THREE from 'three';

export interface TracerItem {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  mat: THREE.LineBasicMaterial;
  start: THREE.Vector3;
  end: THREE.Vector3;
  dist: number;
  traveled: number;
  speed: number;
  streakLen: number;
  active: boolean;
}

export interface CasingItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  velocity: THREE.Vector3;
  rotVelocity: THREE.Vector3;
  life: number;
  active: boolean;
}

export interface SparkItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

export interface CryoOrbItem {
  mesh: THREE.Group;
  velocity: THREE.Vector3;
  life: number;
}

export interface ExplosionItem {
  sphereMesh: THREE.Mesh;
  sphereMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  scale: number;
  maxScale: number;
  expandSpeed: number;
  fadeSpeed: number;
  active: boolean;
}

/**
 * 高性能零 GC 弹道、抛壳、火花与爆炸特效管理器
 * - 按真实米/秒速度推进的高速曳光弹道段 (修复此前 1 帧瞬间消失的问题)
 * - 支持黄铜弹壳 / 红色 12G 霰弹壳与起伏地形高度精确弹跳
 * - 现代战争式灼热火球与冲击波池化渲染
 */
export class ProjectileSystem {
  public scene: THREE.Scene;
  private getGroundHeight: (x: number, z: number) => number = () => 0;

  private readonly maxTracers = 40;
  private tracerPool: TracerItem[] = [];

  private readonly maxCasings = 36;
  private casingPool: CasingItem[] = [];

  private readonly maxSparks = 80;
  private sparkPool: SparkItem[] = [];

  private readonly maxExplosions = 10;
  private explosionPool: ExplosionItem[] = [];

  public cryoOrbs: CryoOrbItem[] = [];

  private casingGeo: THREE.CylinderGeometry;
  private sparkGeo: THREE.BoxGeometry;

  private muzzleLight: THREE.PointLight;
  private muzzleLightTimer = 0;
  private flashMesh: THREE.Mesh;
  private flashMeshTimer = 0;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, groundHeightFn?: (x: number, z: number) => number) {
    this.scene = scene;
    if (groundHeightFn) this.getGroundHeight = groundHeightFn;

    this.casingGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.044, 8);
    this.sparkGeo = new THREE.BoxGeometry(0.035, 0.035, 0.035);

    // 1. 预分配高速曳光弹道池
    for (let i = 0; i < this.maxTracers; i++) {
      const positions = new Float32Array(6);
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      geo.setAttribute('position', posAttr);

      const mat = new THREE.LineBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });

      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);

      this.tracerPool.push({
        line,
        geo,
        posAttr,
        mat,
        start: new THREE.Vector3(),
        end: new THREE.Vector3(),
        dist: 1,
        traveled: 0,
        speed: 220, // 220 m/s 视觉清晰且极速的子弹尾迹
        streakLen: 5.5,
        active: false,
      });
    }

    // 2. 预分配弹壳池 (支持黄铜与红色霰弹壳)
    for (let i = 0; i < this.maxCasings; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xeab308,
        metalness: 0.85,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(this.casingGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);

      this.casingPool.push({
        mesh,
        mat,
        velocity: new THREE.Vector3(),
        rotVelocity: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }

    // 3. 预分配火花/碎屑粒子池
    for (let i = 0; i < this.maxSparks; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 1.0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);

      this.sparkPool.push({
        mesh,
        mat,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        active: false,
      });
    }

    // 4. 预分配爆炸火球与冲击波池
    const sphereGeo = new THREE.SphereGeometry(0.68, 16, 16);
    const ringGeo = new THREE.RingGeometry(0.35, 0.85, 24);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < this.maxExplosions; i++) {
      const sphereMat = new THREE.MeshBasicMaterial({
        color: 0xff922b,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
      sphereMesh.visible = false;
      this.scene.add(sphereMesh);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.visible = false;
      this.scene.add(ringMesh);

      this.explosionPool.push({
        sphereMesh,
        sphereMat,
        ringMesh,
        ringMat,
        scale: 1.0,
        maxScale: 4.0,
        expandSpeed: 12.0,
        fadeSpeed: 3.2,
        active: false,
      });
    }

    // 5. 预挂载枪口星芒火焰与动态闪光
    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 14);
    this.scene.add(this.muzzleLight);

    const flashGeo = new THREE.OctahedronGeometry(0.16, 0);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.flashMesh = new THREE.Mesh(flashGeo, flashMat);
    this.flashMesh.visible = false;
    this.scene.add(this.flashMesh);
  }

  public setGroundHeightFn(fn: (x: number, z: number) => number): void {
    this.getGroundHeight = fn;
  }

  /**
   * 生成按真实物理距离飞行的现代战争曳光弹道
   */
  public spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xffd166): void {
    let tracer = this.tracerPool.find((t) => !t.active);
    if (!tracer) tracer = this.tracerPool[0];

    tracer.start.copy(from);
    tracer.end.copy(to);
    tracer.dist = Math.max(0.5, from.distanceTo(to));
    tracer.traveled = 0;
    tracer.speed = 210;
    tracer.streakLen = Math.min(tracer.dist * 0.45, 7.5);
    tracer.active = true;
    tracer.mat.color.set(color);
    tracer.mat.opacity = 0.95;

    tracer.posAttr.setXYZ(0, from.x, from.y, from.z);
    tracer.posAttr.setXYZ(1, from.x, from.y, from.z);
    tracer.posAttr.needsUpdate = true;
    tracer.line.visible = true;
  }

  public spawnMuzzleFlash(pos: THREE.Vector3, color = 0xffb84d): void {
    this.muzzleLight.position.copy(pos);
    this.muzzleLight.color.set(color);
    this.muzzleLight.intensity = 5.2;
    this.muzzleLightTimer = 0.045;

    this.flashMesh.position.copy(pos);
    this.flashMesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    const s = 0.8 + Math.random() * 0.65;
    this.flashMesh.scale.set(s, s, s * 1.9);
    (this.flashMesh.material as THREE.MeshBasicMaterial).color.set(color);
    (this.flashMesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    this.flashMesh.visible = true;
    this.flashMeshTimer = 0.04;
  }

  public spawnCasing(from: THREE.Vector3, rightDir: THREE.Vector3, color = 0xeab308): void {
    let casing = this.casingPool.find((c) => !c.active);
    if (!casing) casing = this.casingPool[0];

    casing.mesh.position.copy(from);
    casing.mat.color.set(color);
    casing.mesh.visible = true;
    casing.active = true;
    casing.life = 2.0;

    casing.velocity.copy(rightDir).multiplyScalar(2.4 + Math.random() * 1.4);
    casing.velocity.y += 1.9 + Math.random() * 0.9;
    casing.velocity.x += (Math.random() - 0.5) * 0.5;
    casing.velocity.z += (Math.random() - 0.5) * 0.5;

    casing.rotVelocity.set(
      (Math.random() - 0.5) * 24,
      (Math.random() - 0.5) * 24,
      (Math.random() - 0.5) * 24
    );
  }

  public spawnImpactSparks(pos: THREE.Vector3, normal: THREE.Vector3, count = 8, color = 0xfef08a): void {
    const clampedCount = Math.min(count, 12);
    for (let i = 0; i < clampedCount; i++) {
      const spark = this.sparkPool.find((s) => !s.active);
      if (!spark) break;

      spark.mesh.position.copy(pos);
      spark.mat.color.set(color);
      spark.mat.opacity = 1.0;
      spark.mesh.visible = true;
      spark.active = true;
      spark.maxLife = 0.3 + Math.random() * 0.22;
      spark.life = spark.maxLife;

      spark.velocity
        .copy(normal)
        .add(this.tmpVecA.set((Math.random() - 0.5) * 1.6, Math.random() * 1.4, (Math.random() - 0.5) * 1.6))
        .normalize()
        .multiplyScalar(3.5 + Math.random() * 5.0);
    }
  }

  public spawnPlasmaExplosion(pos: THREE.Vector3, coreColor = 0xff6b2b, ringColor = 0xfbbf24): void {
    let exp = this.explosionPool.find((e) => !e.active);
    if (!exp) exp = this.explosionPool[0];

    exp.active = true;
    exp.scale = 1.1;
    exp.maxScale = 9.2;
    exp.expandSpeed = 15.0;
    exp.fadeSpeed = 1.35;

    exp.sphereMat.color.set(coreColor);
    exp.sphereMat.opacity = 0.9;
    exp.sphereMesh.position.copy(pos);
    exp.sphereMesh.scale.set(exp.scale, exp.scale, exp.scale);
    exp.sphereMesh.visible = true;

    exp.ringMat.color.set(ringColor);
    exp.ringMat.opacity = 0.95;
    exp.ringMesh.position.copy(pos);
    exp.ringMesh.position.y += 0.08;
    exp.ringMesh.scale.set(exp.scale * 1.5, exp.scale * 1.5, exp.scale * 1.5);
    exp.ringMesh.visible = true;

    // 爆炸破片火花
    this.spawnImpactSparks(pos, this.tmpUp, 22, ringColor);
  }

  public spawnCryoOrb(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(origin);

    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.3, 1),
      new THREE.MeshBasicMaterial({ color: 0xa5f3fc })
    );
    group.add(core);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.03, 8, 20),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    ring.name = 'cryo_ring';
    group.add(ring);

    const light = new THREE.PointLight(0x06b6d4, 2.5, 8);
    group.add(light);

    this.scene.add(group);

    this.cryoOrbs.push({
      mesh: group,
      velocity: dir.clone().normalize().multiplyScalar(26.0),
      life: 3.5,
    });
  }

  public spawnCryoExplosion(pos: THREE.Vector3): void {
    let exp = this.explosionPool.find((e) => !e.active);
    if (!exp) exp = this.explosionPool[0];

    exp.active = true;
    exp.scale = 0.6;
    exp.maxScale = 4.5;
    exp.expandSpeed = 12.0;
    exp.fadeSpeed = 2.8;

    exp.sphereMat.color.set(0xbae6fd);
    exp.sphereMat.opacity = 0.95;
    exp.sphereMesh.position.copy(pos);
    exp.sphereMesh.scale.set(exp.scale, exp.scale, exp.scale);
    exp.sphereMesh.visible = true;

    exp.ringMat.color.set(0x38bdf8);
    exp.ringMat.opacity = 0.9;
    exp.ringMesh.position.copy(pos);
    exp.ringMesh.position.y += 0.05;
    exp.ringMesh.scale.set(exp.scale * 1.5, exp.scale * 1.5, exp.scale * 1.5);
    exp.ringMesh.visible = true;

    for (let i = 0; i < 16; i++) {
      const spark = this.sparkPool.find((s) => !s.active);
      if (!spark) break;

      spark.mesh.position.copy(pos);
      spark.mat.color.set(0x38bdf8);
      spark.mat.opacity = 1.0;
      spark.mesh.visible = true;
      spark.active = true;
      spark.maxLife = 0.65;
      spark.life = 0.65;

      const angle = (i / 16) * Math.PI * 2;
      const speed = 4.0 + Math.random() * 4.0;
      spark.velocity.set(Math.cos(angle) * speed, 2.0 + Math.random() * 2.5, Math.sin(angle) * speed);
    }
  }

  public update(delta: number): void {
    if (this.muzzleLightTimer > 0) {
      this.muzzleLightTimer -= delta;
      if (this.muzzleLightTimer <= 0) this.muzzleLight.intensity = 0;
    }
    if (this.flashMeshTimer > 0) {
      this.flashMeshTimer -= delta;
      if (this.flashMeshTimer <= 0) this.flashMesh.visible = false;
    }

    // 1. 高速曳光弹道推进 (头部与尾部滑动，呈现真实飞掠曳光)
    for (let i = 0; i < this.tracerPool.length; i++) {
      const t = this.tracerPool[i];
      if (!t.active) continue;

      t.traveled += t.speed * delta;
      const tailDist = Math.max(0, t.traveled - t.streakLen);
      const headDist = Math.min(t.dist, t.traveled);

      if (tailDist >= t.dist) {
        t.active = false;
        t.line.visible = false;
      } else {
        this.tmpDir.subVectors(t.end, t.start).divideScalar(t.dist);
        const tailX = t.start.x + this.tmpDir.x * tailDist;
        const tailY = t.start.y + this.tmpDir.y * tailDist;
        const tailZ = t.start.z + this.tmpDir.z * tailDist;
        const headX = t.start.x + this.tmpDir.x * headDist;
        const headY = t.start.y + this.tmpDir.y * headDist;
        const headZ = t.start.z + this.tmpDir.z * headDist;

        t.posAttr.setXYZ(0, tailX, tailY, tailZ);
        t.posAttr.setXYZ(1, headX, headY, headZ);
        t.posAttr.needsUpdate = true;
      }
    }

    // 2. 弹壳重力与起伏地形弹跳
    for (let i = 0; i < this.casingPool.length; i++) {
      const c = this.casingPool[i];
      if (!c.active) continue;

      c.life -= delta;
      if (c.life <= 0) {
        c.active = false;
        c.mesh.visible = false;
        continue;
      }

      c.velocity.y -= 11.5 * delta;
      c.mesh.position.addScaledVector(c.velocity, delta);
      c.mesh.rotation.x += c.rotVelocity.x * delta;
      c.mesh.rotation.y += c.rotVelocity.y * delta;
      c.mesh.rotation.z += c.rotVelocity.z * delta;

      const groundY = this.getGroundHeight(c.mesh.position.x, c.mesh.position.z) + 0.03;
      if (c.mesh.position.y <= groundY) {
        c.mesh.position.y = groundY;
        c.velocity.y = -c.velocity.y * 0.42;
        c.velocity.x *= 0.68;
        c.velocity.z *= 0.68;
      }
    }

    // 3. 火花粒子更新
    for (let i = 0; i < this.sparkPool.length; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;

      s.life -= delta;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }

      s.velocity.y -= 12.0 * delta;
      s.mesh.position.addScaledVector(s.velocity, delta);
      s.mat.opacity = Math.max(0, s.life / s.maxLife);
    }

    // 4. 爆炸火球与冲击波更新
    for (let i = 0; i < this.explosionPool.length; i++) {
      const e = this.explosionPool[i];
      if (!e.active) continue;

      e.scale += e.expandSpeed * delta;
      e.sphereMesh.scale.set(e.scale, e.scale, e.scale);
      e.ringMesh.scale.set(e.scale * 1.5, e.scale * 1.5, e.scale * 1.5);

      e.sphereMat.opacity -= e.fadeSpeed * delta;
      e.ringMat.opacity -= e.fadeSpeed * delta;

      if (e.sphereMat.opacity <= 0 || e.scale >= e.maxScale) {
        e.active = false;
        e.sphereMesh.visible = false;
        e.ringMesh.visible = false;
      }
    }

    // 5. 极低温冰球推进
    for (let i = this.cryoOrbs.length - 1; i >= 0; i--) {
      const orb = this.cryoOrbs[i];
      orb.life -= delta;
      if (orb.life <= 0) {
        this.scene.remove(orb.mesh);
        this.cryoOrbs.splice(i, 1);
        continue;
      }
      orb.mesh.position.addScaledVector(orb.velocity, delta);
      const ring = orb.mesh.getObjectByName('cryo_ring');
      if (ring) {
        ring.rotation.x += delta * 6;
        ring.rotation.y += delta * 8;
      }
    }
  }
}
