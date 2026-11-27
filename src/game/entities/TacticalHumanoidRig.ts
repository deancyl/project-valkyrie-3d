import * as THREE from 'three';
import { PbrTextureLibrary } from '../world/PbrTextures';

export type HitZone = 'head' | 'torso' | 'limb' | 'shield' | 'weakpoint';
export type FactionId = 'tactical_camo' | 'pmc_dark' | 'cs_ct' | 'cs_t' | 'farcry_cult';
export type RigRole = 'rusher' | 'soldier' | 'shield_mech' | 'boss';

export interface HumanoidPreset {
  role: RigRole;
  faction: FactionId;
  scale: number;
  helmetStyle: 'cap_mask' | 'fast_nvg' | 'riot_heavy' | 'eod_boss';
  weaponStyle: 'smg' | 'rifle' | 'pistol_smg' | 'minigun';
  hasShield: boolean;
  hasWeakpointPack: boolean;
  hasMortarPod: boolean;
}

export interface RigAnimState {
  alertState: 'unaware' | 'alert' | 'combat';
  moveSpeed: number;
  isStunned: boolean;
  isFrozen: boolean;
  hitFlinchProgress: number;
  shootRecoil: number;
  phase?: number;
  mortarLiftProgress?: number;
}

const DEFAULT_PRESETS: Record<RigRole, Omit<HumanoidPreset, 'faction'>> = {
  rusher: {
    role: 'rusher',
    scale: 0.94,
    helmetStyle: 'cap_mask',
    weaponStyle: 'smg',
    hasShield: false,
    hasWeakpointPack: false,
    hasMortarPod: false,
  },
  soldier: {
    role: 'soldier',
    scale: 1.0,
    helmetStyle: 'fast_nvg',
    weaponStyle: 'rifle',
    hasShield: false,
    hasWeakpointPack: false,
    hasMortarPod: false,
  },
  shield_mech: {
    role: 'shield_mech',
    scale: 1.12,
    helmetStyle: 'riot_heavy',
    weaponStyle: 'pistol_smg',
    hasShield: true,
    hasWeakpointPack: true,
    hasMortarPod: false,
  },
  boss: {
    role: 'boss',
    scale: 1.32,
    helmetStyle: 'eod_boss',
    weaponStyle: 'minigun',
    hasShield: false,
    hasWeakpointPack: true,
    hasMortarPod: true,
  },
};

const FACTION_DEFAULT: Record<RigRole, FactionId> = {
  rusher: 'tactical_camo',
  soldier: 'tactical_camo',
  shield_mech: 'pmc_dark',
  boss: 'farcry_cult',
};

const noopRaycast = (): void => {};

function tagHitZone(mesh: THREE.Object3D, hitZone: HitZone, enemyRoot: THREE.Group, meshName?: string): void {
  mesh.userData.hitZone = hitZone;
  mesh.userData.enemyRoot = enemyRoot;
  if (meshName) mesh.name = meshName;
}

function markDecorative(mesh: THREE.Object3D, enemyRoot: THREE.Group): void {
  mesh.userData.enemyRoot = enemyRoot;
  mesh.raycast = noopRaycast;
}

/**
 * 共享几何与材质资源池（避免每生成一个敌兵重复分配显存与纹理）
 */
class RigResourceCache {
  public readonly pbr = new PbrTextureLibrary();

  // 基础躯干/四肢/头盔/装备共享几何体
  public readonly thighGeo = new THREE.BoxGeometry(0.16, 0.42, 0.17);
  public readonly shinGeo = new THREE.BoxGeometry(0.14, 0.36, 0.15);
  public readonly bootGeo = new THREE.BoxGeometry(0.15, 0.12, 0.24);
  public readonly kneeGeo = new THREE.BoxGeometry(0.15, 0.09, 0.06);
  public readonly pouchGeo = new THREE.BoxGeometry(0.06, 0.12, 0.09);

