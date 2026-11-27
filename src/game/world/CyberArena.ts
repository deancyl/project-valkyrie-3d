import * as THREE from 'three';
import { createNoise2D } from 'simplex-noise';
import { PbrTextureLibrary } from './PbrTextures';
import {
  buildDetailedContainer,
  buildDetailedGuardTower,
  buildDetailedTacticalTruck,
  createBasaltBoulderGeometry,
  createDouglasFirGeometries,
  createGrassClumpGeometry,
  createRibbedBarrelGeometry,
  createTypeFJerseyBarrierGeometry,
  normalizeAndMerge,
} from './FobProps';

import {
  GrassConcealmentGrid,
  ObstacleTags,
  Stance,
  TacticalArenaLike,
  TacticalObstacle,
  TraversalCandidate,
  WorldRayHit,
  createObbFromObject,
  getWalkableObstacleTop,
  hasHeadroomAt as checkHeadroomObb,
  isCylinderBlockedByObb,
  probeTraversal as probeObbTraversal,
  raycastWorld as raycastObbWorld,
  resolveCylinderObb,
} from './TacticalWorld';

export type { Stance, TraversalCandidate, WorldRayHit, ObstacleTags, TacticalArenaLike };

export interface CoverObstacle extends TacticalObstacle {}

export interface ExplosiveBarrel {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  hp: number;
  isDead: boolean;
}

export interface WalkablePlatform {
  box: THREE.Box3;
  y: number;
}

export interface WalkableRamp {
  startX: number;
  startZ: number;
  startY: number;
  endX: number;
  endZ: number;
  endY: number;
  halfWidth: number;
}

interface SmokePlume {
  mesh: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  origin: THREE.Vector3;
  age: number;
  maxAge: number;
  driftX: number;
  driftZ: number;
}

interface FlameSprite {
  mesh: THREE.Group;
  baseScale: number;
  phase: number;
}

/**
 * 现代战争 / 孤岛惊魂 5 写实战术战区 (Modern Warfare / Far Cry 5 Montana FOB)
 * 全系重构：
 * 1. 基于多贴图 PBR (Albedo + Tangent NormalMap + RoughnessMap) 与 IBL 环境光照的高细节地面与建筑
 * 2. 真实 7 层下垂针叶卡片花旗松林 + 1,650+ 随风摇曳野战草丛 + 断层玄武岩岩石群 (4 Draw Calls)
 * 3. Type-F 梯形倒角混凝土防撞墩 + HESCO 镀锌网格沙筐掩体 + 编织麻袋机枪堡 + 伪装天幕网
 * 4. 3D 立体瓦楞集装箱 + X 型钢桁架双层狙击哨塔 + 高细节装甲越野车残骸与羽化火烟特效
 */
export class CyberArena implements TacticalArenaLike {
  public scene: THREE.Scene;
  public readonly mapGroup = new THREE.Group();
  public covers: CoverObstacle[] = [];
  public barrels: ExplosiveBarrel[] = [];
  public jumpPads: THREE.Vector3[] = [];
  public platforms: WalkablePlatform[] = [];
  public ramps: WalkableRamp[] = [];
  public terrainMesh: THREE.Mesh | null = null;
  public grassGrid = new GrassConcealmentGrid();

  private readonly tmpLosDir = new THREE.Vector3();

  public dirLight: THREE.DirectionalLight;
  public ambientLight: THREE.AmbientLight;

  private pbrTex = new PbrTextureLibrary();
  private towerBeaconMats: THREE.MeshBasicMaterial[] = [];
  private hazardEmberMats: THREE.MeshBasicMaterial[] = [];
  private floodCones: THREE.Group[] = [];
  private flagMesh: THREE.Mesh | null = null;
  private radarDish: THREE.Mesh | null = null;

  private windTimeUniform = { value: 0 };
  private dustParticles: THREE.Points;
  private particlePositions: Float32Array;
  private smokePlumes: SmokePlume[] = [];
  private flameSprites: FlameSprite[] = [];
  private animTimer = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.mapGroup.name = 'fob_wave_arena';
    this.scene.add(this.mapGroup);

    // 1. 黄金时刻山谷天穹与高空气溶胶薄雾
    this.scene.background = new THREE.Color(0x8b7e72);
    this.scene.fog = new THREE.FogExp2(0x918376, 0.0046);
    this.buildGoldenHourSkyDome();

    // 2. 分层天光 + 地表暖棕反弹光 + 斜射黄金阳光阴影
    this.ambientLight = new THREE.AmbientLight(0xa3b3c4, 0.85);
    this.scene.add(this.ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xd9e8f8, 0x5c4f3d, 1.25);
    this.scene.add(hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffe1b0, 3.15);
    this.dirLight.position.set(58, 70, 46);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.width = 1536;
    this.dirLight.shadow.mapSize.height = 1536;
    this.dirLight.shadow.camera.near = 1.0;
    this.dirLight.shadow.camera.far = 195;
    const d = 74;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0004;
    this.dirLight.shadow.normalBias = 0.02;
    this.scene.add(this.dirLight);

    // 3. 哨楼体积探照光锥
    this.buildTowerVolumetricCones();