  public readonly pelvisGeo = new THREE.BoxGeometry(0.36, 0.14, 0.24);
  public readonly chestGeo = new THREE.BoxGeometry(0.42, 0.48, 0.26);
  public readonly vestPlateGeo = new THREE.BoxGeometry(0.38, 0.34, 0.3);
  public readonly collarGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.11, 10);
  public readonly shoulderPadGeo = new THREE.BoxGeometry(0.15, 0.14, 0.18);

  public readonly headGeo = new THREE.BoxGeometry(0.22, 0.24, 0.24);
  public readonly neckGeo = new THREE.CylinderGeometry(0.065, 0.075, 0.1, 10);
  public readonly visorGeo = new THREE.BoxGeometry(0.18, 0.052, 0.045);

  public readonly upperArmGeo = new THREE.BoxGeometry(0.12, 0.27, 0.13);
  public readonly forearmGeo = new THREE.BoxGeometry(0.105, 0.25, 0.11);
  public readonly gloveGeo = new THREE.BoxGeometry(0.09, 0.09, 0.1);

  // 武器/头饰共享几何
  public readonly capDomeGeo = new THREE.BoxGeometry(0.235, 0.12, 0.25);
  public readonly capBrimGeo = new THREE.BoxGeometry(0.21, 0.025, 0.13);
  public readonly maskGeo = new THREE.BoxGeometry(0.21, 0.11, 0.23);
  public readonly helmetGeo = new THREE.BoxGeometry(0.26, 0.17, 0.27);
  public readonly nvgMountGeo = new THREE.BoxGeometry(0.07, 0.05, 0.05);
  public readonly nvgTubeGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.08, 8);
  public readonly riotHelmetGeo = new THREE.BoxGeometry(0.28, 0.24, 0.29);
  public readonly eodHelmGeo = new THREE.BoxGeometry(0.32, 0.28, 0.32);

  public readonly gunRecGeo = new THREE.BoxGeometry(0.065, 0.085, 0.32);
  public readonly barrelGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.32, 8);
  public readonly smgBarrelGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.18, 8);
  public readonly magGeo = new THREE.BoxGeometry(0.036, 0.14, 0.055);
  public readonly stockGeo = new THREE.BoxGeometry(0.048, 0.09, 0.18);
  public readonly opticGeo = new THREE.BoxGeometry(0.045, 0.045, 0.11);

  public readonly minigunBodyGeo = new THREE.BoxGeometry(0.15, 0.16, 0.42);
  public readonly minigunBarrelGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.56, 8);
  public readonly minigunRingGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.03, 12);

  public readonly shieldBodyGeo = new THREE.BoxGeometry(0.82, 1.18, 0.055);
  public readonly shieldFrameGeo = new THREE.BoxGeometry(0.86, 0.1, 0.075);
  public readonly shieldGlassGeo = new THREE.BoxGeometry(0.46, 0.13, 0.04);

  public readonly packGeo = new THREE.BoxGeometry(0.28, 0.36, 0.16);
  public readonly weakTankGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.32, 12);
  public readonly bossPackGeo = new THREE.BoxGeometry(0.4, 0.46, 0.24);
  public readonly bossCoreGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.28, 12);
  public readonly mortarPodGeo = new THREE.BoxGeometry(0.18, 0.18, 0.38);
  public readonly mortarTubeGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.36, 10);
  public readonly bossFinGeo = new THREE.BoxGeometry(0.04, 0.26, 0.18);

  // 共享三态护目镜材质（按兵引用切换，零串色、零 per-unit 克隆）
  public readonly visorPatrolMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
  public readonly visorAlertMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  public readonly visorCombatMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  public readonly visorOverdriveMat = new THREE.MeshBasicMaterial({ color: 0xffedd5 });

  public readonly gunMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    metalness: 0.78,
    roughness: 0.34,
  });
  public readonly darkBootMat = new THREE.MeshStandardMaterial({
    color: 0x191b1f,
    metalness: 0.2,
    roughness: 0.82,
  });
  public readonly shieldGlassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    metalness: 0.25,
    roughness: 0.15,
    transparent: true,
    opacity: 0.42,
  });
  public readonly weakpointGlowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 1.4,
    roughness: 0.28,
    metalness: 0.4,
  });
  public readonly bossOverdriveGlowMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xdc2626,
    emissiveIntensity: 1.9,
    roughness: 0.25,
    metalness: 0.45,
  });

  private factionMaterials = new Map<
    FactionId,
    { fabric: THREE.MeshStandardMaterial; armor: THREE.MeshStandardMaterial }
  >();

  public getFactionMaterials(faction: FactionId): {
    fabric: THREE.MeshStandardMaterial;
    armor: THREE.MeshStandardMaterial;
  } {
    const cached = this.factionMaterials.get(faction);
    if (cached) return cached;

    const fabricVariant =
      faction === 'tactical_camo'
        ? 'camo'
        : faction === 'pmc_dark'
          ? 'dark'
          : faction === 'cs_ct'
            ? 'ct'
            : faction === 'cs_t'
              ? 't'
              : 'cult';

    const armorTint =
      faction === 'tactical_camo'
        ? 'olive'
        : faction === 'pmc_dark'
          ? 'charcoal'
          : faction === 'cs_ct'
            ? 'navy'
            : faction === 'cs_t'
              ? 'olive'
              : 'crimson';

    const fallbackColors: Record<FactionId, { fabric: number; armor: number }> = {
      tactical_camo: { fabric: 0x4b553b, armor: 0x32382c },
      pmc_dark: { fabric: 0x252a32, armor: 0x1b2029 },
      cs_ct: { fabric: 0x26364d, armor: 0x1d2838 },
      cs_t: { fabric: 0x6c5a42, armor: 0x3d352a },
      farcry_cult: { fabric: 0x4a3430, armor: 0x361e20 },
    };

    const fabMaps = this.pbr.getTacticalFabricMaps(fabricVariant);
    const armMaps = this.pbr.getArmorPlateMaps(armorTint);

    const fabric = new THREE.MeshStandardMaterial({
      color: fabMaps ? 0xffffff : fallbackColors[faction].fabric,
      map: fabMaps?.map ?? null,
      normalMap: fabMaps?.normalMap ?? null,
      roughnessMap: fabMaps?.roughnessMap ?? null,
      roughness: 0.86,
      metalness: 0.08,
    });

    const armor = new THREE.MeshStandardMaterial({
      color: armMaps ? 0xffffff : fallbackColors[faction].armor,
      map: armMaps?.map ?? null,
      normalMap: armMaps?.normalMap ?? null,
      roughnessMap: armMaps?.roughnessMap ?? null,
      roughness: 0.52,
      metalness: 0.42,
    });

    const pair = { fabric, armor };
    this.factionMaterials.set(faction, pair);
    return pair;
  }
}

let sharedCache: RigResourceCache | null = null;
function getCache(): RigResourceCache {
  if (!sharedCache) sharedCache = new RigResourceCache();
  return sharedCache;
}

/**
 * 参数化高精度战术人形骨架（统一驱动冲锋兵、步枪兵、防爆盾兵与重甲 Boss）
 * 局部坐标约定：+Z 前向，+Y 向上，-X 角色右臂/主枪，+X 角色左臂/防爆盾
 */
export class TacticalHumanoidRig {
  public readonly preset: HumanoidPreset;
  public readonly root: THREE.Group;

  public readonly hipsPivot = new THREE.Group();
  public readonly torsoPivot = new THREE.Group();
  public readonly neckPivot = new THREE.Group();
  public readonly headPivot = new THREE.Group();

  public readonly leftThighPivot = new THREE.Group();
  public readonly leftShinPivot = new THREE.Group();
  public readonly rightThighPivot = new THREE.Group();
  public readonly rightShinPivot = new THREE.Group();

  public readonly rightShoulderPivot = new THREE.Group();
  public readonly rightForearmPivot = new THREE.Group();
  public readonly weaponSocket = new THREE.Group();
  public readonly muzzleSocket = new THREE.Object3D();

  public readonly leftShoulderPivot = new THREE.Group();
  public readonly leftForearmPivot = new THREE.Group();
  public readonly offhandSocket = new THREE.Group();

  public readonly shoulderMortarPivot = new THREE.Group();
  public readonly mortarSocket = new THREE.Object3D();
  public readonly phaseFins: THREE.Object3D[] = [];
  public minigunRotor: THREE.Group | null = null;

  public readonly visorMeshes: THREE.Mesh[] = [];
  public readonly overdriveMeshes: THREE.Mesh[] = [];

  private walkPhase = Math.random() * Math.PI * 2;
  private scanPhase = Math.random() * Math.PI * 2;
  private currentRecoil = 0;
  private lastAlertVisual: 'unaware' | 'alert' | 'combat' | 'overdrive' | null = null;

  constructor(role: RigRole, faction?: FactionId, weaponOverride?: HumanoidPreset['weaponStyle']) {
    const base = DEFAULT_PRESETS[role];
    this.preset = {
      ...base,
      weaponStyle: weaponOverride ?? base.weaponStyle,
      faction: faction ?? FACTION_DEFAULT[role],
    };

    this.root = new THREE.Group();
    this.root.scale.setScalar(this.preset.scale);
    this.buildSkeleton();
    this.setAlertVisual('unaware');
    this.updateAnimation(0.016, {
      alertState: 'unaware',
      moveSpeed: 0,
      isStunned: false,
      isFrozen: false,
      hitFlinchProgress: 0,
      shootRecoil: 0,
    });
  }