    // 4. 战地金色浮尘
    const particleCount = 260;
    const pGeo = new THREE.BufferGeometry();
    this.particlePositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      this.particlePositions[i * 3] = (Math.random() - 0.5) * 110;
      this.particlePositions[i * 3 + 1] = Math.random() * 14 + 0.4;
      this.particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 110;
    }
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0xffdf99,
      size: 0.075,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustParticles = new THREE.Points(pGeo, pMat);
    this.scene.add(this.dustParticles);

    // 5. 构建写实地形、森林草甸与前哨工事群
    this.buildTacticalHeightfieldTerrain();
    this.buildHelipad();
    this.buildShippingContainers();
    this.buildBarriersAndHesco();
    this.buildSandbagBunkers();
    this.buildGuardTowers();
    this.buildDieselGenerator();
    this.buildRadarCommsTower();
    this.buildTacticalVehiclesAndCrates();
    this.buildOutpostFlagpole();
    this.buildPerimeterSecurity();
    this.buildInstancedFoliageAndRocks();
    this.buildMilitaryFloodlights();
    this.buildExplosiveBarrels();
    this.buildJumpPads();
    this.buildTacticalVerticality();
    this.buildRazorWireRoadblocks();
  }

  private buildGoldenHourSkyDome(): void {
    const W = 1024;
    const H = 512;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0.0, '#19355c');
    grad.addColorStop(0.26, '#3e6d9c');
    grad.addColorStop(0.48, '#8da9c4');
    grad.addColorStop(0.68, '#e8ae72');
    grad.addColorStop(0.83, '#de8247');
    grad.addColorStop(1.0, '#5a5047');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 水平周期环绕绘制云团，彻底消除球体 U=0/1 垂直亮暗接缝
    for (let i = 0; i < 48; i++) {
      const cx = Math.random() * W;
      const cy = 75 + Math.random() * 210;
      const rw = 70 + Math.random() * 190;
      const rh = 7 + Math.random() * 18;
      const drawCloud = (xOff: number) => {
        const px = cx + xOff;
        const cloudGrad = ctx.createRadialGradient(px, cy, 4, px, cy, rw);
        cloudGrad.addColorStop(0, 'rgba(255, 228, 194, 0.25)');
        cloudGrad.addColorStop(1, 'rgba(255, 228, 194, 0)');
        ctx.fillStyle = cloudGrad;
        ctx.beginPath();
        ctx.ellipse(px, cy, rw, rh, 0, 0, Math.PI * 2);
        ctx.fill();
      };
      drawCloud(0);
      if (cx - rw < 0) drawCloud(W);
      if (cx + rw > W) drawCloud(-W);
    }

    // 远景大气层落基山剪影带：频率取 2π 整数倍确保左右首尾无缝衔接
    ctx.fillStyle = 'rgba(72, 74, 82, 0.55)';
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const theta = (x / W) * Math.PI * 2;
      const ridgeY =
        395 -
        Math.abs(Math.sin(theta * 3.0)) * 32 -
        Math.abs(Math.cos(theta * 7.0 + 0.8)) * 16;
      ctx.lineTo(x, ridgeY);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    const drawSun = (sx: number) => {
      const sunGrad = ctx.createRadialGradient(sx, 336, 8, sx, 336, 150);
      sunGrad.addColorStop(0, 'rgba(255, 248, 224, 0.96)');
      sunGrad.addColorStop(0.28, 'rgba(255, 200, 125, 0.52)');
      sunGrad.addColorStop(1, 'rgba(255, 165, 85, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(sx - 160, 180, 320, 320);
    };
    drawSun(220);

    const skyTex = new THREE.CanvasTexture(canvas);
    skyTex.wrapS = THREE.RepeatWrapping;
    skyTex.wrapT = THREE.ClampToEdgeWrapping;
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyGeo = new THREE.SphereGeometry(250, 36, 22);
    const skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    skyMesh.name = 'golden_hour_skydome';
    this.scene.add(skyMesh);
  }

  // =========================================================================
  // 1. 山脊折皱高度场地形 + 碎石道路 + PBR 法线/粗糙度渲染
  // =========================================================================

  private static mtNoise = createNoise2D(CyberArena.seededRandom(1337));

  private static seededRandom(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 分形噪声，默认 4 倍频，输出约 [-0.94, 0.94] */
  private static fbm(x: number, z: number, octaves = 4): number {
    let amp = 0.5;
    let freq = 1.0;
    let sum = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * CyberArena.mtNoise(x * freq, z * freq);
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum;
  }

  public getTerrainHeight(x: number, z: number): number {
    const distCenter = Math.hypot(x, z);

    // 中心 FOB 核心地基微平
    if (distCenter < 18) {
      return Math.sin(x * 0.15) * Math.cos(z * 0.15) * 0.06;
    }

    const blend = THREE.MathUtils.clamp((distCenter - 18) / 26, 0, 1);
    const hill1 = Math.sin(x * 0.075 + 1.2) * Math.cos(z * 0.065 - 0.8) * 2.4;
    const hill2 = Math.sin(x * 0.13 - z * 0.1) * 1.15;
    // 引入山脊折皱感，打破平滑圆球山包
    const ridge1 = (1.0 - Math.abs(Math.sin((x + z) * 0.055))) * 2.1 - 0.6;

    // 西南部战术战壕
    let trench = 0;
    if (x > -32 && x < -18 && z > 10 && z < 28) {
      trench = -1.55 * Math.sin(((x + 32) / 14) * Math.PI) * Math.sin(((z - 10) / 18) * Math.PI);
    }

    // 东西向压平砂石进出便道微沉
    const roadDist = Math.abs(z - Math.sin(x * 0.06) * 4.0);
    const roadFlatten = roadDist < 3.6 && distCenter < 48 ? THREE.MathUtils.smoothstep(roadDist, 1.5, 3.6) : 1.0;

    // 外围落基山脉：有界径向爬升 + 平滑双曲山脊（消除正北针尖峰与边缘角落暴涨）
    let mountain = 0;
    if (distCenter > 44) {
      const radial = THREE.MathUtils.smoothstep(distCenter, 44, 88);
      const cornerLift = THREE.MathUtils.smoothstep(distCenter, 88, 126) * 0.12;
      const broad = THREE.MathUtils.clamp(
        CyberArena.fbm(x * 0.012 + 7.3, z * 0.012 - 2.1, 2) * 0.85 + 0.5,
        0,
        1
      );
      const ridgeRaw = CyberArena.fbm(x * 0.017 - 3.4, z * 0.017 + 5.1, 2);
      const ridge = 1.0 - Math.sqrt(ridgeRaw * ridgeRaw + 0.14) / Math.sqrt(1.14);
      const rawH = (radial + cornerLift) * (6.0 + broad * 15.5 + ridge * 5.0);
      mountain = rawH > 23 ? 23 + 4.0 * Math.tanh((rawH - 23) / 6.5) : rawH;
    }

    // 外围山体处淡出中场起伏，保持 distCenter <= 46 作战区内所有建筑/掩体高度完全不变
    const valleyFade = 1.0 - THREE.MathUtils.smoothstep(distCenter, 46, 72);
    return (hill1 + hill2 + ridge1 + trench) * blend * (0.45 + 0.55 * roadFlatten) * valleyFade + mountain;
  }

  private buildTacticalHeightfieldTerrain(): void {
    const size = 180;
    const segments = 128;
    const terrainGeo = new THREE.PlaneGeometry(size, size, segments, segments);
    terrainGeo.rotateX(-Math.PI / 2);

    const posAttr = terrainGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      posAttr.setY(i, this.getTerrainHeight(x, z));
    }
    terrainGeo.computeVertexNormals();

    // 生物群落与砂石车路混色：中央砂土停机地基 -> 森林苔藓草壤 -> 陡崖玄武灰岩 -> 高峰薄霜岩棱
    const colors = new Float32Array(posAttr.count * 3);
    const normalAttr = terrainGeo.attributes.normal;
    const cLoam = new THREE.Color(0xdcd3c4);
    const cRoad = new THREE.Color(0xa69882);
    const cMeadow = new THREE.Color(0x9fb382);
    const cCliff = new THREE.Color(0x737980);
    const tmpC = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const y = posAttr.getY(i);
      const slope = 1.0 - normalAttr.getY(i);
      const distCenter = Math.hypot(x, z);

      tmpC.copy(cLoam);
      // 便道砂石带
      const roadDist = Math.abs(z - Math.sin(x * 0.06) * 4.0);
      if (roadDist < 3.4) {
        const rf = 1.0 - THREE.MathUtils.smoothstep(roadDist, 1.4, 3.4);
        tmpC.lerp(cRoad, rf * 0.72);
      }

      if (distCenter > 16) {
        const grassBlend = THREE.MathUtils.clamp((distCenter - 16) / 14, 0, 1);
        const roadKeep = roadDist < 3.0 ? 0.25 : 1.0;
        tmpC.lerp(cMeadow, grassBlend * 0.68 * roadKeep);
      }

      if (slope > 0.22 || y > 3.6) {
        const rockFactor = Math.max(
          THREE.MathUtils.clamp((slope - 0.22) / 0.24, 0, 1),
          THREE.MathUtils.clamp((y - 3.6) / 5.2, 0, 0.85)
        );
        tmpC.lerp(cCliff, rockFactor);
      }

      colors[i * 3] = tmpC.r;
      colors[i * 3 + 1] = tmpC.g;
      colors[i * 3 + 2] = tmpC.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const terrainMaps = this.pbrTex.getTerrainMaps();
    const groundMat = new THREE.MeshStandardMaterial({
      map: terrainMaps.map,
      normalMap: terrainMaps.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: terrainMaps.roughnessMap,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
    });

    const terrainMesh = new THREE.Mesh(terrainGeo, groundMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = 'tactical_heightfield_terrain';
    this.terrainMesh = terrainMesh;
    this.mapGroup.add(terrainMesh);
  }

  // =========================================================================
  // 2. 花旗松针叶林 + 断层玄武岩群 + 随风摇曳野草甸 (4 Draw Calls)
  // =========================================================================

  private injectWindShader(mat: THREE.MeshStandardMaterial, minY: number, maxY: number, amp: number, key: string): void {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = this.windTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWindTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           #ifdef USE_INSTANCING
             float wPhase = instanceMatrix[3][0] * 0.43 + instanceMatrix[3][2] * 0.37;
           #else
             float wPhase = 0.0;
           #endif
           float wMask = smoothstep(${minY.toFixed(2)}, ${maxY.toFixed(2)}, position.y);
           transformed.x += sin(uWindTime * 1.9 + wPhase) * ${amp.toFixed(3)} * wMask;
           transformed.z += cos(uWindTime * 1.45 + wPhase * 1.3) * ${(amp * 0.65).toFixed(3)} * wMask;`
        );
    };
  }

  private buildInstancedFoliageAndRocks(): void {
    const { trunkGeo, crownGeo } = createDouglasFirGeometries();
    const barkMaps = this.pbrTex.getBarkMaps();
    const pineBranchMaps = this.pbrTex.getPineBranchMaps();

    const pineCount = 136;
    const trunkMat = new THREE.MeshStandardMaterial({
      map: barkMaps.map,
      normalMap: barkMaps.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughness: 0.94,
      metalness: 0.02,
    });
    const crownMat = new THREE.MeshStandardMaterial({
      map: pineBranchMaps.map,
      normalMap: pineBranchMaps.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
    });
    this.injectWindShader(crownMat, 2.2, 8.6, 0.11, 'fob_pine_wind_v1');

    const trunkInstanced = new THREE.InstancedMesh(trunkGeo, trunkMat, pineCount);
    trunkInstanced.castShadow = true;
    trunkInstanced.receiveShadow = true;

    const crownInstanced = new THREE.InstancedMesh(crownGeo, crownMat, pineCount);
    crownInstanced.castShadow = false;
    crownInstanced.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    const pineTints = [0xd4e2c8, 0xbecfae, 0xe2e4c2, 0xb4cab4];

    for (let i = 0; i < pineCount; i++) {
      const angle = (i / pineCount) * Math.PI * 2 + Math.sin(i * 3.7) * 0.38;
      let radius = 24.5 + Math.pow(((i * 73) % 100) / 100, 0.7) * 49;
      let x = Math.cos(angle) * radius;
      let z = Math.sin(angle) * radius;
      // 避开砂石道路正中
      if (Math.abs(z - Math.sin(x * 0.06) * 4.0) < 3.5) {
        z += z >= 0 ? 4.5 : -4.5;
        radius = Math.hypot(x, z);
      }
      const y = this.getTerrainHeight(x, z) - 0.12;

      const scaleXZ = 0.82 + ((i * 37) % 45) / 100;
      const scaleY = scaleXZ * (0.9 + ((i * 29) % 36) / 100);
      dummy.position.set(x, y, z);
      dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      dummy.rotation.set(((i % 5) - 2) * 0.018, (i * 2.39996) % (Math.PI * 2), ((i % 7) - 3) * 0.015);
      dummy.updateMatrix();

      trunkInstanced.setMatrixAt(i, dummy.matrix);
      crownInstanced.setMatrixAt(i, dummy.matrix);
      colorTmp.setHex(pineTints[i % pineTints.length]);
      crownInstanced.setColorAt(i, colorTmp);

      // 近距离树干注册精准物理碰撞体积
      if (radius < 43 && i % 3 === 0) {
        const trunkBox = new THREE.Box3(
          new THREE.Vector3(x - 0.42 * scaleXZ, y, z - 0.42 * scaleXZ),
          new THREE.Vector3(x + 0.42 * scaleXZ, y + 4.4 * scaleY, z + 0.42 * scaleXZ)
        );
        const colliderProxy = new THREE.Mesh(trunkGeo, trunkMat);
        colliderProxy.position.copy(dummy.position);
        colliderProxy.scale.copy(dummy.scale);
        colliderProxy.visible = false;
        colliderProxy.updateMatrixWorld(true);
        this.registerCover(
          colliderProxy,
          { canVault: false, canMantle: false, walkableTop: false, blocksLos: true, blocksBullets: true, surface: 'wood' },
          undefined,
          trunkBox
        );
      }
    }
    trunkInstanced.instanceMatrix.needsUpdate = true;
    crownInstanced.instanceMatrix.needsUpdate = true;
    if (crownInstanced.instanceColor) crownInstanced.instanceColor.needsUpdate = true;
    this.mapGroup.add(trunkInstanced, crownInstanced);

    // 2. 110 块裂面玄武岩崖石群
    const rockCount = 110;
    const rockGeo = createBasaltBoulderGeometry();
    const rockMaps = this.pbrTex.getRockMaps();
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockMaps.map,
      normalMap: rockMaps.normalMap,
      normalScale: new THREE.Vector2(1.6, 1.6),
      roughness: 0.9,
      metalness: 0.08,
    });
    const rockInstanced = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    rockInstanced.castShadow = true;
    rockInstanced.receiveShadow = true;
    const rockTints = [0xffffff, 0xd8dcd4, 0xc2c8cc, 0xded4c4];

    for (let i = 0; i < rockCount; i++) {
      const angle = (i * 2.39996) % (Math.PI * 2);
      const radius = 19.5 + Math.pow(Math.random(), 0.78) * 46;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = this.getTerrainHeight(x, z) - 0.22;

      const s = 0.55 + Math.random() * 1.1;
      dummy.position.set(x, y, z);
      dummy.scale.set(s * (1.05 + Math.random() * 0.45), s * (0.65 + Math.random() * 0.35), s * (0.95 + Math.random() * 0.4));
      dummy.rotation.set(Math.random() * 0.5, Math.random() * Math.PI * 2, Math.random() * 0.5);
      dummy.updateMatrix();
      rockInstanced.setMatrixAt(i, dummy.matrix);
      colorTmp.setHex(rockTints[i % rockTints.length]);
      rockInstanced.setColorAt(i, colorTmp);

      if (radius < 40 && i % 4 === 0 && s > 0.78) {
        const box = new THREE.Box3(
          new THREE.Vector3(x - 0.85 * s, y, z - 0.85 * s),
          new THREE.Vector3(x + 0.85 * s, y + 1.05 * s, z + 0.85 * s)
        );
        const colliderProxy = new THREE.Mesh(rockGeo, rockMat);
        colliderProxy.position.copy(dummy.position);
        colliderProxy.scale.copy(dummy.scale);
        colliderProxy.rotation.copy(dummy.rotation);
        colliderProxy.visible = false;
        colliderProxy.updateMatrixWorld(true);
        this.registerCover(
          colliderProxy,
          { canVault: false, canMantle: false, walkableTop: false, blocksLos: true, blocksBullets: true, surface: 'concrete' },
          undefined,
          box
        );
      }
    }
    rockInstanced.instanceMatrix.needsUpdate = true;
    if (rockInstanced.instanceColor) rockInstanced.instanceColor.needsUpdate = true;
    this.mapGroup.add(rockInstanced);

    // 3. 960 丛随风摆动蒙大拿野生草原草丛（彻底取代低模绿色小三角锥！）
    const grassCount = 960;
    const grassGeo = createGrassClumpGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      map: this.pbrTex.getGrassTuftTex(),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
    });
    this.injectWindShader(grassMat, 0.06, 0.72, 0.09, 'fob_grass_wind_v1');

    const grassInstanced = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    grassInstanced.receiveShadow = true;
    const grassTints = [0xe8eed8, 0xd8d6a8, 0xc4d8b4, 0xf2e4ba];

    for (let i = 0; i < grassCount; i++) {
      // 将草丛聚集分布于外圈山坡、掩体脚下、树木四周
      const clusterAngle = ((i >> 2) * 1.71) % (Math.PI * 2);
      const clusterRadius = 11.5 + (((i >> 2) * 19.3) % 44);
      const jitterR = (Math.random() - 0.5) * 3.8;
      const jitterA = (Math.random() - 0.5) * 0.14;
      const x = Math.cos(clusterAngle + jitterA) * (clusterRadius + jitterR);
      const z = Math.sin(clusterAngle + jitterA) * (clusterRadius + jitterR);

      // 停机坪内核区不长杂草
      if (Math.hypot(x, z) < 10.5) {
        dummy.scale.set(0.001, 0.001, 0.001);
        dummy.position.set(0, -10, 0);
        dummy.updateMatrix();
        grassInstanced.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const y = this.getTerrainHeight(x, z) - 0.04;
      const s = 0.65 + Math.random() * 0.85;
      this.grassGrid.addClump(x, z, 1.2 * s);
      dummy.position.set(x, y, z);
      dummy.scale.set(s * 1.15, s * (0.8 + Math.random() * 0.55), s * 1.15);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.updateMatrix();
      grassInstanced.setMatrixAt(i, dummy.matrix);

      colorTmp.setHex(grassTints[i % grassTints.length]);
      grassInstanced.setColorAt(i, colorTmp);
    }
    grassInstanced.instanceMatrix.needsUpdate = true;
    if (grassInstanced.instanceColor) grassInstanced.instanceColor.needsUpdate = true;
    this.mapGroup.add(grassInstanced);

    // 4. 倒伏枯木原木点缀（增强荒野代入感）
    const logGeo = new THREE.CylinderGeometry(0.18, 0.24, 4.2, 8);
    logGeo.rotateZ(Math.PI / 2);
    const logSpots = [
      { x: -24, z: -14, rot: 0.65 },
      { x: 25, z: -18, rot: -0.9 },
      { x: 16, z: 24, rot: 0.25 },
      { x: -16, z: 26, rot: 1.15 },
    ];
    logSpots.forEach((ls) => {
      const ly = this.getTerrainHeight(ls.x, ls.z);
      const logMesh = new THREE.Mesh(logGeo, trunkMat);
      logMesh.position.set(ls.x, ly + 0.14, ls.z);
      logMesh.rotation.y = ls.rot;
      logMesh.castShadow = true;
      logMesh.receiveShadow = true;
      this.mapGroup.add(logMesh);
    });
  }

  // =========================================================================
  // 3. 军事前哨基地建筑群与战术掩体
  // =========================================================================

  private buildHelipad(): void {
    const groundY = this.getTerrainHeight(0, 0);
    const hpMaps = this.pbrTex.getHelipadMaps();
    const concreteMaps = this.pbrTex.getConcreteBarrierMaps();

    // 1. 嵌入式风化混凝土基座路缘 (比普通圆盘更有厚重建筑结构感)
    const apronGeo = new THREE.CylinderGeometry(9.1, 9.5, 0.36, 8);
    const apronMat = new THREE.MeshStandardMaterial({
      map: concreteMaps.map,
      normalMap: concreteMaps.normalMap,
      roughness: 0.9,
      metalness: 0.06,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.position.set(0, groundY + 0.15, 0);
    apron.receiveShadow = true;
    this.mapGroup.add(apron);

    // 2. PSP 穿孔钢板停机面
    const padGeo = new THREE.CylinderGeometry(8.3, 8.35, 0.08, 24);
    const padMat = new THREE.MeshStandardMaterial({
      map: hpMaps.map,
      normalMap: hpMaps.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: hpMaps.roughnessMap,
      roughness: 0.78,
      metalness: 0.24,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(0, groundY + 0.34, 0);
    pad.receiveShadow = true;
    this.mapGroup.add(pad);

    // 3. 4盏防踩踏低矮滑行道警示地灯
    const cageMat = new THREE.MeshStandardMaterial({ color: 0x262b30, metalness: 0.8, roughness: 0.35 });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const lx = Math.cos(ang) * 8.45;
      const lz = Math.sin(ang) * 8.45;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.12, 8), cageMat);
      base.position.set(lx, groundY + 0.38, lz);
      this.mapGroup.add(base);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), amberMat);
      bulb.position.set(lx, groundY + 0.44, lz);
      this.mapGroup.add(bulb);
    }

    const padBox = new THREE.Box3().setFromObject(pad);
    this.platforms.push({ box: padBox, y: groundY + 0.38 });
  }

  private buildShippingContainers(): void {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x272d34,
      roughness: 0.52,
      metalness: 0.72,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x4b3a27,
      roughness: 0.92,
      metalness: 0.04,
    });
    const camoNetMat = new THREE.MeshStandardMaterial({
      map: this.pbrTex.getCamoNetTex(),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.02,
    });

    const configs = [
      { pos: new THREE.Vector3(-14, 0, 10), rotY: 0.15, color: '#2b4052', label: 'TAC-01 // ARMORY', camo: false },
      { pos: new THREE.Vector3(-14, 2.74, 10), rotY: 0.15, color: '#394731', label: 'TAC-02 // AMMO', camo: true },
      { pos: new THREE.Vector3(15, 0, -8), rotY: -0.32, color: '#543223', label: 'LOG-04 // MEDVAC', camo: false },
      { pos: new THREE.Vector3(15, 2.74, -8), rotY: -0.32, color: '#2d3f4d', label: 'LOG-05 // COMMS', camo: true },
      { pos: new THREE.Vector3(-8, 0, -18), rotY: 1.57, color: '#383b3e', label: 'HQ-07 // TACOPS', camo: false },
      { pos: new THREE.Vector3(18, 0, 14), rotY: 0.78, color: '#4c3f2c', label: 'SEC-09 // RATION', camo: false },
    ];

    configs.forEach((c) => {
      const maps = this.pbrTex.getContainerMaps(c.color, c.label);
      const shellMat = new THREE.MeshStandardMaterial({
        map: maps.map,
        normalMap: maps.normalMap,
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughness: 0.62,
        metalness: 0.42,
      });

      const containerGroup = buildDetailedContainer(
        shellMat,
        frameMat,
        woodMat,
        c.camo ? camoNetMat : undefined
      );
      const actualY = this.getTerrainHeight(c.pos.x, c.pos.z) + c.pos.y;
      containerGroup.position.set(c.pos.x, actualY, c.pos.z);
      containerGroup.rotation.y = c.rotY;
      this.mapGroup.add(containerGroup);

      // 保留精确 OBB/AABB 给人物平台与掩体判定（排除飘悬的伪装网顶部高度偏差）
      const obs = this.registerCover(
        containerGroup,
        { canVault: false, canMantle: true, walkableTop: true, blocksLos: true, blocksBullets: true, surface: 'metal' },
        actualY + 2.74
      );
      this.platforms.push({ box: obs.box, y: actualY + 2.74 });
    });
  }

  /**
   * Type-F 梯形水泥护栏 + HESCO 镀锌铁丝网沙筐阵地交替部署
   */
  private buildBarriersAndHesco(): void {
    const barrierGeo = createTypeFJerseyBarrierGeometry();
    const concreteMaps = this.pbrTex.getConcreteBarrierMaps();
    const barrierMat = new THREE.MeshStandardMaterial({
      map: concreteMaps.map,
      normalMap: concreteMaps.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.88,
      metalness: 0.06,
    });

    const positions = [
      { x: -5, z: 9, rot: 0.2 },
      { x: -2.5, z: 9.5, rot: 0.1 },
      { x: 0, z: 9.8, rot: 0 },
      { x: 2.5, z: 9.5, rot: -0.1 },
      { x: 5, z: 9, rot: -0.2 },
      { x: -8, z: -7, rot: 1.4 },
      { x: -8, z: -4.5, rot: 1.57 },
      { x: 8, z: 4, rot: -1.2 },
      { x: 8, z: 6.5, rot: -1.4 },
    ];

    positions.forEach((p) => {
      const mesh = new THREE.Mesh(barrierGeo, barrierMat);
      const groundY = this.getTerrainHeight(p.x, p.z);
      mesh.position.set(p.x, groundY - 0.02, p.z);
      mesh.rotation.y = p.rot;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.mapGroup.add(mesh);

      this.registerCover(mesh, {
        canVault: true,
        canMantle: false,
        walkableTop: true,
        blocksLos: true,
        blocksBullets: true,
        surface: 'concrete',
      });
    });

    // 新增外围通道 HESCO 艾斯科防爆墙阵位
    const hescoMaps = this.pbrTex.getHescoMaps();
    const hescoMat = new THREE.MeshStandardMaterial({
      map: hescoMaps.map,
      normalMap: hescoMaps.normalMap,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughness: 0.9,
      metalness: 0.12,
    });
    const soilTopMat = new THREE.MeshStandardMaterial({
      map: this.pbrTex.getTerrainMaps().map,
      roughness: 0.96,
    });

    const hescoSpots = [
      { x: 13.5, z: 1.2, rot: -0.35 },
      { x: -13.5, z: -13.2, rot: 0.55 },
      { x: 3.5, z: 19.2, rot: 0.18 },
    ];
    hescoSpots.forEach((hs) => {
      const g = new THREE.Group();
      const gy = this.getTerrainHeight(hs.x, hs.z);
      g.position.set(hs.x, gy, hs.z);
      g.rotation.y = hs.rot;

      // 三连联体防爆框
      for (const ox of [-1.05, 0, 1.05]) {
        const cage = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.22, 1.0), hescoMat);
        cage.position.set(ox, 0.58, 0);
        cage.castShadow = true;
        cage.receiveShadow = true;
        g.add(cage);

        const mound = new THREE.Mesh(new THREE.SphereGeometry(0.46, 8, 6), soilTopMat);
        mound.scale.set(1.05, 0.28, 1.05);
        mound.position.set(ox, 1.19, 0);
        g.add(mound);
      }

      this.mapGroup.add(g);
      this.registerCover(g, {
        canVault: true,
        canMantle: true,
        walkableTop: true,
        blocksLos: true,
        blocksBullets: true,
        surface: 'dirt',
      });
    });
  }

  /**
   * 弧形枕式编织麻袋机枪碉堡 + 钢梁遮阳炮棚与伪装网
   */
  private buildSandbagBunkers(): void {
    const burlapMaps = this.pbrTex.getBurlapSandbagMaps();
    const bagMat = new THREE.MeshStandardMaterial({
      map: burlapMaps.map,
      normalMap: burlapMaps.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughness: 0.94,
      metalness: 0.02,
    });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x433322, roughness: 0.9 });
    const camoMat = new THREE.MeshStandardMaterial({
      map: this.pbrTex.getCamoNetTex(),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.9,
    });

    // 预生成枕状凹陷压扁沙袋造型，替代方形积木块
    const baseBagGeo = new THREE.SphereGeometry(0.42, 8, 5);
    baseBagGeo.scale(1.08, 0.34, 0.56);

    const bunkerPositions = [
      { cx: -8.5, cz: 2.5, angle: 0.4, canopy: true },
      { cx: 8.5, cz: -2.5, angle: -2.6, canopy: true },
      { cx: 0, cz: -11, angle: 1.57, canopy: false },
      { cx: -18, cz: 20, angle: 0.8, canopy: false },
    ];

    bunkerPositions.forEach((b) => {
      const group = new THREE.Group();
      const groundY = this.getTerrainHeight(b.cx, b.cz);
      group.position.set(b.cx, groundY, b.cz);
      group.rotation.y = b.angle;

      const bagParts: THREE.BufferGeometry[] = [];
      for (let layer = 0; layer < 4; layer++) {
        const bagCount = 6 - Math.floor(layer * 0.5);
        for (let i = 0; i < bagCount; i++) {
          const arcAngle = (i - bagCount / 2 + 0.5) * 0.32 + (layer % 2) * 0.14;
          const bGeo = baseBagGeo.clone();
          bGeo.rotateY(arcAngle);
          bGeo.translate(
            Math.sin(arcAngle) * 2.15,
            layer * 0.24 + 0.12,
            Math.cos(arcAngle) * 2.15
          );
          bagParts.push(bGeo);
        }
      }
      const bagsMesh = new THREE.Mesh(normalizeAndMerge(bagParts), bagMat);
      bagsMesh.castShadow = true;
      bagsMesh.receiveShadow = true;
      group.add(bagsMesh);

      if (b.canopy) {
        const postParts: THREE.BufferGeometry[] = [];
        for (const px of [-1.45, 1.45]) {
          const p = new THREE.CylinderGeometry(0.055, 0.065, 2.0, 6);
          p.translate(px, 1.0, 1.5);
          postParts.push(p);
        }
        const ridge = new THREE.CylinderGeometry(0.045, 0.045, 3.2, 6);
        ridge.rotateZ(Math.PI / 2);
        ridge.translate(0, 1.98, 1.5);
        postParts.push(ridge);

        const postMesh = new THREE.Mesh(normalizeAndMerge(postParts), woodMat);
        postMesh.castShadow = true;
        group.add(postMesh);

        const canopy = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.4, 4, 3), camoMat);
        canopy.position.set(0, 2.02, 1.72);
        canopy.rotation.x = -Math.PI / 2 + 0.22;
        canopy.castShadow = true;
        group.add(canopy);
      }

      this.mapGroup.add(group);
      this.registerCover(
        group,
        { canVault: true, canMantle: false, walkableTop: true, blocksLos: true, blocksBullets: true, surface: 'dirt' },
        groundY + 1.15
      );
    });
  }

  private buildGuardTowers(): void {
    const towerConfigs = [
      { x: -18, z: -16, height: 6.8 },
      { x: 18, z: 16, height: 6.8 },
    ];

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4249,
      roughness: 0.52,
      metalness: 0.72,
    });
    const gratingMaps = this.pbrTex.getSteelGratingMaps();
    const floorMat = new THREE.MeshStandardMaterial({
      map: gratingMaps.map,
      normalMap: gratingMaps.normalMap,
      roughness: 0.65,
      metalness: 0.55,
    });
    const burlapMaps = this.pbrTex.getBurlapSandbagMaps();
    const sandbagMat = new THREE.MeshStandardMaterial({
      map: burlapMaps.map,
      normalMap: burlapMaps.normalMap,
      roughness: 0.92,
    });
    const roofMaps = this.pbrTex.getContainerMaps('#3c434a', '');
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofMaps.map,
      normalMap: roofMaps.normalMap,
      roughness: 0.55,
      metalness: 0.55,
    });

    towerConfigs.forEach((t) => {
      const groundY = this.getTerrainHeight(t.x, t.z);
      const { group, beaconMat } = buildDetailedGuardTower(t.height, steelMat, floorMat, sandbagMat, roofMat);
      group.position.set(t.x, groundY, t.z);
      this.towerBeaconMats.push(beaconMat);
      this.mapGroup.add(group);

      const platBox = new THREE.Box3(
        new THREE.Vector3(t.x - 2.15, groundY + t.height, t.z - 2.15),
        new THREE.Vector3(t.x + 2.15, groundY + t.height + 0.35, t.z + 2.15)
      );
      this.platforms.push({ box: platBox, y: groundY + t.height + 0.14 });

      this.createRamp(
        new THREE.Vector3(t.x, groundY, t.z + 5.6),
        new THREE.Vector3(t.x, groundY + t.height + 0.14, t.z + 2.05),
        1.25
      );
    });
  }

  private buildDieselGenerator(): void {
    const group = new THREE.Group();
    const groundY = this.getTerrainHeight(-12, -7);
    group.position.set(-12, groundY, -7);

    const genMaps = this.pbrTex.getContainerMaps('#484f48', 'CAT-GEN // 125KW');
    const bodyMat = new THREE.MeshStandardMaterial({
      map: genMaps.map,
      normalMap: genMaps.normalMap,
      roughness: 0.52,
      metalness: 0.65,
    });
    const skidMat = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.48, metalness: 0.8 });

    // 底部防滑槽钢托架
    const skid = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.16, 2.05), skidMat);
    skid.position.y = 0.08;
    skid.castShadow = true;
    group.add(skid);

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.48, 1.75), bodyMat);
    body.position.y = 0.9;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // 消音排气竖管与隔热防烫网罩
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.35, 10), skidMat);
    pipe.position.set(0.85, 2.18, 0.35);
    pipe.castShadow = true;
    group.add(pipe);

    const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.52, 10), bodyMat);
    muffler.position.set(0.85, 1.98, 0.35);
    group.add(muffler);

    this.mapGroup.add(group);
    const obs = this.registerCover(
      group,
      { canVault: false, canMantle: true, walkableTop: true, blocksLos: true, blocksBullets: true, surface: 'metal' },
      groundY + 1.64
    );
    this.platforms.push({ box: obs.box, y: groundY + 1.64 });
  }

  /**
   * 4 脚斜撑钢格构卫星通信雷达塔（替代单柱圆棍）
   */
  private buildRadarCommsTower(): void {
    const group = new THREE.Group();
    const groundY = this.getTerrainHeight(12, -14);
    group.position.set(12, groundY, -14);

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x4c5661, metalness: 0.78, roughness: 0.38 });
    const parts: THREE.BufferGeometry[] = [];
    const H = 9.4;

    // 4 根斜向收窄桁架主腿
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.CylinderGeometry(0.055, 0.095, H, 6);
        leg.rotateZ(sx * 0.068);
        leg.rotateX(-sz * 0.068);
        leg.translate(sx * 0.52, H * 0.5, sz * 0.52);
        parts.push(leg);
      }
    }
    // 4 道水平围框横梁
    for (let k = 1; k <= 4; k++) {
      const y = k * 2.1;
      const w = 1.68 - k * 0.22;
      for (const sz of [-w * 0.5, w * 0.5]) {
        const b = new THREE.BoxGeometry(w, 0.07, 0.07);
        b.translate(0, y, sz);
        parts.push(b);
      }
      for (const sx of [-w * 0.5, w * 0.5]) {
        const b = new THREE.BoxGeometry(0.07, 0.07, w);
        b.translate(sx, y, 0);
        parts.push(b);
      }
    }

    const mastMesh = new THREE.Mesh(normalizeAndMerge(parts), steelMat);
    mastMesh.castShadow = true;
    group.add(mastMesh);

    // 底座通信机柜
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.4, 0.9),
      new THREE.MeshStandardMaterial({ color: 0x3b443e, roughness: 0.65, metalness: 0.4 })
    );
    cab.position.set(0, 0.7, 0);
    cab.castShadow = true;
    group.add(cab);

    // 抛物面雷达碟（浅球冠，顶点对齐挂点）+ 背部转台 + 外缘加强环 + 馈源杆
    const dishGroup = new THREE.Group();
    dishGroup.position.set(0, H + 0.35, 0);
    const dishR = 2.2;
    const dishTheta = 0.62;
    const dishGeo = new THREE.SphereGeometry(dishR, 28, 6, 0, Math.PI * 2, 0, dishTheta);
    dishGeo.translate(0, -dishR, 0); // 碟心（极点）移到原点，开口朝 -Y
    const dishMat = new THREE.MeshStandardMaterial({
      color: 0xaab2bb,
      roughness: 0.55,
      metalness: 0.45,
      side: THREE.DoubleSide,
    });
    const dishTilt = Math.PI + 0.62; // 开口翻转朝上并前倾
    const dish = new THREE.Mesh(dishGeo, dishMat);
    dish.rotation.x = dishTilt;
    dish.castShadow = true;
    dishGroup.add(dish);

    const rimR = dishR * Math.sin(dishTheta);
    const rimDepth = dishR * (1 - Math.cos(dishTheta));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(rimR, 0.045, 6, 32), steelMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -rimDepth;
    const rimPivot = new THREE.Group();
    rimPivot.rotation.x = dishTilt;
    rimPivot.add(rim);
    dishGroup.add(rimPivot);

    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.42, 10), steelMat);
    turret.position.y = -0.24;
    dishGroup.add(turret);

    // 馈源沿碟轴（局部 (0, cos0.62, sin0.62)）伸至焦点附近
    const axis = new THREE.Vector3(0, Math.cos(0.62), Math.sin(0.62));
    const feedPod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.0, 8), steelMat);
    feedPod.position.copy(axis).multiplyScalar(0.5);
    feedPod.rotation.x = 0.62;
    dishGroup.add(feedPod);
    const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.06, 0.16, 10), steelMat);
    feedHorn.position.copy(axis).multiplyScalar(1.05);
    feedHorn.rotation.x = 0.62;
    dishGroup.add(feedHorn);

    this.radarDish = dishGroup as unknown as THREE.Mesh;
    group.add(dishGroup);

    this.mapGroup.add(group);
    const box = new THREE.Box3(
      new THREE.Vector3(10.8, groundY, -15.2),
      new THREE.Vector3(13.2, groundY + 3.0, -12.8)
    );
    this.registerCover(
      group,
      { canVault: false, canMantle: false, walkableTop: false, blocksLos: true, blocksBullets: true, surface: 'metal' },
      undefined,
      box
    );
  }

  /**
   * 高细节多部件装甲战术越野车 + 羽化软火焰与飘散烟雾 + 木质弹药箱堆
   */
  private buildTacticalVehiclesAndCrates(): void {
    const oliveMaps = this.pbrTex.getContainerMaps('#535f42', '');
    const tanMaps = this.pbrTex.getContainerMaps('#7b6e55', '');

    const oliveMat = new THREE.MeshStandardMaterial({
      map: oliveMaps.map,
      normalMap: oliveMaps.normalMap,
      roughness: 0.58,
      metalness: 0.28,
    });
    const tanScorchedMat = new THREE.MeshStandardMaterial({
      map: tanMaps.map,
      normalMap: tanMaps.normalMap,
      roughness: 0.68,
      metalness: 0.25,
    });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x262a2f, roughness: 0.44, metalness: 0.82 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x162230,
      roughness: 0.12,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: 0.94, metalness: 0.04 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.42, metalness: 0.85 });
    const crateMat = new THREE.MeshStandardMaterial({
      map: this.pbrTex.getBurlapSandbagMaps().map,
      color: 0x6b5235,
      roughness: 0.88,
      metalness: 0.06,
    });

    const truckPositions = [
      { x: 10.5, z: 11.5, rotY: -0.65, burning: true },
      { x: -15.5, z: -2.0, rotY: 1.25, burning: false },
    ];

    truckPositions.forEach((tp) => {
      const gy = this.getTerrainHeight(tp.x, tp.z);
      const truck = buildDetailedTacticalTruck(
        tp.burning ? tanScorchedMat : oliveMat,
        steelMat,
        glassMat,
        tireMat,
        rimMat,
        crateMat,
        tp.burning
      );
      truck.position.set(tp.x, gy, tp.z);
      truck.rotation.y = tp.rotY;

      if (tp.burning) {
        // 引擎盖碳火发光内芯 + 交叉柔边羽化动态火焰片（替代橙色圆球/黄圆锥！）
        const emberMat = new THREE.MeshBasicMaterial({ color: 0xff6b24 });
        const engineGlow = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.72), emberMat);
        engineGlow.position.set(0, 1.22, 1.56);
        truck.add(engineGlow);
        this.hazardEmberMats.push(emberMat);

        const flameMat = new THREE.MeshBasicMaterial({
          map: this.pbrTex.getFlameTongueTexture(),
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const flameGeo = new THREE.PlaneGeometry(1.15, 1.35);
        flameGeo.translate(0, 0.65, 0);

        for (let f = 0; f < 2; f++) {
          const flamePair = new THREE.Group();
          const p1 = new THREE.Mesh(flameGeo, flameMat);
          const p2 = new THREE.Mesh(flameGeo, flameMat);
          p2.rotation.y = Math.PI / 2;
          flamePair.add(p1, p2);
          flamePair.position.set((f - 0.5) * 0.28, 1.15, 1.55 + (f - 0.5) * 0.16);
          flamePair.rotation.y = f * 0.7;
          truck.add(flamePair);
          this.flameSprites.push({ mesh: flamePair, baseScale: 0.85 + f * 0.22, phase: f * 1.9 });
        }

        const worldEnginePos = new THREE.Vector3(0, 1.55, 1.55)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), tp.rotY)
          .add(truck.position);
        this.spawnSoftSmokeEmitter(worldEnginePos, 10);
      }

      this.mapGroup.add(truck);
      this.registerCover(
        truck,
        { canVault: false, canMantle: true, walkableTop: true, blocksLos: true, blocksBullets: true, surface: 'metal' },
        gy + 1.9
      );
    });

    // 军用木质托盘弹药箱堆
    const crateClusters = [
      { x: -4.2, z: -6.5 },
      { x: 6.5, z: -9.0 },
      { x: -11.5, z: 14.5 },
    ];
    crateClusters.forEach((cc) => {
      const g = new THREE.Group();
      const gy = this.getTerrainHeight(cc.x, cc.z);
      g.position.set(cc.x, gy, cc.z);

      const pallet = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 1.3), crateMat);
      pallet.position.set(0.3, 0.06, 0.15);
      pallet.receiveShadow = true;
      g.add(pallet);

      const c1 = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.68, 0.78), crateMat);
      c1.position.set(0, 0.46, 0);
      c1.castShadow = true;
      c1.receiveShadow = true;
      g.add(c1);

      const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.56, 0.68), crateMat);
      c2.position.set(0.76, 0.4, 0.34);
      c2.rotation.y = 0.35;
      c2.castShadow = true;
      g.add(c2);

      const ammoTin = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.32, 0.28),
        oliveMat
      );
      ammoTin.position.set(-0.08, 0.96, 0.05);
      ammoTin.rotation.y = -0.25;
      ammoTin.castShadow = true;
      g.add(ammoTin);

      this.mapGroup.add(g);
      this.registerCover(g, {
        canVault: true,
        canMantle: true,
        walkableTop: true,
        blocksLos: true,
        blocksBullets: true,
        surface: 'dirt',
      });
    });
  }

  /**
   * 交叉羽化纹理柔边黑烟粒子团（彻底告别灰多面体硬块！）
   */
  private spawnSoftSmokeEmitter(origin: THREE.Vector3, count: number): void {
    const smokeTex = this.pbrTex.getSoftSmokeTexture();
    const planeGeo = new THREE.PlaneGeometry(1.85, 1.85);

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const plumeGroup = new THREE.Group();
      const q1 = new THREE.Mesh(planeGeo, mat);
      const q2 = new THREE.Mesh(planeGeo, mat);
      q2.rotation.y = Math.PI / 2;
      const q3 = new THREE.Mesh(planeGeo, mat);
      q3.rotation.x = Math.PI / 2;
      plumeGroup.add(q1, q2, q3);

      const age = (i / count) * 4.4;
      plumeGroup.position.copy(origin);
      this.mapGroup.add(plumeGroup);
      this.smokePlumes.push({
        mesh: plumeGroup,
        mat,
        origin: origin.clone(),
        age,
        maxAge: 4.4,
        driftX: 0.48 + Math.random() * 0.35,
        driftZ: 0.22 + Math.random() * 0.28,
      });
    }
  }

  private buildOutpostFlagpole(): void {
    const x = -7.5;
    const z = 7.5;
    const gy = this.getTerrainHeight(x, z);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.78, roughness: 0.32 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.072, 7.4, 8), poleMat);
    pole.position.set(x, gy + 3.7, z);
    pole.castShadow = true;
    this.mapGroup.add(pole);

    const flagGeo = new THREE.PlaneGeometry(1.9, 1.05, 8, 4);
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      roughness: 0.88,
      side: THREE.DoubleSide,
    });
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(x + 0.95, gy + 6.7, z);
    this.flagMesh = flag;
    this.mapGroup.add(flag);
  }

  private buildPerimeterSecurity(): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x3b2b1d, roughness: 0.9 });
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x5b626c, metalness: 0.72, roughness: 0.45 });

    const ringPosts: THREE.Vector3[] = [];
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2;
      if (Math.abs(angle) < 0.35 || Math.abs(angle - Math.PI) < 0.35) continue;
      const x = Math.cos(angle) * 22.2;
      const z = Math.sin(angle) * 22.2;
      const groundY = this.getTerrainHeight(x, z);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 1.75, 6), postMat);
      post.position.set(x, groundY + 0.85, z);
      post.rotation.z = (Math.random() - 0.5) * 0.14;
      post.castShadow = true;
      this.mapGroup.add(post);
      ringPosts.push(new THREE.Vector3(x, groundY + 1.35, z));
    }

    // 相邻界桩间拉设铁丝缆绳，组成完整周界隔离带
    for (let i = 0; i < ringPosts.length - 1; i++) {
      const a = ringPosts[i];
      const b = ringPosts[i + 1];
      const d = a.distanceTo(b);
      if (d > 9.5) continue;
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, d, 4), wireMat);
      cable.position.addVectors(a, b).multiplyScalar(0.5);
      cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(b, a).normalize());
      this.mapGroup.add(cable);
    }
  }

  private buildMilitaryFloodlights(): void {
    const configs = [
      { x: -14, z: 12 },
      { x: 14, z: -10 },
    ];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c343d, metalness: 0.72, roughness: 0.42 });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xffecd2, side: THREE.DoubleSide });

    configs.forEach((c) => {
      const groundY = this.getTerrainHeight(c.x, c.z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 5.6, 8), poleMat);
      pole.position.set(c.x, groundY + 2.8, c.z);
      pole.castShadow = true;
      this.mapGroup.add(pole);

      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.08), poleMat);
      crossbar.position.set(c.x, groundY + 5.6, c.z);
      this.mapGroup.add(crossbar);

      for (const ox of [-0.36, 0.36]) {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.34), poleMat);
        housing.position.set(c.x + ox, groundY + 5.72, c.z);
        housing.rotation.x = 0.25;
        this.mapGroup.add(housing);

        const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.16), lensMat);
        lens.position.set(c.x + ox, groundY + 5.62, c.z + 0.14);
        lens.rotation.x = Math.PI / 2 + 0.25;
        this.mapGroup.add(lens);
      }
    });
  }

  /**
   * 真实带加强筋旋压铁桶与金属堵头的可爆燃料桶（消除卡通鲜红塑胶桶）
   */
  private buildExplosiveBarrels(): void {
    const barrelConfigs = [
      new THREE.Vector3(-6, 0, 8),
      new THREE.Vector3(7, 0, 7),
      new THREE.Vector3(12, 0, -4),
      new THREE.Vector3(-10, 0, -12),
      new THREE.Vector3(3, 0, -9),
      new THREE.Vector3(-22, 0, 16),
    ];

    const barrelGeo = createRibbedBarrelGeometry();
    const hazardMaps = this.pbrTex.getFuelBarrelMaps('#7c241c', 'JP-8 // FLAMMABLE');
    const barrelMat = new THREE.MeshStandardMaterial({
      map: hazardMaps.map,
      normalMap: hazardMaps.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.48,
      metalness: 0.56,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x333840, metalness: 0.85, roughness: 0.35 });

    barrelConfigs.forEach((pos) => {
      const group = new THREE.Group();
      const groundY = this.getTerrainHeight(pos.x, pos.z);
      group.position.set(pos.x, groundY, pos.z);

      const body = new THREE.Mesh(barrelGeo, barrelMat);
      body.rotation.y = Math.random() * Math.PI * 2;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      const bungLarge = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.035, 8), capMat);
      bungLarge.position.set(0.16, 1.015, 0.08);
      group.add(bungLarge);

      const bungSmall = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 8), capMat);
      bungSmall.position.set(-0.15, 1.015, -0.09);
      group.add(bungSmall);

      this.mapGroup.add(group);
      this.barrels.push({
        mesh: group,
        pos: group.position,
        hp: 40,
        isDead: false,
      });
    });
  }

  private buildJumpPads(): void {
    const padLocations = [
      new THREE.Vector3(-12, 0, 0),
      new THREE.Vector3(12, 0, 0),
      new THREE.Vector3(0, 0, 14),
      new THREE.Vector3(-18, 0, -8),
    ];

    const gratingMaps = this.pbrTex.getSteelGratingMaps();
    const baseMat = new THREE.MeshStandardMaterial({
      map: gratingMaps.map,
      normalMap: gratingMaps.normalMap,
      color: 0x4b5563,
      metalness: 0.72,
      roughness: 0.38,
    });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

    padLocations.forEach((loc) => {
      const groundY = this.getTerrainHeight(loc.x, loc.z);
      const actualPos = new THREE.Vector3(loc.x, groundY + 0.1, loc.z);
      this.jumpPads.push(actualPos);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.32, 0.2, 16), baseMat);
      base.position.set(loc.x, groundY + 0.1, loc.z);
      base.receiveShadow = true;
      this.mapGroup.add(base);

      const ringGeo = new THREE.TorusGeometry(0.84, 0.065, 8, 24);
      ringGeo.rotateX(Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(loc.x, groundY + 0.21, loc.z);
      this.mapGroup.add(ring);
    });
  }

  private buildTacticalVerticality(): void {
    const groundY1 = this.getTerrainHeight(-14, 4);
    this.createRamp(
      new THREE.Vector3(-14, groundY1, 4),
      new THREE.Vector3(-14, groundY1 + 2.74, 8.8),
      1.6
    );

    const groundY2 = this.getTerrainHeight(15, -14);
    this.createRamp(
      new THREE.Vector3(15, groundY2, -14),
      new THREE.Vector3(15, groundY2 + 2.74, -9.2),
      1.6
    );

    this.createCatwalk(
      new THREE.Vector3(-14, groundY1 + 2.74, 11.2),
      new THREE.Vector3(-8, groundY1 + 2.74, 11.2),
      1.2
    );
  }

  private createRamp(start: THREE.Vector3, end: THREE.Vector3, width: number): void {
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);

    const gratingMaps = this.pbrTex.getSteelGratingMaps();
    const horiz = Math.sqrt(dir.x * dir.x + dir.z * dir.z);
    const slopeAngle = Math.atan2(end.y - start.y, horiz);
    const yaw = Math.atan2(dir.x, dir.z);
    const rampMat = new THREE.MeshStandardMaterial({
      map: gratingMaps.map,
      normalMap: gratingMaps.normalMap,
      roughness: 0.58,
      metalness: 0.62,
    });

    let rampMesh: THREE.Mesh;
    if (slopeAngle > 0.7) {
      // 陡坡（哨塔登塔通道）：用踏板 + 双侧斜梁 + 扶手的钢梯替代整块黑色斜板
      const rise = end.y - start.y;
      const steps = Math.max(4, Math.ceil(rise / 0.24));
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const tread = new THREE.BoxGeometry(width, 0.05, (horiz / steps) * 1.25);
        tread.translate(0, rise * t - rise * 0.5, horiz * t - horiz * 0.5);
        parts.push(tread);
      }
      for (const sx of [-1, 1]) {
        const stringer = new THREE.BoxGeometry(0.06, 0.2, len);
        stringer.rotateX(-slopeAngle);
        stringer.translate(sx * (width * 0.5 + 0.03), 0, 0);
        parts.push(stringer);
        const rail = new THREE.CylinderGeometry(0.025, 0.025, len, 6);
        rail.rotateX(Math.PI / 2 - slopeAngle);
        rail.translate(sx * (width * 0.5 + 0.03), 0.9, 0);
        parts.push(rail);
        for (const t of [0.08, 0.5, 0.92]) {
          const post = new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6);
          post.translate(sx * (width * 0.5 + 0.03), rise * t - rise * 0.5 + 0.45, horiz * t - horiz * 0.5);
          parts.push(post);
        }
      }
      rampMesh = new THREE.Mesh(normalizeAndMerge(parts), rampMat);
      rampMesh.position.copy(mid);
      rampMesh.rotation.y = yaw;
    } else {
      const rampGeo = new THREE.BoxGeometry(width, 0.15, len);
      rampMesh = new THREE.Mesh(rampGeo, rampMat);
      rampMesh.position.copy(mid);
      rampMesh.rotation.order = 'YXZ';
      rampMesh.rotation.y = yaw;
      rampMesh.rotation.x = -slopeAngle;
    }
    rampMesh.castShadow = true;
    rampMesh.receiveShadow = true;
    this.mapGroup.add(rampMesh);

    this.ramps.push({
      startX: start.x,
      startZ: start.z,
      startY: start.y,
      endX: end.x,
      endZ: end.z,
      endY: end.y,
      halfWidth: width * 0.55,
    });
  }

  private createCatwalk(from: THREE.Vector3, to: THREE.Vector3, width: number): void {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);

    const gratingMaps = this.pbrTex.getSteelGratingMaps();
    const geo = new THREE.BoxGeometry(width, 0.15, len);
    const mat = new THREE.MeshStandardMaterial({
      map: gratingMaps.map,
      normalMap: gratingMaps.normalMap,
      roughness: 0.62,
      metalness: 0.58,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    mesh.rotation.y = Math.atan2(dir.x, dir.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.mapGroup.add(mesh);

    const box = new THREE.Box3().setFromObject(mesh);
    this.platforms.push({ box, y: mid.y + 0.08 });
  }

  private registerCover(
    mesh: THREE.Object3D,
    tags: ObstacleTags,
    maxYOverride?: number,
    explicitBox?: THREE.Box3
  ): CoverObstacle {
    const { obb, aabb } = createObbFromObject(mesh, maxYOverride, explicitBox);
    const item: CoverObstacle = { mesh, box: aabb, obb, tags };
    this.covers.push(item);
    return item;
  }

  // =========================================================================
  // 4. 地形高度与水平掩体平滑推挤碰撞解算
  // =========================================================================

  public getFloorHeightAt(x: number, z: number, currentY: number): number {
    let floorY = this.getTerrainHeight(x, z);

    for (const ramp of this.ramps) {
      const vX = ramp.endX - ramp.startX;
      const vZ = ramp.endZ - ramp.startZ;
      const segLenSq = vX * vX + vZ * vZ;
      if (segLenSq < 0.001) continue;

      const pX = x - ramp.startX;
      const pZ = z - ramp.startZ;
      const proj = (pX * vX + pZ * vZ) / segLenSq;

      if (proj >= -0.05 && proj <= 1.05) {
        const perpDistSq = pX * pX + pZ * pZ - proj * proj * segLenSq;
        if (perpDistSq <= ramp.halfWidth * ramp.halfWidth) {
          const rampY = ramp.startY + proj * (ramp.endY - ramp.startY);
          if (currentY >= rampY - 0.75) {
            floorY = Math.max(floorY, rampY);
          }
        }
      }
    }

    for (const plat of this.platforms) {
      if (
        x >= plat.box.min.x - 0.25 &&
        x <= plat.box.max.x + 0.25 &&
        z >= plat.box.min.z - 0.25 &&
        z <= plat.box.max.z + 0.25
      ) {
        if (currentY >= plat.y - 0.75) {
          floorY = Math.max(floorY, plat.y);
        }
      }
    }

    const obbTopY = getWalkableObstacleTop(x, z, currentY, this.covers);
    if (obbTopY > floorY) floorY = obbTopY;

    return floorY;
  }

  public resolveHorizontalCollision(pos: THREE.Vector3, radius = 0.42, height = 1.65): void {
    resolveCylinderObb(pos, radius, height, this.covers);
  }

  public isBlockedHorizontal(pos: THREE.Vector3, radius = 0.42, height = 1.65): boolean {
    return isCylinderBlockedByObb(pos, radius, height, this.covers);
  }

  public hasHeadroomAt(pos: THREE.Vector3, targetHeight: number, radius = 0.34): boolean {
    return checkHeadroomObb(pos, targetHeight, this.covers, radius);
  }

  public raycastWorld(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    filter: 'los' | 'bullet' | 'camera' = 'los'
  ): WorldRayHit | null {
    return raycastObbWorld(origin, dir, maxDist, this.covers, (px, pz) => this.getTerrainHeight(px, pz), filter);
  }

  public hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dir = this.tmpLosDir.subVectors(to, from);
    const dist = dir.length();
    if (dist < 0.1) return true;
    dir.divideScalar(dist);
    const hit = this.raycastWorld(from, dir, dist - 0.15, 'los');
    return hit === null;
  }

  public probeTraversal(
    pos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    isGrounded: boolean,
    maxReach = 1.15
  ): TraversalCandidate | null {
    return probeObbTraversal(
      pos,
      forwardDir,
      isGrounded,
      this.covers,
      (x, z, cy) => this.getFloorHeightAt(x, z, cy),
      maxReach
    );
  }

  public resetBarrels(): void {
    for (const b of this.barrels) {
      b.hp = 40;
      b.isDead = false;
      b.mesh.visible = true;
    }
  }

  public setVisible(visible: boolean): void {
    this.mapGroup.visible = visible;
  }

  public getConcealmentAt(pos: THREE.Vector3, stance: Stance): number {
    return this.grassGrid.getConcealmentAt(pos, stance, this.covers);
  }

  private buildTowerVolumetricCones(): void {
    const positions = [
      { x: -18, z: -16, h: 9.2, yaw: 0.78 },
      { x: 18, z: 16, h: 9.2, yaw: -2.35 },
    ];
    const coneGeo = new THREE.ConeGeometry(4.2, 22, 16, 1, true);
    coneGeo.translate(0, -11, 0);
    // 光束沿长度衰减（锥尖 v=1 亮 -> 开口 v=0 透明），避免出现硬边灰色楔形面
    const fadeCanvas = document.createElement('canvas');
    fadeCanvas.width = 4;
    fadeCanvas.height = 128;
    const fctx = fadeCanvas.getContext('2d')!;
    const fGrad = fctx.createLinearGradient(0, 0, 0, 128);
    fGrad.addColorStop(0, '#ffffff');
    fGrad.addColorStop(0.35, '#555555');
    fGrad.addColorStop(1, '#000000');
    fctx.fillStyle = fGrad;
    fctx.fillRect(0, 0, 4, 128);
    const fadeTex = new THREE.CanvasTexture(fadeCanvas);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffeed2,
      alphaMap: fadeTex,
      transparent: true,
      opacity: 0.035,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });

    positions.forEach((p) => {
      const gy = this.getTerrainHeight(p.x, p.z);
      const pivot = new THREE.Group();
      pivot.position.set(p.x, gy + p.h, p.z);
      pivot.rotation.y = p.yaw;

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.rotation.x = 0.95;
      pivot.add(cone);

      this.mapGroup.add(pivot);
      this.floodCones.push(pivot);
    });
  }

  private buildRazorWireRoadblocks(): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 0.92 });
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.82, roughness: 0.36 });

    const spots = [
      { x: 14.5, z: 4.5, rot: 0.3 },
      { x: -15.5, z: -9.5, rot: -0.4 },
      { x: 2.5, z: 21.5, rot: 1.45 },
    ];

    spots.forEach((s) => {
      const g = new THREE.Group();
      const y = this.getTerrainHeight(s.x, s.z);
      g.position.set(s.x, y, s.z);
      g.rotation.y = s.rot;

      const beamGeo = new THREE.BoxGeometry(0.09, 1.55, 0.09);
      [-1.0, 1.0].forEach((ox) => {
        const b1 = new THREE.Mesh(beamGeo, woodMat);
        b1.position.set(ox, 0.62, 0);
        b1.rotation.x = 0.55;
        b1.castShadow = true;
        g.add(b1);

        const b2 = new THREE.Mesh(beamGeo, woodMat);
        b2.position.set(ox, 0.62, 0);
        b2.rotation.x = -0.55;
        b2.castShadow = true;
        g.add(b2);
      });

      const wireGeo = new THREE.TorusGeometry(0.32, 0.016, 6, 14);
      for (let i = -0.9; i <= 0.9; i += 0.32) {
        const ring = new THREE.Mesh(wireGeo, wireMat);
        ring.position.set(i, 0.66, 0);
        ring.rotation.y = Math.PI / 2;
        g.add(ring);
      }

      this.mapGroup.add(g);
      this.registerCover(g, {
        canVault: false,
        canMantle: false,
        walkableTop: false,
        blocksLos: false,
        blocksBullets: false,
        surface: 'metal',
      });
    });
  }

  // =========================================================================
  // 5. 逐帧风场摇曳、火焰摇曳、柔边烟羽与雷达旋转
  // =========================================================================

  public update(delta: number): void {
    this.animTimer += delta;
    const t = this.animTimer;
    this.windTimeUniform.value = t;

    for (let i = 0; i < this.floodCones.length; i++) {
      this.floodCones[i].rotation.y = Math.sin(t * (0.55 + i * 0.15) + i * 2.1) * 0.65;
    }

    const flashBright = Math.sin(t * 5.2) > 0.4;
    for (let i = 0; i < this.towerBeaconMats.length; i++) {
      this.towerBeaconMats[i].color.setHex(flashBright ? 0xff4040 : 0x551111);
    }

    const emberMix = 0.68 + 0.32 * Math.sin(t * 14);
    for (let i = 0; i < this.hazardEmberMats.length; i++) {
      this.hazardEmberMats[i].color.setRGB(1.0 * emberMix, 0.42 * emberMix, 0.12 * emberMix);
    }

    for (let i = 0; i < this.flameSprites.length; i++) {
      const f = this.flameSprites[i];
      const pulse = 0.85 + 0.28 * Math.sin(t * 13.5 + f.phase);
      const sway = Math.sin(t * 9.0 + f.phase) * 0.1;
      f.mesh.scale.set(f.baseScale * (0.9 + pulse * 0.15), f.baseScale * pulse, f.baseScale * (0.9 + pulse * 0.15));
      f.mesh.rotation.z = sway;
    }

    if (this.radarDish) {
      this.radarDish.rotation.y += delta * 0.45;
    }

    if (this.flagMesh) {
      this.flagMesh.rotation.y = Math.sin(t * 2.8) * 0.16;
    }

    for (let i = 0; i < this.smokePlumes.length; i++) {
      const p = this.smokePlumes[i];
      p.age += delta;
      if (p.age >= p.maxAge) p.age -= p.maxAge;
      const ratio = p.age / p.maxAge;
      p.mesh.position.set(
        p.origin.x + p.driftX * p.age,
        p.origin.y + ratio * 7.2,
        p.origin.z + p.driftZ * p.age
      );
      const scale = 0.72 + ratio * 2.35;
      p.mesh.scale.set(scale, scale * 0.92, scale);
      p.mesh.rotation.y += delta * 0.65;
      p.mat.opacity = Math.sin(ratio * Math.PI) * 0.44;
    }

    const pos = this.particlePositions;
    for (let i = 0; i < pos.length / 3; i++) {
      pos[i * 3] += delta * 1.4;
      pos[i * 3 + 1] += Math.sin(t + i) * delta * 0.35;
      pos[i * 3 + 2] += delta * 0.8;

      if (pos[i * 3] > 55) pos[i * 3] = -55;
      if (pos[i * 3 + 2] > 55) pos[i * 3 + 2] = -55;
    }
    this.dustParticles.geometry.attributes.position.needsUpdate = true;
  }
}

export { CyberArena as TacticalWarzone };