  private buildSkeleton(): void {
    const c = getCache();
    const { fabric, armor } = c.getFactionMaterials(this.preset.faction);

    // === 髋关节根 ===
    this.hipsPivot.position.set(0, 0.88, 0);
    this.root.add(this.hipsPivot);

    // === 双腿 (+X 左腿, -X 右腿) ===
    const buildLeg = (sideX: number, thighPivot: THREE.Group, shinPivot: THREE.Group) => {
      thighPivot.position.set(sideX, 0, 0);
      this.hipsPivot.add(thighPivot);

      const thighMesh = new THREE.Mesh(c.thighGeo, fabric);
      thighMesh.position.set(0, -0.21, 0);
      thighMesh.castShadow = true;
      tagHitZone(thighMesh, 'limb', this.root, 'enemy_limb');
      thighPivot.add(thighMesh);

      const pouch = new THREE.Mesh(c.pouchGeo, armor);
      pouch.position.set(sideX > 0 ? 0.095 : -0.095, -0.19, 0.01);
      markDecorative(pouch, this.root);
      thighPivot.add(pouch);

      shinPivot.position.set(0, -0.42, 0);
      thighPivot.add(shinPivot);

      const knee = new THREE.Mesh(c.kneeGeo, armor);
      knee.position.set(0, -0.02, 0.085);
      markDecorative(knee, this.root);
      shinPivot.add(knee);

      const shinMesh = new THREE.Mesh(c.shinGeo, fabric);
      shinMesh.position.set(0, -0.18, 0);
      shinMesh.castShadow = true;
      tagHitZone(shinMesh, 'limb', this.root, 'enemy_limb');
      shinPivot.add(shinMesh);

      const bootMesh = new THREE.Mesh(c.bootGeo, c.darkBootMat);
      bootMesh.position.set(0, -0.4, 0.04);
      bootMesh.castShadow = true;
      tagHitZone(bootMesh, 'limb', this.root, 'enemy_limb');
      shinPivot.add(bootMesh);
    };

    buildLeg(0.11, this.leftThighPivot, this.leftShinPivot);
    buildLeg(-0.11, this.rightThighPivot, this.rightShinPivot);

    // === 躯干与防弹背心 ===
    this.torsoPivot.position.set(0, 0.04, 0);
    this.hipsPivot.add(this.torsoPivot);

    const pelvis = new THREE.Mesh(c.pelvisGeo, armor);
    pelvis.position.set(0, -0.02, 0);
    tagHitZone(pelvis, 'torso', this.root, 'enemy_torso');
    this.torsoPivot.add(pelvis);

    const chest = new THREE.Mesh(c.chestGeo, fabric);
    chest.position.set(0, 0.25, 0);
    chest.castShadow = true;
    tagHitZone(chest, 'torso', this.root, 'enemy_torso');
    this.torsoPivot.add(chest);

    const vest = new THREE.Mesh(c.vestPlateGeo, armor);
    vest.position.set(0, 0.28, 0.01);
    vest.castShadow = true;
    tagHitZone(vest, 'torso', this.root, 'enemy_torso');
    this.torsoPivot.add(vest);

    if (this.preset.role === 'boss' || this.preset.role === 'shield_mech') {
      const collar = new THREE.Mesh(c.collarGeo, armor);
      collar.position.set(0, 0.49, 0);
      markDecorative(collar, this.root);
      this.torsoPivot.add(collar);
    }

    // 胸前弹匣袋细节 (纯装饰，禁射线)
    for (let i = -1; i <= 1; i++) {
      const magPouch = new THREE.Mesh(c.pouchGeo, armor);
      magPouch.position.set(i * 0.085, 0.21, 0.165);
      markDecorative(magPouch, this.root);
      this.torsoPivot.add(magPouch);
    }

    // 肩甲细节 (盾兵与 Boss 加宽加厚)
    const padScale = this.preset.role === 'boss' ? 1.45 : this.preset.role === 'shield_mech' ? 1.25 : 1.0;
    [-0.25, 0.25].forEach((sx) => {
      const pad = new THREE.Mesh(c.shoulderPadGeo, armor);
      pad.position.set(sx, 0.44, 0);
      pad.scale.setScalar(padScale);
      markDecorative(pad, this.root);
      this.torsoPivot.add(pad);
    });

    // === 背部装具 / 弱点核心 / 迫击炮发射巢 ===
    this.buildBackGear(armor);

    // === 颈部与头部 ===
    this.neckPivot.position.set(0, 0.51, 0);
    this.torsoPivot.add(this.neckPivot);

    const neck = new THREE.Mesh(c.neckGeo, c.darkBootMat);
    neck.position.set(0, 0.03, 0);
    markDecorative(neck, this.root);
    this.neckPivot.add(neck);

    this.headPivot.position.set(0, 0.06, 0);
    this.neckPivot.add(this.headPivot);
    this.buildHead(armor, fabric);

    // === 右臂 (-X) 与主武器 ===
    this.rightShoulderPivot.position.set(-0.26, 0.44, 0);
    this.torsoPivot.add(this.rightShoulderPivot);

    const rUpper = new THREE.Mesh(c.upperArmGeo, fabric);
    rUpper.position.set(0, -0.12, 0);
    rUpper.castShadow = true;
    tagHitZone(rUpper, 'limb', this.root, 'enemy_limb');
    this.rightShoulderPivot.add(rUpper);

    this.rightForearmPivot.position.set(0, -0.25, 0);
    this.rightShoulderPivot.add(this.rightForearmPivot);

    const rFore = new THREE.Mesh(c.forearmGeo, armor);
    rFore.position.set(0, -0.11, 0);
    rFore.castShadow = true;
    tagHitZone(rFore, 'limb', this.root, 'enemy_limb');
    this.rightForearmPivot.add(rFore);

    const rGlove = new THREE.Mesh(c.gloveGeo, c.darkBootMat);
    rGlove.position.set(0, -0.23, 0.02);
    markDecorative(rGlove, this.root);
    this.rightForearmPivot.add(rGlove);

    this.weaponSocket.position.set(0, -0.23, 0.04);
    this.weaponSocket.rotation.set(Math.PI / 2, 0, -0.08);
    this.rightForearmPivot.add(this.weaponSocket);
    this.buildWeapon();

    // === 左臂 (+X) 与副手/防爆盾 ===
    this.leftShoulderPivot.position.set(0.26, 0.44, 0);
    this.torsoPivot.add(this.leftShoulderPivot);

    const lUpper = new THREE.Mesh(c.upperArmGeo, fabric);
    lUpper.position.set(0, -0.12, 0);
    lUpper.castShadow = true;
    tagHitZone(lUpper, 'limb', this.root, 'enemy_limb');
    this.leftShoulderPivot.add(lUpper);

    this.leftForearmPivot.position.set(0, -0.25, 0);
    this.leftShoulderPivot.add(this.leftForearmPivot);

    const lFore = new THREE.Mesh(c.forearmGeo, armor);
    lFore.position.set(0, -0.11, 0);
    lFore.castShadow = true;
    tagHitZone(lFore, 'limb', this.root, 'enemy_limb');
    this.leftForearmPivot.add(lFore);

    const lGlove = new THREE.Mesh(c.gloveGeo, c.darkBootMat);
    lGlove.position.set(0, -0.23, 0.02);
    markDecorative(lGlove, this.root);
    this.leftForearmPivot.add(lGlove);

    this.offhandSocket.position.set(0, -0.22, 0.06);
    this.leftForearmPivot.add(this.offhandSocket);

    if (this.preset.hasShield) {
      this.buildRiotShield();
    }
  }

  private buildBackGear(armor: THREE.Material): void {
    const c = getCache();

    if (this.preset.role === 'boss') {
      const backpack = new THREE.Mesh(c.bossPackGeo, armor);
      backpack.position.set(0, 0.3, -0.22);
      backpack.castShadow = true;
      tagHitZone(backpack, 'torso', this.root, 'enemy_torso');
      this.torsoPivot.add(backpack);

      // 高压供弹反应核心弱点
      const weakCore = new THREE.Mesh(c.bossCoreGeo, c.bossOverdriveGlowMat);
      weakCore.position.set(0, 0.31, -0.32);
      tagHitZone(weakCore, 'weakpoint', this.root, 'boss_weakpoint');
      this.torsoPivot.add(weakCore);
      this.overdriveMeshes.push(weakCore);

      // Phase 2/3 外翻散热鳍片 (对称左右各1)
      [-0.22, 0.22].forEach((fx) => {
        const finPivot = new THREE.Group();
        finPivot.position.set(fx, 0.36, -0.24);
        const fin = new THREE.Mesh(c.bossFinGeo, armor);
        fin.position.set(0, 0, -0.06);
        markDecorative(fin, this.root);
        finPivot.add(fin);
        this.torsoPivot.add(finPivot);
        this.phaseFins.push(finPivot);
      });

      // 右肩 (-X) 三联装迫击炮巢
      if (this.preset.hasMortarPod) {
        this.shoulderMortarPivot.position.set(-0.22, 0.56, -0.06);
        this.torsoPivot.add(this.shoulderMortarPivot);

        const pod = new THREE.Mesh(c.mortarPodGeo, armor);
        pod.position.set(0, 0.06, 0.05);
        markDecorative(pod, this.root);
        this.shoulderMortarPivot.add(pod);

        [-0.05, 0.05].forEach((mx) => {
          const tube = new THREE.Mesh(c.mortarTubeGeo, c.gunMetalMat);
          tube.rotation.x = Math.PI / 2;
          tube.position.set(mx, 0.07, 0.14);
          markDecorative(tube, this.root);
          this.shoulderMortarPivot.add(tube);
        });

        this.mortarSocket.position.set(0, 0.08, 0.36);
        this.shoulderMortarPivot.add(this.mortarSocket);
      }
      return;
    }

    if (this.preset.hasWeakpointPack) {
      // 防爆盾兵背部蓝色能源/破片散热罐 (弱点)
      const frame = new THREE.Mesh(c.packGeo, armor);
      frame.position.set(0, 0.28, -0.19);
      markDecorative(frame, this.root);
      this.torsoPivot.add(frame);

      const tank = new THREE.Mesh(c.weakTankGeo, c.weakpointGlowMat);
      tank.position.set(0, 0.3, -0.25);
      tagHitZone(tank, 'weakpoint', this.root, 'enemy_weakpoint');
      this.torsoPivot.add(tank);
      return;
    }

    // 常规步枪兵/冲锋手战术背包
    const pack = new THREE.Mesh(c.packGeo, armor);
    pack.position.set(0, 0.28, -0.18);
    if (this.preset.role === 'rusher') pack.scale.set(0.8, 0.72, 0.75);
    markDecorative(pack, this.root);
    this.torsoPivot.add(pack);
  }

  private buildHead(armor: THREE.Material, fabric: THREE.Material): void {
    const c = getCache();
    const isBoss = this.preset.helmetStyle === 'eod_boss';

    // 主受击头颅判定盒
    const skull = new THREE.Mesh(c.headGeo, fabric);
    skull.position.set(0, 0.12, 0);
    skull.castShadow = true;
    tagHitZone(skull, 'head', this.root, 'enemy_head');
    this.headPivot.add(skull);

    if (this.preset.helmetStyle === 'cap_mask') {
      const cap = new THREE.Mesh(c.capDomeGeo, armor);
      cap.position.set(0, 0.21, 0);
      markDecorative(cap, this.root);
      this.headPivot.add(cap);

      const brim = new THREE.Mesh(c.capBrimGeo, armor);
      brim.position.set(0, 0.17, 0.15);
      brim.rotation.x = 0.1;
      markDecorative(brim, this.root);
      this.headPivot.add(brim);

      const mask = new THREE.Mesh(c.maskGeo, c.darkBootMat);
      mask.position.set(0, 0.06, 0.02);
      markDecorative(mask, this.root);
      this.headPivot.add(mask);

      const visor = new THREE.Mesh(c.visorGeo, c.visorPatrolMat);
      visor.position.set(0, 0.14, 0.118);
      tagHitZone(visor, 'head', this.root, 'enemy_head');
      this.headPivot.add(visor);
      this.visorMeshes.push(visor);
    } else if (this.preset.helmetStyle === 'fast_nvg') {
      const helmet = new THREE.Mesh(c.helmetGeo, armor);
      helmet.position.set(0, 0.18, -0.005);
      tagHitZone(helmet, 'head', this.root, 'enemy_head');
      this.headPivot.add(helmet);

      const nvgMount = new THREE.Mesh(c.nvgMountGeo, c.gunMetalMat);
      nvgMount.position.set(0, 0.21, 0.145);
      markDecorative(nvgMount, this.root);
      this.headPivot.add(nvgMount);

      [-0.036, 0.036].forEach((tx) => {
        const tube = new THREE.Mesh(c.nvgTubeGeo, c.gunMetalMat);
        tube.rotation.x = Math.PI / 2;
        tube.position.set(tx, 0.185, 0.165);
        markDecorative(tube, this.root);
        this.headPivot.add(tube);
      });

      const visor = new THREE.Mesh(c.visorGeo, c.visorPatrolMat);
      visor.position.set(0, 0.135, 0.118);
      tagHitZone(visor, 'head', this.root, 'enemy_head');
      this.headPivot.add(visor);
      this.visorMeshes.push(visor);
    } else if (this.preset.helmetStyle === 'riot_heavy') {
      const riotHelm = new THREE.Mesh(c.riotHelmetGeo, armor);
      riotHelm.position.set(0, 0.14, 0);
      tagHitZone(riotHelm, 'head', this.root, 'enemy_head');
      this.headPivot.add(riotHelm);

      const visor = new THREE.Mesh(c.visorGeo, c.visorPatrolMat);
      visor.position.set(0, 0.15, 0.142);
      visor.scale.set(1.08, 1.05, 1.0);
      tagHitZone(visor, 'head', this.root, 'enemy_head');
      this.headPivot.add(visor);
      this.visorMeshes.push(visor);
    } else {
      // EOD Heavy Boss Helmet
      const eodHelm = new THREE.Mesh(c.eodHelmGeo, armor);
      eodHelm.position.set(0, 0.14, 0);
      tagHitZone(eodHelm, isBoss ? 'weakpoint' : 'head', this.root, isBoss ? 'boss_eye' : 'enemy_head');
      this.headPivot.add(eodHelm);

      const visor = new THREE.Mesh(c.visorGeo, c.visorCombatMat);
      visor.position.set(0, 0.15, 0.156);
      visor.scale.set(1.22, 1.25, 1.1);
      tagHitZone(visor, 'weakpoint', this.root, 'boss_eye');
      this.headPivot.add(visor);
      this.visorMeshes.push(visor);
    }
  }

  private buildWeapon(): void {
    const c = getCache();

    if (this.preset.weaponStyle === 'minigun') {
      const body = new THREE.Mesh(c.minigunBodyGeo, c.gunMetalMat);
      body.position.set(0.05, -0.02, 0.24);
      markDecorative(body, this.root);
      this.weaponSocket.add(body);

      const rotor = new THREE.Group();
      rotor.position.set(0.05, -0.02, 0.48);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const barrel = new THREE.Mesh(c.minigunBarrelGeo, c.gunMetalMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(Math.cos(ang) * 0.044, Math.sin(ang) * 0.044, 0.16);
        markDecorative(barrel, this.root);
        rotor.add(barrel);
      }
      const clampRing = new THREE.Mesh(c.minigunRingGeo, c.darkBootMat);
      clampRing.rotation.x = Math.PI / 2;
      clampRing.position.set(0, 0, 0.32);
      markDecorative(clampRing, this.root);
      rotor.add(clampRing);

      this.weaponSocket.add(rotor);
      this.minigunRotor = rotor;

      this.muzzleSocket.position.set(0.05, -0.02, 0.94);
      this.weaponSocket.add(this.muzzleSocket);
      return;
    }

    const receiver = new THREE.Mesh(c.gunRecGeo, c.gunMetalMat);
    receiver.position.set(0, 0.02, 0.14);
    markDecorative(receiver, this.root);
    this.weaponSocket.add(receiver);

    const mag = new THREE.Mesh(c.magGeo, c.darkBootMat);
    mag.position.set(0, -0.06, 0.17);
    mag.rotation.x = 0.2;
    markDecorative(mag, this.root);
    this.weaponSocket.add(mag);

    if (this.preset.weaponStyle === 'rifle') {
      const barrel = new THREE.Mesh(c.barrelGeo, c.gunMetalMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.03, 0.42);
      markDecorative(barrel, this.root);
      this.weaponSocket.add(barrel);

      const stock = new THREE.Mesh(c.stockGeo, c.darkBootMat);
      stock.position.set(0, 0.015, -0.08);
      markDecorative(stock, this.root);
      this.weaponSocket.add(stock);

      const optic = new THREE.Mesh(c.opticGeo, c.darkBootMat);
      optic.position.set(0, 0.075, 0.14);
      markDecorative(optic, this.root);
      this.weaponSocket.add(optic);

      this.muzzleSocket.position.set(0, 0.03, 0.6);
    } else if (this.preset.weaponStyle === 'smg') {
      const barrel = new THREE.Mesh(c.smgBarrelGeo, c.gunMetalMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.03, 0.34);
      markDecorative(barrel, this.root);
      this.weaponSocket.add(barrel);

      this.muzzleSocket.position.set(0, 0.03, 0.44);
    } else {
      // pistol_smg
      const barrel = new THREE.Mesh(c.smgBarrelGeo, c.gunMetalMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.scale.set(0.9, 0.65, 0.9);
      barrel.position.set(0, 0.03, 0.3);
      markDecorative(barrel, this.root);
      this.weaponSocket.add(barrel);

      this.muzzleSocket.position.set(0, 0.03, 0.39);
    }
    this.weaponSocket.add(this.muzzleSocket);
  }

  private buildRiotShield(): void {
    const c = getCache();
    const { armor } = c.getFactionMaterials(this.preset.faction);

    // 防爆盾绑定到左手 (+X)，父臂保持 rz=0 消除斜扭，使盾面横平竖直护住胸腹且上下露头盔/小腿
    const shieldRoot = new THREE.Group();
    shieldRoot.rotation.set(Math.PI / 2, 0, 0);

    const plate = new THREE.Mesh(c.shieldBodyGeo, armor);
    plate.position.set(-0.08, -0.18, 0.14);
    plate.castShadow = true;
    tagHitZone(plate, 'shield', this.root, 'front_shield');
    shieldRoot.add(plate);

    const topRim = new THREE.Mesh(c.shieldFrameGeo, c.darkBootMat);
    topRim.position.set(-0.08, 0.38, 0.15);
    markDecorative(topRim, this.root);
    shieldRoot.add(topRim);

    const glass = new THREE.Mesh(c.shieldGlassGeo, c.shieldGlassMat);
    glass.position.set(-0.08, 0.24, 0.165);
    markDecorative(glass, this.root);
    shieldRoot.add(glass);

    this.offhandSocket.add(shieldRoot);
  }

  public setAlertVisual(state: 'unaware' | 'alert' | 'combat' | 'overdrive'): void {
    if (this.lastAlertVisual === state) return;
    this.lastAlertVisual = state;
    const c = getCache();

    const mat =
      state === 'overdrive'
        ? c.visorOverdriveMat
        : state === 'combat'
          ? c.visorCombatMat
          : state === 'alert'
            ? c.visorAlertMat
            : c.visorPatrolMat;

    for (let i = 0; i < this.visorMeshes.length; i++) {
      this.visorMeshes[i].material = mat;
    }

    if (this.overdriveMeshes.length > 0) {
      const coreMat = state === 'overdrive' ? c.visorOverdriveMat : c.bossOverdriveGlowMat;
      for (let i = 0; i < this.overdriveMeshes.length; i++) {
        this.overdriveMeshes[i].material = coreMat;
      }
    }
  }

  public updateAnimation(delta: number, state: RigAnimState): void {
    const dt = Math.min(delta, 0.08);
    const moving = state.moveSpeed > 0.25 && !state.isStunned && !state.isFrozen;

    if (moving) {
      this.walkPhase += dt * THREE.MathUtils.clamp(state.moveSpeed * 1.95, 4.0, 12.5);
    } else {
      // 平滑归零步幅
      this.walkPhase += dt * 1.8;
    }
    this.scanPhase += dt * 1.4;

    if (state.shootRecoil > this.currentRecoil) {
      this.currentRecoil = state.shootRecoil;
    } else {
      this.currentRecoil = Math.max(0, this.currentRecoil - dt * 6.5);
    }

    // 三态灯色（Boss 在 2/3 阶段切换过载光并展开散热鳍片）
    if (this.preset.role === 'boss' && (state.phase ?? 1) >= 2) {
      this.setAlertVisual('overdrive');
    } else {
      this.setAlertVisual(state.alertState);
    }

    const finAngle = this.preset.role === 'boss' && (state.phase ?? 1) >= 2 ? 0.58 : 0.05;
    for (let i = 0; i < this.phaseFins.length; i++) {
      const sign = i === 0 ? -1 : 1;
      this.phaseFins[i].rotation.z = THREE.MathUtils.lerp(this.phaseFins[i].rotation.z, sign * finAngle, dt * 6);
    }

    // 加特林枪管交火高速旋转
    if (this.minigunRotor) {
      const spinRate = state.isFrozen ? 0 : state.alertState === 'combat' ? 18 : 2.2;
      this.minigunRotor.rotation.z += dt * spinRate;
    }

    // 1. 步态腿部摆动与重心起伏
    const strideAmp = moving ? THREE.MathUtils.clamp(state.moveSpeed * 0.11, 0.22, 0.72) : 0;
    const s = Math.sin(this.walkPhase);
    const lSwing = s * strideAmp;
    const rSwing = -s * strideAmp;

    this.hipsPivot.position.y = 0.88 + (moving ? Math.abs(Math.cos(this.walkPhase)) * 0.032 : Math.sin(this.scanPhase) * 0.008);
    this.leftThighPivot.rotation.x = THREE.MathUtils.lerp(this.leftThighPivot.rotation.x, lSwing, dt * 14);
    this.rightThighPivot.rotation.x = THREE.MathUtils.lerp(this.rightThighPivot.rotation.x, rSwing, dt * 14);
    this.leftShinPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftShinPivot.rotation.x,
      moving ? Math.max(0, -lSwing) * 0.85 + 0.1 : 0.04,
      dt * 14
    );
    this.rightShinPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightShinPivot.rotation.x,
      moving ? Math.max(0, -rSwing) * 0.85 + 0.1 : 0.04,
      dt * 14
    );

    // 2. 上身姿态、受击局部顿挫与警戒左右搜视
    const flinch = state.hitFlinchProgress > 0 ? -state.hitFlinchProgress * 0.34 : 0;
    const stunShake = state.isStunned ? Math.sin(this.scanPhase * 11) * 0.09 : 0;
    const bodyYawScan = state.alertState === 'alert' ? Math.sin(this.scanPhase * 1.3) * 0.28 : 0;
    const combatLean = state.alertState === 'combat' ? 0.12 : 0.03;

    this.torsoPivot.rotation.x = combatLean + flinch;
    this.torsoPivot.rotation.y = bodyYawScan;
    this.torsoPivot.rotation.z = stunShake;
    this.headPivot.rotation.x = -combatLean * 0.45 + flinch * 0.85;
    this.headPivot.rotation.y = state.alertState === 'alert' ? Math.sin(this.scanPhase * 1.6) * 0.32 : 0;

    // 3. 双臂持枪 / 持盾联动姿态 (+Z 为前向，Rx 为负值抬臂向前，累计 -π/2 与 weaponSocket +π/2 抵消使枪口水平前指)
    const recoilKick = this.currentRecoil * 0.2;
    if (this.preset.hasShield) {
      // 防爆盾兵：左手 (+X) 保持 rz=0 横平竖直举盾护胸前，右手 (-X) 侧翼持枪点射
      const shieldPitch = state.alertState === 'combat' ? -0.82 : -0.68;
      this.leftShoulderPivot.rotation.set(shieldPitch, 0, 0);
      this.leftForearmPivot.position.set(-0.06, -0.25, 0);
      this.leftForearmPivot.rotation.set(-Math.PI / 2 - shieldPitch, 0, 0);

      const rShoulder = state.alertState === 'combat' ? -1.12 - recoilKick : -0.62;
      this.rightShoulderPivot.rotation.set(rShoulder, 0, 0.06);
      this.rightForearmPivot.rotation.set(-0.45, 0, 0);
    } else if (this.preset.weaponStyle === 'minigun') {
      // 重装 Boss：腰际双手重武器端持 (-0.72 + -0.85 = -1.57 水平前指)
      const rShoulder = state.alertState === 'combat' ? -0.74 - recoilKick * 0.5 : -0.58;
      this.rightShoulderPivot.rotation.set(rShoulder, 0, 0.08);
      this.rightForearmPivot.rotation.set(-0.83, 0, 0);
      this.leftShoulderPivot.rotation.set(rShoulder - 0.06, 0, -0.44);
      this.leftForearmPivot.rotation.set(-0.72, 0, 0);
    } else {
      // 常规步枪兵与冲锋手：巡逻低枪 -> 警戒平持 -> 交火稳肩瞄准
      const rShoulder =
        state.alertState === 'combat'
          ? -1.16 - recoilKick
          : state.alertState === 'alert'
            ? -0.96
            : -0.55 + s * strideAmp * 0.22;
      const rFore = state.alertState === 'combat' ? -0.41 : -0.44;
      this.rightShoulderPivot.rotation.set(rShoulder, 0, 0.14);
      this.rightForearmPivot.rotation.set(rFore, 0, 0);

      const lShoulder = state.alertState === 'combat' ? -1.04 - recoilKick * 0.7 : rShoulder + 0.08;
      this.leftShoulderPivot.rotation.set(lShoulder, 0, -0.44);
      this.leftForearmPivot.rotation.set(-0.56, 0, 0);
    }

    // 4. Boss 肩部迫击炮仰角反馈
    if (this.preset.hasMortarPod) {
      const lift = state.mortarLiftProgress ?? 0;
      this.shoulderMortarPivot.rotation.x = -0.2 - lift * 0.65;
    }
  }

  /**
   * 阵亡物理倒地塌陷过渡动画 (progress: 0 -> 1)
   */
  public updateDying(progress: number): void {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    const easeOut = 1 - (1 - p) * (1 - p);

    // 跪膝并向后倒地
    this.hipsPivot.position.y = THREE.MathUtils.lerp(0.88, 0.16, easeOut);
    this.hipsPivot.rotation.x = THREE.MathUtils.lerp(0, -Math.PI * 0.48, easeOut);
    this.leftThighPivot.rotation.x = THREE.MathUtils.lerp(0, 0.5, easeOut);
    this.rightThighPivot.rotation.x = THREE.MathUtils.lerp(0, 0.35, easeOut);
    this.leftShinPivot.rotation.x = THREE.MathUtils.lerp(0, 1.15, easeOut);
    this.rightShinPivot.rotation.x = THREE.MathUtils.lerp(0, 0.95, easeOut);
    this.rightShoulderPivot.rotation.x = THREE.MathUtils.lerp(this.rightShoulderPivot.rotation.x, -0.25, easeOut);
    this.leftShoulderPivot.rotation.z = THREE.MathUtils.lerp(this.leftShoulderPivot.rotation.z, 0.45, easeOut);
  }
}
