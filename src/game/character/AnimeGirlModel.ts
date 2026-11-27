import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRM, VRMUtils } from '@pixiv/three-vrm';

export type AllurePoseId = 'auto' | 'hip_wink' | 'hair_flip' | 'glamour_crouch' | 'blow_kiss';

export interface CharacterAnimationState {
  isMoving: boolean;
  isSprinting: boolean;
  isAiming: boolean;
  isCrouching?: boolean;
  stance?: 'stand' | 'crouch' | 'prone';
  traversalType?: 'none' | 'vault' | 'mantle';
  traversalProgress?: number;
  isRolling: boolean;
  isSliding: boolean;
  isShooting: boolean;
  isInspecting: boolean;
  isShowcase?: boolean;
  cameraWorldPos?: THREE.Vector3;
  isReloading?: boolean;
  reloadProgress?: number;
  reloadStage?: 'eject' | 'insert' | 'chamber' | 'none';
  switchPhase?: 'holster' | 'draw' | 'none';
  switchProgress?: number;
  skillCastType?: 'emp' | 'cryo' | 'blink' | 'none';
  skillCastProgress?: number;
  moveSpeed: number;
  lookPitch: number;
  lookYaw: number;
  rollProgress: number;
  slideProgress: number;
  strafeX?: number;
  strafeZ?: number;
}

export interface AvatarOption {
  id: string;
  name: string;
  path: string;
}

export type StockingStyle = 'pantyhose' | 'thigh-high';

export const AVATAR_OPTIONS: AvatarOption[] = [
  { id: 'b', name: '剑星伊芙 · 暗黑纳米战衣 (Eve Cyber)', path: '/models/AvatarSample_B.vrm' },
  { id: 'a', name: '剑星伊芙 · 星际空降战服 (Eve Diving)', path: '/models/AvatarSample_A.vrm' },
];

interface StockingShaderUniforms {
  uSkinColor: { value: THREE.Color };
  uDenier: { value: number };
  uLegMinY: { value: number };
  uStockingTopY: { value: number };
  uLegMaxX: { value: number };
  uBandHeight: { value: number };
  uHasTopBand: { value: number };
}

/**
 * 次世代《剑星》Eve 风格高精性感战术女主角系统 (Stellar Blade Eve-Grade VRM Heroine)
 * - 升级 MeshPhysicalMaterial 高光清漆紧身纳米胶衣 (Clearcoat + Specular Sheen + 碳纤微织纹)
 * - 菲涅尔透肉黑丝 + 黄金时刻暖肤透光 + 过膝绝对领域蕾丝袜口可实时切换 ([K]/[L])
 * - 标志性剑星高马尾流苏物理挂件 (随奔跑/滑铲/开火实时惯性摆动)
 * - 黄金时刻暖金 + 冰蓝双轮廓背光，在越肩视角下立体勾勒腰臀 S 曲线与修长美腿
 * - 完整蹲伏 (Crouch) / 滑铲 / 翻滚 / 战术疾跑 / ADS 据枪状态机 + 零延迟 2-Bone IK
 */
export class AnimeGirlModel {
  public root: THREE.Group;
  public rightHandSocket: THREE.Group;
  public backWeaponSocket: THREE.Group;
  public wingsRoot: THREE.Group;

  public currentVrm: VRM | null = null;
  public isLoadingVrm = false;
  public currentAvatarIndex = 0;
  public isWingsVisible = false;

  // 黑丝外观可调参数
  public stockingStyle: StockingStyle = 'thigh-high'; // 默认过膝绝对领域黑丝，最凸显剑星性感层次
  public stockingDenier = 0.48; // 透肉感更佳的 40D 黄金黑丝厚度

  // 内部结构节点
  private modelPivot: THREE.Group;
  private fallbackGroup: THREE.Group;
  private rimLight: THREE.PointLight;
  private faceKeyLight: THREE.PointLight;

  // 魅惑摆拍与动作融合状态
  public activePose: AllurePoseId = 'auto';
  private allureBlend = 0;
  private idleAllureTimer = 0;
  private kissParticlePool: Array<{ sprite: THREE.Sprite; vel: THREE.Vector3; life: number; maxLife: number }> = [];
  private cachedHeartTex: THREE.CanvasTexture | null = null;
  private kissBurstCycle = -1;
  private lastHeadCamYaw = 0;
  private lastHeadCamPitch = 0;


  // 物理与动作状态时钟
  private animTimer = 0;
  private walkPhase = 0;
  private recoilPitch = 0;
  private recoilOffset = 0;
  private recoilKickPos = 0;
  private recoilKickVel = 0;
  private initialHipsY = 0.88;
  private heelLiftOffset = 0.0; // 保持足底真实贴地，避免悬空或脚踝折断

  // 真实臂长与骨骼 T-Pose 本地伸展方向符号缓存 (自动兼容 VRM 0.x 与 VRM 1.0)
  private rightUpperLen = 0.26;
  private rightLowerLen = 0.24;
  private leftUpperLen = 0.26;
  private leftLowerLen = 0.24;
  private rightArmLocalSign = 1; // VRM 0.x 右臂局部沿 +X，VRM 1.0 沿 -X
  private leftArmLocalSign = -1; // VRM 0.x 左臂局部沿 -X，VRM 1.0 沿 +X
  private boneForwardSign = -1; // VRM 0.x 经 rotateVRM0 后归一化骨骼局部 -Z 为正面 (-1)，VRM 1.0 为 +1

  // 眨眼与战斗微表情
  private blinkTimer = 0;
  private nextBlinkTime = 2.6;
  private blinkWeight = 0;
  private isBlinking = false;
  private exprAngry = 0;
  private exprHappy = 0;
  private exprAa = 0;
  private exprWinkR = 0;
  private exprRelaxed = 0;
  private exprOh = 0;

  // Shader Uniforms 引用
  private stockingUniformsList: StockingShaderUniforms[] = [];
  private bodyMetricsCache: Array<{
    uniforms: StockingShaderUniforms;
    minY: number;
    legHeight: number;
  }> = [];

  // SpringBone 原始重力缓存
  private springBaseGravity: Map<unknown, { x: number; y: number; z: number; power: number }> = new Map();
  private springIsDirty = false;

  // IK 复用数学对象
  private readonly ikInitialDir = new THREE.Vector3();
  private readonly ikRootToTarget = new THREE.Vector3();
  private readonly ikD = new THREE.Vector3();
  private readonly ikPoleDir = new THREE.Vector3();
  private readonly ikBendDir = new THREE.Vector3();
  private readonly ikUpperDir = new THREE.Vector3();
  private readonly ikElbowPos = new THREE.Vector3();
  private readonly ikLowerDir = new THREE.Vector3();
  private readonly ikLowerDirLocal = new THREE.Vector3();
  private readonly ikQUpperInv = new THREE.Quaternion();
  private readonly ikBx = new THREE.Vector3();
  private readonly ikBy = new THREE.Vector3();
  private readonly ikBz = new THREE.Vector3();
  private readonly ikAntiBend = new THREE.Vector3();
  private readonly ikMat = new THREE.Matrix4();
  private readonly ikParentInv = new THREE.Quaternion();
  private readonly poseRGripPos = new THREE.Vector3();
  private readonly poseLGripPos = new THREE.Vector3();
  private readonly poseRPolePos = new THREE.Vector3();
  private readonly poseLPolePos = new THREE.Vector3();
  private readonly poseRHandEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly poseLHandEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly ikRetRight = {
    qUpper: new THREE.Quaternion(),
    qLower: new THREE.Quaternion(),
    qLowerWorld: new THREE.Quaternion(),
  };
  private readonly ikRetLeft = {
    qUpper: new THREE.Quaternion(),
    qLower: new THREE.Quaternion(),
    qLowerWorld: new THREE.Quaternion(),
  };

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpRGripPos = new THREE.Vector3();
  private readonly tmpLGripPos = new THREE.Vector3();
  private readonly tmpQuatA = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpQuatC = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly targetWeaponPos = new THREE.Vector3();
  private readonly targetWeaponRot = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly targetWeaponQuat = new THREE.Quaternion();

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'vrm_anime_heroine_system';

    this.modelPivot = new THREE.Group();
    this.modelPivot.name = 'vrm_center_of_mass_pivot';
    this.root.add(this.modelPivot);

    this.rightHandSocket = new THREE.Group();
    this.rightHandSocket.name = 'right_hand_weapon_socket';
    this.root.add(this.rightHandSocket);

    this.backWeaponSocket = new THREE.Group();
    this.backWeaponSocket.name = 'back_weapon_holster_socket';
    this.root.add(this.backWeaponSocket);

    // 剑星专属三点影棚柔光：暖金玫瑰轮廓背光 + 正面暖肤柔光主灯，雕塑感勾勒五官、锁骨与透肉黑丝曲线
    this.rimLight = new THREE.PointLight(0xffcfa8, 2.0, 3.6, 1.7);
    this.rimLight.name = 'character_silhouette_rim_light';
    this.rimLight.position.set(-0.55, 1.38, -1.05);
    this.root.add(this.rimLight);

    this.faceKeyLight = new THREE.PointLight(0xffeada, 2.25, 3.6, 1.5);
    this.faceKeyLight.name = 'character_face_key_light';
    this.faceKeyLight.position.set(0.48, 1.56, 1.25);
    this.root.add(this.faceKeyLight);





    // 全息等离子光翼组
    this.wingsRoot = new THREE.Group();
    this.wingsRoot.name = 'plasma_wings_group';
    this.buildCyberWings();

    // 加载占位网格
    this.fallbackGroup = new THREE.Group();
    this.buildPlaceholder();
    this.root.add(this.fallbackGroup);

    this.loadVrm(AVATAR_OPTIONS[this.currentAvatarIndex].path);
  }



  public loadVrm(modelPath: string): Promise<VRM> {
    this.isLoadingVrm = true;

    return new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));

      loader.load(
        modelPath,
        (gltf) => {
          if (this.wingsRoot.parent) this.wingsRoot.parent.remove(this.wingsRoot);

          if (this.currentVrm) {
            this.modelPivot.remove(this.currentVrm.scene);
            VRMUtils.deepDispose(this.currentVrm.scene);
            this.currentVrm = null;
          }

          this.stockingUniformsList = [];
          this.bodyMetricsCache = [];
          this.springBaseGravity.clear();

          const vrm = gltf.userData.vrm as VRM;
          if (!vrm) {
            this.isLoadingVrm = false;
            reject(new Error('userData.vrm is undefined'));
            return;
          }

          VRMUtils.removeUnnecessaryVertices(gltf.scene);
          VRMUtils.removeUnnecessaryJoints(gltf.scene);
          VRMUtils.rotateVRM0(vrm);

          this.currentVrm = vrm;
          this.modelPivot.add(vrm.scene);
          this.modelPivot.position.set(0, 0, 0);
          this.modelPivot.rotation.set(0, 0, 0);
          vrm.scene.position.set(0, 0, 0);

          this.root.updateMatrixWorld(true);

          const hips = vrm.humanoid?.getNormalizedBoneNode('hips');
          if (hips && hips.position.y > 0.1) {
            this.initialHipsY = hips.position.y + this.heelLiftOffset;
          } else {
            this.initialHipsY = 0.88 + this.heelLiftOffset;
          }

          // 保持骨盆等比缩放 (1, 1, 1)，杜绝非均匀缩放通过父子骨骼继承导致双腿与靴子剪切畸形！
          const spine = vrm.humanoid?.getNormalizedBoneNode('spine');
          const chest =
            vrm.humanoid?.getNormalizedBoneNode('upperChest') ||
            vrm.humanoid?.getNormalizedBoneNode('chest');
          const head = vrm.humanoid?.getNormalizedBoneNode('head');

          if (hips) {
            hips.scale.set(1.0, 1.0, 1.0);
          }
          if (spine) {
            spine.scale.set(0.95, 1.0, 0.95);
          }
          if (chest) {
            chest.scale.set(1.06, 1.02, 1.08);
          }

          this.measureArmBoneLengths(vrm);
          this.upgradeStellarBladeMaterials(vrm, hips || null);
          this.cacheSpringBoneGravity(vrm);

          this.fallbackGroup.visible = false;

          if (chest) {
            // 实测胸骨局部坐标系中“背后”的朝向（VRM0 经 rotateVRM0 后归一化骨骼局部 -Z 实际指向角色正面），
            // 否则背挂武器/翅膀会悬浮在脸前
            this.root.updateMatrixWorld(true);
            const chestInvQ = chest.getWorldQuaternion(new THREE.Quaternion()).invert();
            const backLocal = new THREE.Vector3(0, 0, -1).transformDirection(this.root.matrixWorld).applyQuaternion(chestInvQ);
            const backSign = backLocal.z <= 0 ? 1 : -1;
            const backFlipY = backSign > 0 ? 0 : Math.PI;

            chest.add(this.wingsRoot);
            this.wingsRoot.position.set(0, 0.08, -0.16 * backSign);
            this.wingsRoot.rotation.y = backFlipY;
            this.wingsRoot.visible = this.isWingsVisible;
            chest.add(this.backWeaponSocket);
            this.backWeaponSocket.position.set(0, 0.06, 0);
            this.backWeaponSocket.rotation.set(0, backFlipY, 0);
          }


          this.isLoadingVrm = false;
          console.log(`[ValkyrieVRM] Stellar Blade Eve-grade VRM loaded: ${modelPath}`);
          resolve(vrm);
        },
        undefined,
        (error) => {
          console.error('[ValkyrieVRM] Failed to load VRM:', error);
          this.isLoadingVrm = false;
          reject(error);
        }
      );
    });
  }

  public switchAvatar(): void {
    this.currentAvatarIndex = (this.currentAvatarIndex + 1) % AVATAR_OPTIONS.length;
    this.loadVrm(AVATAR_OPTIONS[this.currentAvatarIndex].path);
  }

  public toggleWings(): boolean {
    this.isWingsVisible = !this.isWingsVisible;
    this.wingsRoot.visible = this.isWingsVisible;
    return this.isWingsVisible;
  }

  public toggleStockingStyle(): StockingStyle {
    this.stockingStyle = this.stockingStyle === 'pantyhose' ? 'thigh-high' : 'pantyhose';
    this.syncStockingUniforms();
    return this.stockingStyle;
  }

  public setStockingDenier(denier: number): void {
    this.stockingDenier = THREE.MathUtils.clamp(denier, 0.3, 0.9);
    this.syncStockingUniforms();
  }

  public toggleRimLight(visible?: boolean): boolean {
    const next = visible !== undefined ? visible : !this.rimLight.visible;
    this.rimLight.visible = next;
    this.faceKeyLight.visible = next;
    return next;
  }

  public setPose(pose: AllurePoseId): void {
    this.activePose = pose;
    this.kissBurstCycle = -1;
  }

  public cyclePose(): AllurePoseId {
    const order: AllurePoseId[] = ['auto', 'hip_wink', 'hair_flip', 'glamour_crouch', 'blow_kiss'];
    const next = order[(order.indexOf(this.activePose) + 1) % order.length];
    this.setPose(next);
    return next;
  }

  public isShowingPose(state?: CharacterAnimationState): boolean {
    if (this.allureBlend > 0.25) return true;
    if (state?.isShowcase) return true;
    return this.activePose !== 'auto' && !state?.isMoving && !state?.isShooting && !state?.isAiming;
  }

  public triggerRecoil(power = 1.0): void {
    this.recoilPitch = Math.min(0.32, this.recoilPitch + 0.19 * power);
    this.recoilOffset = Math.min(0.09, this.recoilOffset + 0.055 * power);
    this.recoilKickVel += 3.5 * power;
  }

  public applyHoldingGunPose(): void {
    this.recoilPitch = 0;
    this.recoilOffset = 0;
    this.recoilKickPos = 0;
    this.recoilKickVel = 0;
  }

  public update(delta: number, state: CharacterAnimationState): void {
    const dt = Math.min(delta, 0.05);
    this.animTimer += dt;

    const recoilDecay = 1 - Math.exp(-15 * dt);
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, recoilDecay);
    this.recoilOffset = THREE.MathUtils.lerp(this.recoilOffset, 0, recoilDecay);

    // 二阶弹簧振子：开火冲击传递至上身与 SpringBone
    const springForce = -180 * this.recoilKickPos - 14 * this.recoilKickVel;
    this.recoilKickVel += springForce * dt;
    this.recoilKickPos += this.recoilKickVel * dt;
    this.recoilKickPos = THREE.MathUtils.clamp(this.recoilKickPos, -0.15, 0.25);



    if (this.isWingsVisible) {
      const wingWobble = Math.sin(this.animTimer * 3.6) * 0.09;
      const lWing = this.wingsRoot.getObjectByName('wing_left');
      const rWing = this.wingsRoot.getObjectByName('wing_right');
      if (lWing) lWing.rotation.y = -0.26 + wingWobble;
      if (rWing) rWing.rotation.y = 0.26 - wingWobble;
    }

    if (this.currentVrm) {
      this.updateHumanoidAnimation(dt, state);
      this.updateLookAt(dt, state);
      this.updateExpressions(dt, state);
      this.updateKissParticles(dt);
      this.applyRecoilToSpringBones(state);
      this.currentVrm.update(dt);
    }
  }

  /**
   * 升级 VRM 材质：《剑星》高光泽清漆紧身纳米胶衣 + 菲涅尔透肉黑丝
   */
  private upgradeStellarBladeMaterials(vrm: VRM, hipsNode: THREE.Object3D | null): void {
    const hipsWorld = new THREE.Vector3(0, 0.88, 0);
    if (hipsNode) {
      hipsNode.getWorldPosition(hipsWorld);
    }

    vrm.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (!mesh.geometry.boundingBox) {
        mesh.geometry.computeBoundingBox();
      }
      const bbox = mesh.geometry.boundingBox;
      const minY = bbox ? bbox.min.y : 0;
      const hipsLocal = mesh.worldToLocal(hipsWorld.clone());
      const legHeight = Math.max(0.45, hipsLocal.y - minY);

      const processMat = (origMat: THREE.Material): THREE.Material => {
        const matName = (origMat.name || '').toLowerCase();
        const name = `${mesh.name}_${origMat.name}`.toLowerCase();

        // 1. 面部、眼睛、头发保留原 MToon 通透美感
        if (/face|eye|brow|lash|mouth|tooth|tongue|hair|highlight|outline/.test(name)) {
          return origMat;
        }

        const anyMat = origMat as THREE.MeshStandardMaterial & {
          map?: THREE.Texture | null;
          normalMap?: THREE.Texture | null;
          emissiveMap?: THREE.Texture | null;
        };

        // 2. 袜子/腿饰网格：全局透肉黑丝
        if (/sock|stocking|tights|legwear|pantyhose/.test(name)) {
          return this.createSheerStockingMaterial(anyMat, minY, legHeight, true);
        }

        // 3. 身体皮肤网格：下半身精准注入菲涅尔透肉黑丝（显式排除 VRoid Body.baked 合并网格下的 CLOTH/Tops/Bottoms/Shoes 材质）
        const isClothingMat = /cloth|top|tops|hoodie|jacket|shirt|bottom|skirt|dress|shoe|boot|glove|belt|acc/.test(name);
        const isSkinMat = matName ? /skin|body/.test(matName) : /skin|body/.test(name);
        if (!isClothingMat && isSkinMat) {
          return this.createSheerStockingMaterial(anyMat, minY, legHeight, false);
        }

        // 4. 其余所有服装/外套/裙装/鞋靴/配饰：统一重塑为《剑星》丝绒高光清漆纳米战服
        const isShoe = /shoe|boot/.test(name);
        const suitMat = new THREE.MeshPhysicalMaterial({
          name: `${origMat.name}_StellarEveNanosuit`,
          map: anyMat.map ?? null,
          normalMap: anyMat.normalMap ?? null,
          emissiveMap: anyMat.emissiveMap ?? null,
          color: isShoe ? new THREE.Color(0x10131a) : new THREE.Color(0x2d3544),
          roughness: isShoe ? 0.18 : 0.28,
          metalness: isShoe ? 0.5 : 0.26,
          clearcoat: 0.86,
          clearcoatRoughness: 0.16,
          sheen: 0.42,
          sheenColor: new THREE.Color(0x94a3b8),
          transparent: origMat.transparent,
          alphaTest: origMat.alphaTest,
          side: origMat.side,
        });
        return suitMat;
      };

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(processMat);
      } else if (mesh.material) {
        mesh.material = processMat(mesh.material);
      }
    });

    this.syncStockingUniforms();
  }

  private createSheerStockingMaterial(
    origMat: THREE.Material & {
      map?: THREE.Texture | null;
      normalMap?: THREE.Texture | null;
    },
    minY: number,
    legHeight: number,
    fullMeshAsStocking: boolean
  ): THREE.MeshPhysicalMaterial {
    const uniforms: StockingShaderUniforms = {
      uSkinColor: { value: new THREE.Color(0xf6cbb2) }, // 暖瓷肌透肉底色
      uDenier: { value: this.stockingDenier },
      uLegMinY: { value: fullMeshAsStocking ? -10.0 : minY },
      uStockingTopY: {
        value: fullMeshAsStocking ? 10.0 : this.computeStockingTopY(minY, legHeight),
      },
      uLegMaxX: { value: fullMeshAsStocking ? 10.0 : legHeight * 0.34 },
      uBandHeight: { value: legHeight * 0.048 },
      uHasTopBand: { value: fullMeshAsStocking ? 0.0 : this.stockingStyle === 'thigh-high' ? 1.0 : 0.0 },
    };

    this.stockingUniformsList.push(uniforms);
    if (!fullMeshAsStocking) {
      this.bodyMetricsCache.push({ uniforms, minY, legHeight });
    }

    const mat = new THREE.MeshPhysicalMaterial({
      name: `${origMat.name}_StellarBlackStocking`,
      map: origMat.map ?? null,
      normalMap: origMat.normalMap ?? null,
      color: new THREE.Color(0xffffff),
      roughness: 0.38,
      metalness: 0.06,
      clearcoat: 0.35,
      clearcoatRoughness: 0.28,
      sheen: 0.35,
      sheenColor: new THREE.Color(0xffe0c2),
      transparent: origMat.transparent,
      alphaTest: origMat.alphaTest,
      side: origMat.side,
    });

    mat.customProgramCacheKey = () =>
      fullMeshAsStocking ? 'valkyrie_sheer_stocking_full_v3' : 'valkyrie_sheer_stocking_body_v3';

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vRestPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vRestPos = position;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vRestPos;
           uniform vec3 uSkinColor;
           uniform float uDenier;
           uniform float uLegMinY;
           uniform float uStockingTopY;
           uniform float uLegMaxX;
           uniform float uBandHeight;
           uniform float uHasTopBand;`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           {
             float yMask = smoothstep(uLegMinY - 0.02, uLegMinY + 0.015, vRestPos.y)
                         * (1.0 - smoothstep(uStockingTopY - 0.008, uStockingTopY + 0.008, vRestPos.y));
             float xMask = 1.0 - smoothstep(uLegMaxX * 0.85, uLegMaxX, abs(vRestPos.x));
             float stockingMask = clamp(yMask * xMask, 0.0, 1.0);

             float bandDist = uStockingTopY - vRestPos.y;
             float topBandMask = uHasTopBand * stockingMask
               * smoothstep(0.0, 0.005, bandDist)
               * (1.0 - smoothstep(uBandHeight * 0.82, uBandHeight, bandDist));
             float lacePattern = 0.86 + 0.14 * sin(vRestPos.x * 52.0);

             vec3 viewDir = normalize(vViewPosition);
             float ndotv = clamp(dot(normalize(normal), viewDir), 0.0, 1.0);
             float effectiveDenier = clamp(uDenier + topBandMask * 0.28 * lacePattern, 0.22, 0.96);
             float sheerTransmission = pow(ndotv, 1.35) * (1.0 - effectiveDenier);

             float microWeave = 0.98 + 0.02 * sin(vRestPos.y * 64.0);
             vec3 baseSkin = mix(uSkinColor, diffuseColor.rgb, 0.36);
             vec3 velvetBlack = vec3(0.02, 0.016, 0.026);
             vec3 stockingColor = mix(velvetBlack, baseSkin * 0.98, sheerTransmission) * microWeave;

             // 黄金时刻边缘丝绒反光，极致立体凸显大腿弧度
             float rimSheen = pow(1.0 - ndotv, 2.5) * 0.22 * (1.0 - topBandMask * 0.4);
             stockingColor += mix(vec3(0.78, 0.56, 0.48), vec3(0.48, 0.72, 0.98), smoothstep(-0.2, 0.4, vRestPos.x)) * rimSheen;

             diffuseColor.rgb = mix(diffuseColor.rgb, stockingColor, stockingMask);
             roughnessFactor = mix(0.46, 0.28 + topBandMask * 0.16, stockingMask);
           }`
        );
    };

    return mat;
  }

  private computeStockingTopY(minY: number, legHeight: number): number {
    const ratio = this.stockingStyle === 'pantyhose' ? 1.06 : 0.84;
    return minY + legHeight * ratio;
  }

  private syncStockingUniforms(): void {
    for (const u of this.stockingUniformsList) {
      u.uDenier.value = this.stockingDenier;
    }
    for (const item of this.bodyMetricsCache) {
      item.uniforms.uStockingTopY.value = this.computeStockingTopY(item.minY, item.legHeight);
      item.uniforms.uHasTopBand.value = this.stockingStyle === 'thigh-high' ? 1.0 : 0.0;
    }
  }

  private measureArmBoneLengths(vrm: VRM): void {
    const h = vrm.humanoid;
    if (!h) return;

    const hips = h.getNormalizedBoneNode('hips');
    const hipsParent = hips?.parent ?? vrm.scene;
    const invQ = hipsParent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const rootFwdInBone = new THREE.Vector3(0, 0, 1)
      .transformDirection(this.root.matrixWorld)
      .applyQuaternion(invQ);
    this.boneForwardSign = rootFwdInBone.z >= 0 ? 1 : -1;

    const rU = h.getNormalizedBoneNode('rightUpperArm');
    const rL = h.getNormalizedBoneNode('rightLowerArm');
    const rH = h.getNormalizedBoneNode('rightHand');
    const lU = h.getNormalizedBoneNode('leftUpperArm');
    const lL = h.getNormalizedBoneNode('leftLowerArm');
    const lH = h.getNormalizedBoneNode('leftHand');

    if (rU && rL && rH) {
      if (Math.abs(rL.position.x) > 0.01) {
        this.rightArmLocalSign = rL.position.x > 0 ? 1 : -1;
      }
      rU.getWorldPosition(this.tmpVecA);
      rL.getWorldPosition(this.tmpVecB);
      rH.getWorldPosition(this.tmpVecC);
      const d1 = this.tmpVecA.distanceTo(this.tmpVecB);
      const d2 = this.tmpVecB.distanceTo(this.tmpVecC);
      if (d1 > 0.05 && d2 > 0.05) {
        this.rightUpperLen = d1;
        this.rightLowerLen = d2;
      }
    }

    if (lU && lL && lH) {
      if (Math.abs(lL.position.x) > 0.01) {
        this.leftArmLocalSign = lL.position.x > 0 ? 1 : -1;
      }
      lU.getWorldPosition(this.tmpVecA);
      lL.getWorldPosition(this.tmpVecB);
      lH.getWorldPosition(this.tmpVecC);
      const d1 = this.tmpVecA.distanceTo(this.tmpVecB);
      const d2 = this.tmpVecB.distanceTo(this.tmpVecC);
      if (d1 > 0.05 && d2 > 0.05) {
        this.leftUpperLen = d1;
        this.leftLowerLen = d2;
      }
    }
    console.log(
      `[ValkyrieVRM] Arm signs -> R:${this.rightArmLocalSign}, L:${this.leftArmLocalSign}, boneFwd:${this.boneForwardSign}`
    );
  }

  private cacheSpringBoneGravity(vrm: VRM): void {
    const mgr = vrm.springBoneManager as unknown as {
      joints?: Iterable<{ settings?: { gravityDir?: THREE.Vector3; gravityPower?: number } }>;
    } | null;
    if (!mgr?.joints) return;

    for (const joint of mgr.joints) {
      if (joint?.settings?.gravityDir) {
        this.springBaseGravity.set(joint, {
          x: joint.settings.gravityDir.x,
          y: joint.settings.gravityDir.y,
          z: joint.settings.gravityDir.z,
          power: joint.settings.gravityPower ?? 0,
        });
      }
    }
  }

  private applyRecoilToSpringBones(state: CharacterAnimationState): void {
    if (this.springBaseGravity.size === 0) return;
    const impulse = this.recoilKickVel * 0.17;
    const isBreeze = this.isShowingPose(state) || state.isShowcase;
    const isActive = Math.abs(impulse) > 0.005 || state.isShooting || isBreeze;

    if (!isActive) {
      if (!this.springIsDirty) return;
      this.springBaseGravity.forEach((base, jointObj) => {
        const joint = jointObj as { settings?: { gravityDir?: THREE.Vector3; gravityPower?: number } };
        if (!joint.settings?.gravityDir) return;
        joint.settings.gravityDir.set(base.x, base.y, base.z);
        joint.settings.gravityPower = base.power;
      });
      this.springIsDirty = false;
      return;
    }

    this.springIsDirty = true;
    const breezeX = isBreeze ? Math.sin(this.animTimer * 1.65) * 0.22 : 0;
    const breezeZ = isBreeze ? Math.cos(this.animTimer * 1.15) * 0.14 : 0;

    this.springBaseGravity.forEach((base, jointObj) => {
      const joint = jointObj as { settings?: { gravityDir?: THREE.Vector3; gravityPower?: number } };
      if (!joint.settings?.gravityDir) return;

      joint.settings.gravityDir
        .set(
          base.x + breezeX + Math.sin(this.animTimer * 38) * Math.abs(impulse) * 0.26,
          base.y + impulse * 0.38,
          base.z + breezeZ - Math.abs(impulse) * 0.95
        )
        .normalize();
      joint.settings.gravityPower = base.power + Math.min(1.8, Math.abs(impulse) * 1.5) + (isBreeze ? 0.16 : 0);
    });
  }

  private buildCyberWings(): void {
    [-1, 1].forEach((side) => {
      const wingSide = new THREE.Group();
      wingSide.name = `wing_${side < 0 ? 'left' : 'right'}`;

      for (let i = 0; i < 3; i++) {
        const wingShape = new THREE.Shape();
        const length = 0.62 + i * 0.18;
        const width = 0.085 - i * 0.014;
        wingShape.moveTo(0, 0);
        wingShape.lineTo(length * 0.68, width * 0.45);
        wingShape.lineTo(length, 0);
        wingShape.lineTo(length * 0.52, -width * 0.45);
        wingShape.closePath();

        const geo = new THREE.ShapeGeometry(wingShape);
        const mat = new THREE.MeshBasicMaterial({
          color: i === 0 ? 0x38bdf8 : i === 1 ? 0xa855f7 : 0xf43f5e,
          transparent: true,
          opacity: 0.68,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });

        const blade = new THREE.Mesh(geo, mat);
        blade.position.set(side * 0.04, 0.05 - i * 0.085, -0.025 * i);
        blade.rotation.z = side * (0.36 + i * 0.26);
        blade.rotation.y = side * 0.26;
        wingSide.add(blade);
      }

      this.wingsRoot.add(wingSide);
    });
  }

  private buildPlaceholder(): void {
    const geo = new THREE.CylinderGeometry(0.11, 0.15, 1.5, 12);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      opacity: 0.3,
      transparent: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.75;
    this.fallbackGroup.add(mesh);
  }

  /**
   * 以统一标准人物空间 (+Z=正前方, +X=左侧, +Y=上方) 驱动骨骼欧拉角，
   * 自动按 boneForwardSign (-1 对应 VRM 0.x 绕Y旋转180°共轭 / +1 对应 VRM 1.0) 映射至归一化骨骼局部系
   */
  private dampBoneEuler(
    bone: THREE.Object3D | null | undefined,
    x: number,
    y: number,
    z: number,
    speed: number,
    dt: number
  ): void {
    if (!bone) return;
    const s = this.boneForwardSign;
    this.tmpEuler.set(x * s, y, z * s, 'XYZ');
    this.tmpQuatA.setFromEuler(this.tmpEuler);
    const alpha = 1 - Math.exp(-speed * dt);
    bone.quaternion.slerp(this.tmpQuatA, alpha);
  }

  private updateHumanoidAnimation(dt: number, state: CharacterAnimationState): void {
    if (!this.currentVrm?.humanoid) return;
    const h = this.currentVrm.humanoid;

    const hips = h.getNormalizedBoneNode('hips');
    const spine = h.getNormalizedBoneNode('spine');
    const chest = h.getNormalizedBoneNode('upperChest') || h.getNormalizedBoneNode('chest');
    const head = h.getNormalizedBoneNode('head');

    const rUpperArm = h.getNormalizedBoneNode('rightUpperArm');
    const rLowerArm = h.getNormalizedBoneNode('rightLowerArm');
    const rHand = h.getNormalizedBoneNode('rightHand');
    const lUpperArm = h.getNormalizedBoneNode('leftUpperArm');
    const lLowerArm = h.getNormalizedBoneNode('leftLowerArm');
    const lHand = h.getNormalizedBoneNode('leftHand');

    const lUpperLeg = h.getNormalizedBoneNode('leftUpperLeg');
    const rUpperLeg = h.getNormalizedBoneNode('rightUpperLeg');
    const lLowerLeg = h.getNormalizedBoneNode('leftLowerLeg');
    const rLowerLeg = h.getNormalizedBoneNode('rightLowerLeg');
    const lFoot = h.getNormalizedBoneNode('leftFoot');
    const rFoot = h.getNormalizedBoneNode('rightFoot');

    const smoothFast = 1 - Math.exp(-16 * dt);

    if (state.isMoving && !state.isRolling && !state.isSliding) {
      const actualSpeed = state.moveSpeed || (state.isSprinting ? 12.0 : 7.2);
      const strideRate = THREE.MathUtils.clamp(actualSpeed * 1.32, 4.5, 14.5);
      this.walkPhase += dt * strideRate;
    } else {
      this.walkPhase = THREE.MathUtils.lerp(this.walkPhase, 0, 1 - Math.exp(-8 * dt));
    }

    const stance = state.stance ?? (state.isCrouching ? 'crouch' : 'stand');
    const isProne = stance === 'prone';
    const isTraversal = !!state.traversalType && state.traversalType !== 'none';

    const canAllureIdle =
      !state.isMoving &&
      !state.isShooting &&
      !state.isAiming &&
      !state.isReloading &&
      !state.isRolling &&
      !state.isSliding &&
      !state.isInspecting &&
      !isProne &&
      !isTraversal &&
      (!state.isCrouching || this.activePose === 'glamour_crouch');

    if (canAllureIdle) {
      this.idleAllureTimer += dt;
    } else {
      this.idleAllureTimer = 0;
    }

    const wantsExplicitPose = this.activePose !== 'auto' && canAllureIdle;
    const wantsAutoAllure =
      this.activePose === 'auto' && canAllureIdle && stance === 'stand' && (Boolean(state.isShowcase) || this.idleAllureTimer > 2.6);
    const allureTarget = wantsExplicitPose || wantsAutoAllure ? 1.0 : 0.0;
    const blendRate = allureTarget > 0.5 ? 6.5 : 24.0;
    this.allureBlend = THREE.MathUtils.lerp(this.allureBlend, allureTarget, 1 - Math.exp(-blendRate * dt));

    if (!wantsExplicitPose && !wantsAutoAllure && hips) {
      hips.position.x = THREE.MathUtils.lerp(hips.position.x, 0, smoothFast);
    }

    if (state.isRolling) {
      const pivotY = this.initialHipsY * 0.72;
      const rollSin = Math.sin(state.rollProgress * Math.PI);
      const rollDip = rollSin * 0.22;
      this.modelPivot.position.y = pivotY - rollDip;
      this.modelPivot.position.z = 0;
      this.currentVrm.scene.position.y = -pivotY;
      this.modelPivot.rotation.x = state.rollProgress * Math.PI * 2;

      if (hips) {
        hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.14, smoothFast);
        this.dampBoneEuler(hips, 0.25, 0, 0, 18, dt);
      }
      this.dampBoneEuler(spine, 0.55, 0, 0, 18, dt);
      this.dampBoneEuler(chest, 0.35, 0, 0, 18, dt);
      this.dampBoneEuler(head, 0.45, 0, 0, 18, dt);

      this.dampBoneEuler(lUpperLeg, -1.65, 0.18, 0.06, 20, dt);
      this.dampBoneEuler(rUpperLeg, -1.65, -0.18, -0.06, 20, dt);
      this.dampBoneEuler(lLowerLeg, 2.25, 0, 0, 20, dt);
      this.dampBoneEuler(rLowerLeg, 2.25, 0, 0, 20, dt);
      this.dampBoneEuler(lFoot, 0.35, 0, 0, 16, dt);
      this.dampBoneEuler(rFoot, 0.35, 0, 0, 16, dt);
    } else if (isProne) {
      // 战术卧倒匍匐：向后居中偏移防止头胸插墙，同时压低重心紧贴地面不悬空
      this.modelPivot.position.y = THREE.MathUtils.lerp(this.modelPivot.position.y, 0.12, smoothFast);
      this.modelPivot.position.z = THREE.MathUtils.lerp(this.modelPivot.position.z, -0.42, smoothFast);
      this.currentVrm.scene.position.y = THREE.MathUtils.lerp(this.currentVrm.scene.position.y, 0, smoothFast);
      this.modelPivot.rotation.x = THREE.MathUtils.lerp(this.modelPivot.rotation.x, Math.PI * 0.47, smoothFast);

      if (hips) {
        hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY, smoothFast);
        const crawlRoll = state.isMoving ? Math.sin(this.walkPhase) * 0.09 : 0;
        this.dampBoneEuler(hips, 0.02, 0, crawlRoll, 14, dt);
      }
      this.dampBoneEuler(spine, -0.45 - state.lookPitch * 0.2, 0, 0, 14, dt);
      this.dampBoneEuler(chest, -0.48 - state.lookPitch * 0.25, 0, 0, 14, dt);
      this.dampBoneEuler(head, -0.42 - state.lookPitch * 0.35, 0, 0, 14, dt);

      const crawlL = state.isMoving ? Math.sin(this.walkPhase) * 0.36 : 0;
      const crawlR = state.isMoving ? Math.sin(this.walkPhase + Math.PI) * 0.36 : 0;
      this.dampBoneEuler(lUpperLeg, -0.04 + Math.max(0, crawlL) * 0.22, 0.06, 0.12, 14, dt);
      this.dampBoneEuler(rUpperLeg, -0.04 + Math.max(0, crawlR) * 0.22, -0.06, -0.12, 14, dt);
      this.dampBoneEuler(lLowerLeg, 0.08 + Math.max(0, -crawlL) * 0.48, 0, 0, 14, dt);
      this.dampBoneEuler(rLowerLeg, 0.08 + Math.max(0, -crawlR) * 0.48, 0, 0, 14, dt);
      this.dampBoneEuler(lFoot, 0.22, 0, 0, 12, dt);
      this.dampBoneEuler(rFoot, 0.22, 0, 0, 12, dt);
    } else if (isTraversal) {
      this.modelPivot.position.y = THREE.MathUtils.lerp(this.modelPivot.position.y, 0, smoothFast);
      this.modelPivot.position.z = THREE.MathUtils.lerp(this.modelPivot.position.z, 0, smoothFast);
      this.currentVrm.scene.position.y = THREE.MathUtils.lerp(this.currentVrm.scene.position.y, 0, smoothFast);
      const tp = state.traversalProgress ?? 0;
      const arch = Math.sin(tp * Math.PI);
      this.modelPivot.rotation.x = THREE.MathUtils.lerp(this.modelPivot.rotation.x, arch * 0.28, smoothFast);

      if (hips) {
        hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.12 * arch, smoothFast);
        this.dampBoneEuler(hips, -0.14 * arch, 0, 0, 18, dt);
      }
      this.dampBoneEuler(spine, 0.35 * arch, 0, 0, 18, dt);
      this.dampBoneEuler(chest, 0.16 * arch, 0, 0, 18, dt);
      this.dampBoneEuler(head, -0.25 * arch, 0, 0, 18, dt);

      if (state.traversalType === 'vault') {
        this.dampBoneEuler(lUpperLeg, -1.25 * arch - 0.2, 0.08, 0.06, 20, dt);
        this.dampBoneEuler(rUpperLeg, -0.65 * arch - 0.1, -0.08, -0.06, 20, dt);
        this.dampBoneEuler(lLowerLeg, 1.45 * arch + 0.15, 0, 0, 20, dt);
        this.dampBoneEuler(rLowerLeg, 1.15 * arch + 0.1, 0, 0, 20, dt);
      } else {
        this.dampBoneEuler(lUpperLeg, -1.35 * arch, 0.1, 0.08, 20, dt);
        this.dampBoneEuler(rUpperLeg, -1.15 * arch, -0.1, -0.08, 20, dt);
        this.dampBoneEuler(lLowerLeg, 1.75 * arch, 0, 0, 20, dt);
        this.dampBoneEuler(rLowerLeg, 1.55 * arch, 0, 0, 20, dt);
      }
      this.dampBoneEuler(lFoot, 0.25, 0, 0, 16, dt);
      this.dampBoneEuler(rFoot, 0.25, 0, 0, 16, dt);
    } else {
      this.modelPivot.position.y = THREE.MathUtils.lerp(this.modelPivot.position.y, 0, smoothFast);
      this.modelPivot.position.z = THREE.MathUtils.lerp(this.modelPivot.position.z, 0, smoothFast);
      this.currentVrm.scene.position.y = THREE.MathUtils.lerp(this.currentVrm.scene.position.y, 0, smoothFast);
      this.modelPivot.rotation.x = THREE.MathUtils.lerp(this.modelPivot.rotation.x, 0, smoothFast);

      if (state.isSliding) {
        if (hips) {
          hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.36, smoothFast);
          this.dampBoneEuler(hips, -0.26, -0.16, 0.06, 15, dt);
        }
        this.dampBoneEuler(spine, 0.42 - state.lookPitch * 0.25 - this.recoilOffset, 0.14, -0.06, 15, dt);
        this.dampBoneEuler(chest, -state.lookPitch * 0.22 - this.recoilKickPos * 0.35, 0.06, 0, 16, dt);
        this.dampBoneEuler(head, -state.lookPitch * 0.35 - 0.12, 0.05, -0.04, 16, dt);

        this.dampBoneEuler(rUpperLeg, -0.72, -0.05, -0.04, 16, dt);
        this.dampBoneEuler(rLowerLeg, 0.18, 0, 0, 16, dt);
        this.dampBoneEuler(rFoot, 0.18, 0, 0, 16, dt);

        this.dampBoneEuler(lUpperLeg, -1.12, 0.12, 0.08, 16, dt);
        this.dampBoneEuler(lLowerLeg, 1.65, 0, 0, 16, dt);
        this.dampBoneEuler(lFoot, 0.15, 0, 0, 16, dt);
      } else if (
        (stance === 'crouch' || state.isCrouching) &&
        !(this.activePose === 'glamour_crouch' && canAllureIdle)
      ) {
        // 现代战争低姿战术蹲伏 (保持双膝自然前顶外展与足底贴地，杜绝内八或后折)
        const crouchBob = state.isMoving ? Math.sin(this.walkPhase * 2) * 0.014 : 0;
        if (hips) {
          hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.28 + crouchBob, smoothFast);
          this.dampBoneEuler(hips, -0.1, -0.06, 0.03, 14, dt);
        }
        const recoilChestKick = this.recoilKickPos * 0.4;
        this.dampBoneEuler(spine, 0.22 - state.lookPitch * 0.3 - this.recoilOffset, 0.08, -0.03, 14, dt);
        this.dampBoneEuler(chest, -0.04 - state.lookPitch * 0.22 - recoilChestKick, 0.04, 0, 16, dt);
        this.dampBoneEuler(head, -state.lookPitch * 0.35 - 0.05, -0.03, 0, 14, dt);

        const step = state.isMoving ? Math.sin(this.walkPhase) * 0.26 : 0;
        const lThigh = -0.88 + step;
        const rThigh = -0.72 - step;
        const lKnee = Math.max(0.3, 1.42 - step * 0.45);
        const rKnee = Math.max(0.3, 1.28 + step * 0.45);
        this.dampBoneEuler(lUpperLeg, lThigh, 0.1, 0.09, 16, dt);
        this.dampBoneEuler(rUpperLeg, rThigh, -0.1, -0.09, 16, dt);
        this.dampBoneEuler(lLowerLeg, lKnee, 0, 0, 16, dt);
        this.dampBoneEuler(rLowerLeg, rKnee, 0, 0, 16, dt);
        this.dampBoneEuler(lFoot, -(lThigh + lKnee) * 0.78, 0, 0, 16, dt);
        this.dampBoneEuler(rFoot, -(rThigh + rKnee) * 0.78, 0, 0, 16, dt);
      } else {
        // 常规站立 / 疾跑 / 瞄准移动 (解剖学正确步态与平稳站姿)
        let hipRollStd = 0;
        if (hips) {
          if (state.isMoving) {
            const bobAmp = state.isSprinting ? 0.026 : 0.018;
            const targetY = this.initialHipsY - 0.015 + Math.sin(this.walkPhase * 2.0) * bobAmp;
            hips.position.y = THREE.MathUtils.lerp(hips.position.y, targetY, smoothFast);

            const swayAmp = state.isAiming ? 0.045 : state.isSprinting ? 0.09 : 0.075;
            const hipYaw = Math.sin(this.walkPhase) * swayAmp;
            const hipRoll = Math.cos(this.walkPhase) * (swayAmp * 0.55);
            const hipPitch = -0.04 + Math.abs(Math.sin(this.walkPhase)) * 0.02;
            hipRollStd = hipRoll;
            this.dampBoneEuler(hips, hipPitch, hipYaw, hipRoll, 16, dt);
          } else {
            const breathe = Math.sin(this.animTimer * 2.1) * 0.005;
            hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.008 + breathe, smoothFast);

            const idleHipYaw = state.isAiming ? -0.08 : 0.05;
            const idleHipRoll = state.isAiming ? 0.025 : 0.038;
            hipRollStd = idleHipRoll;
            this.dampBoneEuler(hips, -0.04, idleHipYaw, idleHipRoll, 10, dt);
          }
        }

        const sprintLean = state.isSprinting ? 0.22 : state.isAiming ? 0.07 : 0.04;
        const spineCompZ = -hipRollStd * 0.75;
        const spineCompY = state.isAiming ? 0.1 : state.isMoving ? -Math.sin(this.walkPhase) * 0.07 : -0.05;
        const recoilChestKick = this.recoilKickPos * 0.48;

        this.dampBoneEuler(
          spine,
          sprintLean - state.lookPitch * 0.34 - this.recoilOffset - recoilChestKick * 0.5,
          spineCompY,
          spineCompZ,
          14,
          dt
        );
        this.dampBoneEuler(
          chest,
          -0.05 - state.lookPitch * 0.22 - recoilChestKick,
          state.isAiming ? 0.05 : 0,
          0,
          16,
          dt
        );
        this.dampBoneEuler(
          head,
          -state.lookPitch * 0.35 + recoilChestKick * 0.35,
          state.isAiming ? -0.04 : 0,
          state.isAiming ? -0.03 : Math.sin(this.animTimer * 1.4) * 0.03,
          14,
          dt
        );

        if (wantsExplicitPose || wantsAutoAllure) {
          this.modelPivot.position.y = THREE.MathUtils.lerp(this.modelPivot.position.y, 0, smoothFast);
          this.modelPivot.position.z = THREE.MathUtils.lerp(this.modelPivot.position.z, 0, smoothFast);
          this.currentVrm.scene.position.y = THREE.MathUtils.lerp(this.currentVrm.scene.position.y, 0, smoothFast);
          this.modelPivot.rotation.x = THREE.MathUtils.lerp(this.modelPivot.rotation.x, 0, smoothFast);

          const t = this.animTimer;
          const breathe = Math.sin(t * 2.1) * 0.006;
          const sway = Math.sin(t * 1.35) * 0.018;
          const poseId: AllurePoseId = wantsExplicitPose ? this.activePose : 'auto';
          const camPitchHead = this.lastHeadCamPitch;
          const camYawHead = this.lastHeadCamYaw;

          if (poseId === 'hip_wink') {
            if (hips) {
              hips.position.x = THREE.MathUtils.lerp(hips.position.x, 0.042, smoothFast);
              hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.032 + breathe, smoothFast);
              this.dampBoneEuler(hips, -0.08, -0.32 + sway, 0.125, 10, dt);
            }
            this.dampBoneEuler(spine, 0.05, 0.24 - sway * 0.6, -0.095, 10, dt);
            this.dampBoneEuler(chest, -0.1, 0.16, -0.04, 10, dt);
            this.dampBoneEuler(head, -0.06 + camPitchHead, 0.22 + camYawHead, -0.12, 12, dt);

            this.dampBoneEuler(lUpperLeg, -0.06, 0.05, 0.01, 12, dt);
            this.dampBoneEuler(lLowerLeg, 0.09, 0, 0, 12, dt);
            this.dampBoneEuler(lFoot, -0.04, 0.04, 0, 12, dt);

            this.dampBoneEuler(rUpperLeg, -0.34, -0.28, -0.15, 12, dt);
            this.dampBoneEuler(rLowerLeg, 0.58, 0, 0, 12, dt);
            this.dampBoneEuler(rFoot, -0.2, -0.05, 0, 12, dt);

            this.poseRGripPos.set(-0.15, 0.93, 0.02);
            this.poseRPolePos.set(-0.42, 1.08, -0.18);
            this.poseLGripPos.set(0.21, 1.31 + Math.sin(t * 2.0) * 0.015, 0.08);
            this.poseLPolePos.set(0.42, 1.20, 0.04);
            this.poseRHandEuler.set(0.15, 0, -0.35 * this.rightArmLocalSign);
            this.poseLHandEuler.set(-0.18, 0.16 * this.leftArmLocalSign, 0.22 * this.leftArmLocalSign);
          } else if (poseId === 'hair_flip') {
            if (hips) {
              hips.position.x = THREE.MathUtils.lerp(hips.position.x, -0.036, smoothFast);
              hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.022 + breathe, smoothFast);
              this.dampBoneEuler(hips, -0.09, 0.22 + sway, -0.105, 10, dt);
            }
            this.dampBoneEuler(spine, 0.02, -0.16, 0.08, 10, dt);
            this.dampBoneEuler(chest, -0.14, -0.12, 0.04, 10, dt);
            this.dampBoneEuler(head, -0.12 + camPitchHead, 0.14 + camYawHead, 0.11, 12, dt);

            this.dampBoneEuler(lUpperLeg, -0.28, 0.22, 0.12, 12, dt);
            this.dampBoneEuler(lLowerLeg, 0.48, 0, 0, 12, dt);
            this.dampBoneEuler(lFoot, -0.16, 0.04, 0, 12, dt);

            this.dampBoneEuler(rUpperLeg, -0.04, -0.04, -0.02, 12, dt);
            this.dampBoneEuler(rLowerLeg, 0.08, 0, 0, 12, dt);
            this.dampBoneEuler(rFoot, -0.04, -0.03, 0, 12, dt);

            this.poseRGripPos.set(-0.21, 1.43 + Math.sin(t * 2.2) * 0.018, -0.02);
            this.poseRPolePos.set(-0.46, 1.36, 0.04);
            this.poseLGripPos.set(0.21, 1.40 + Math.cos(t * 2.1) * 0.018, 0.05);
            this.poseLPolePos.set(0.45, 1.30, 0.06);
            this.poseRHandEuler.set(-0.22, -0.18 * this.rightArmLocalSign, -0.22 * this.rightArmLocalSign);
            this.poseLHandEuler.set(-0.22, 0.18 * this.leftArmLocalSign, 0.22 * this.leftArmLocalSign);
          } else if (poseId === 'glamour_crouch') {
            if (hips) {
              hips.position.x = THREE.MathUtils.lerp(hips.position.x, 0.026, smoothFast);
              hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.34 + breathe, smoothFast);
              this.dampBoneEuler(hips, -0.12, -0.26 + sway * 0.5, 0.06, 12, dt);
            }
            this.dampBoneEuler(spine, 0.18, 0.20, -0.05, 12, dt);
            this.dampBoneEuler(chest, -0.08, 0.14, -0.02, 12, dt);
            this.dampBoneEuler(head, -0.12 + camPitchHead, 0.16 + camYawHead, -0.11, 12, dt);

            this.dampBoneEuler(rUpperLeg, -1.04, -0.16, -0.08, 14, dt);
            this.dampBoneEuler(rLowerLeg, 1.64, 0, 0, 14, dt);
            this.dampBoneEuler(rFoot, -0.44, -0.04, 0, 14, dt);

            this.dampBoneEuler(lUpperLeg, -0.62, 0.24, 0.20, 14, dt);
            this.dampBoneEuler(lLowerLeg, 0.86, 0, 0, 14, dt);
            this.dampBoneEuler(lFoot, -0.22, 0.06, 0, 14, dt);

            this.poseRGripPos.set(-0.14, 0.66, 0.04);
            this.poseRPolePos.set(-0.38, 0.84, -0.16);
            this.poseLGripPos.set(0.18, 0.72, 0.24);
            this.poseLPolePos.set(0.36, 0.90, 0.02);
            this.poseRHandEuler.set(0.18, 0, -0.3 * this.rightArmLocalSign);
            this.poseLHandEuler.set(0.28, 0.1 * this.leftArmLocalSign, 0.1 * this.leftArmLocalSign);
          } else if (poseId === 'blow_kiss') {
            const cycleCount = Math.floor(t * 0.42);
            const kissT = (t * 0.42) % 1;
            const extend = kissT < 0.35 ? 0 : kissT < 0.68 ? (kissT - 0.35) / 0.33 : Math.max(0, 1 - (kissT - 0.68) / 0.32);

            if (hips) {
              hips.position.x = THREE.MathUtils.lerp(hips.position.x, 0.036, smoothFast);
              hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.015 + breathe, smoothFast);
              this.dampBoneEuler(hips, -0.07, -0.20 + sway, 0.10, 10, dt);
            }
            this.dampBoneEuler(spine, 0.03, 0.15, -0.07, 10, dt);
            this.dampBoneEuler(chest, -0.08, 0.10, -0.03, 10, dt);
            this.dampBoneEuler(head, -0.06 + camPitchHead, 0.12 + camYawHead, -0.13, 12, dt);

            this.dampBoneEuler(lUpperLeg, -0.04, 0.04, 0.02, 12, dt);
            this.dampBoneEuler(lLowerLeg, 0.06, 0, 0, 12, dt);
            this.dampBoneEuler(lFoot, -0.02, 0.03, 0, 12, dt);

            // 小腿后翘 Pop-Heel 俏皮性感
            this.dampBoneEuler(rUpperLeg, 0.18, -0.14, -0.08, 12, dt);
            this.dampBoneEuler(rLowerLeg, 1.12, 0, 0, 12, dt);
            this.dampBoneEuler(rFoot, 0.25, 0, 0, 12, dt);

            this.poseLGripPos.set(0.15, 0.93, 0.03);
            this.poseLPolePos.set(0.41, 1.06, -0.16);
            this.poseRGripPos.set(
              THREE.MathUtils.lerp(-0.07, -0.10, extend),
              THREE.MathUtils.lerp(1.29, 1.27, extend),
              THREE.MathUtils.lerp(0.24, 0.46, extend)
            );
            this.poseRPolePos.set(-0.28, 1.12, 0.06);
            this.poseRHandEuler.set(-0.28 * (1 - extend), 0, -0.12 * this.rightArmLocalSign);
            this.poseLHandEuler.set(0.15, 0, 0.32 * this.leftArmLocalSign);

            if (kissT > 0.4 && kissT < 0.52 && this.kissBurstCycle !== cycleCount) {
              this.kissBurstCycle = cycleCount;
              this.emitKissParticles(this.poseRGripPos);
            }
          } else {
            // 'auto': S 曲线偏胯重心待机
            if (hips) {
              hips.position.x = THREE.MathUtils.lerp(hips.position.x, 0.032, smoothFast);
              hips.position.y = THREE.MathUtils.lerp(hips.position.y, this.initialHipsY - 0.024 + breathe, smoothFast);
              this.dampBoneEuler(hips, -0.06, -0.16 + sway, 0.095, 9, dt);
            }
            this.dampBoneEuler(spine, 0.04, 0.14 - sway * 0.5, -0.075, 9, dt);
            this.dampBoneEuler(chest, -0.08, 0.08, -0.03, 9, dt);
            this.dampBoneEuler(head, camPitchHead - 0.03, camYawHead * 0.85, -0.07 + Math.sin(t * 1.2) * 0.04, 10, dt);

            this.dampBoneEuler(lUpperLeg, -0.08, 0.05, 0.01, 10, dt);
            this.dampBoneEuler(lLowerLeg, 0.12, 0, 0, 10, dt);
            this.dampBoneEuler(lFoot, -0.04, 0.04, 0, 10, dt);

            this.dampBoneEuler(rUpperLeg, -0.24, -0.22, -0.12, 10, dt);
            this.dampBoneEuler(rLowerLeg, 0.42, 0, 0, 10, dt);
            this.dampBoneEuler(rFoot, -0.14, -0.05, 0, 10, dt);

            this.poseLGripPos.set(0.20, 0.90, 0.04);
            this.poseLPolePos.set(0.36, 1.06, -0.14);
            this.poseRGripPos.set(-0.22, 0.84, 0.08);
            this.poseRPolePos.set(-0.34, 1.04, -0.16);
            this.poseRHandEuler.set(0.08, 0, -0.14 * this.rightArmLocalSign);
            this.poseLHandEuler.set(0.14, 0, 0.25 * this.leftArmLocalSign);
          }
        } else if (state.isMoving) {
          const legAmp = state.isSprinting ? 0.78 : state.isAiming ? 0.38 : 0.56;
          const dirSign = state.strafeZ !== undefined && state.strafeZ < -0.15 ? -1.0 : 1.0;
          const sinL = Math.sin(this.walkPhase) * dirSign;
          const cosL = Math.cos(this.walkPhase) * dirSign;
          const sinR = Math.sin(this.walkPhase + Math.PI) * dirSign;
          const cosR = Math.cos(this.walkPhase + Math.PI) * dirSign;
          const latTilt = (state.strafeX || 0) * 0.09;

          const lThigh = THREE.MathUtils.clamp(sinL * legAmp, -0.82, 0.58);
          const rThigh = THREE.MathUtils.clamp(sinR * legAmp, -0.82, 0.58);
          this.dampBoneEuler(lUpperLeg, lThigh, 0.03, 0.016 + latTilt, 18, dt);
          this.dampBoneEuler(rUpperLeg, rThigh, -0.03, -0.016 + latTilt, 18, dt);

          const lKnee = THREE.MathUtils.clamp(-sinL * legAmp * 1.15 + Math.max(0, cosL) * 0.38, 0.05, 1.32);
          const rKnee = THREE.MathUtils.clamp(-sinR * legAmp * 1.15 + Math.max(0, cosR) * 0.38, 0.05, 1.32);
          this.dampBoneEuler(lLowerLeg, lKnee, 0, 0, 18, dt);
          this.dampBoneEuler(rLowerLeg, rKnee, 0, 0, 18, dt);

          this.dampBoneEuler(lFoot, THREE.MathUtils.clamp(-(lThigh + lKnee) * 0.65, -0.35, 0.25), 0, 0, 18, dt);
          this.dampBoneEuler(rFoot, THREE.MathUtils.clamp(-(rThigh + rKnee) * 0.65, -0.35, 0.25), 0, 0, 18, dt);
        } else {
          // 常规持枪站姿
          this.dampBoneEuler(lUpperLeg, -0.06, 0.04, 0.02, 10, dt);
          this.dampBoneEuler(rUpperLeg, 0.04, -0.04, -0.02, 10, dt);
          this.dampBoneEuler(lLowerLeg, 0.10, 0, 0, 10, dt);
          this.dampBoneEuler(rLowerLeg, 0.05, 0, 0, 10, dt);
          this.dampBoneEuler(lFoot, -0.04, 0.03, 0, 10, dt);
          this.dampBoneEuler(rFoot, -0.05, -0.03, 0, 10, dt);
        }
      }
    }

    // 3. 武器插槽目标位姿
    const aimPitch = state.lookPitch;
    const recoilKick = this.recoilOffset + this.recoilKickPos * 0.08;
    const recoilP = this.recoilPitch;
    const hipsDelta = hips ? hips.position.y - this.initialHipsY : 0;

    if (state.isRolling) {
      this.targetWeaponPos.set(-0.06, 0.85, 0.14);
      this.targetWeaponRot.set(0.25, -0.15, 0.1);
    } else if (isProne) {
      this.targetWeaponPos.set(-0.09, 0.29, 0.24 - recoilKick);
      this.targetWeaponRot.set(aimPitch * 0.65 + recoilP, 0, 0);
    } else if (isTraversal) {
      const upReach = state.traversalType === 'mantle' && (state.traversalProgress ?? 0) < 0.65 ? 0.35 : 0.05;
      this.targetWeaponPos.set(-0.14, 1.2 + upReach, 0.25);
      this.targetWeaponRot.set(-0.4, -0.25, 0.15);
    } else if (state.isInspecting) {
      const inspectT = this.animTimer * 2.5;
      this.targetWeaponPos.set(
        Math.sin(inspectT * 0.5) * 0.06,
        1.24 + Math.sin(inspectT) * 0.028,
        0.31
      );
      this.targetWeaponRot.set(
        0.16 + Math.sin(inspectT) * 0.14,
        Math.sin(inspectT * 0.7) * 0.45,
        Math.cos(inspectT * 0.6) * 0.22
      );
    } else if (state.isSliding) {
      this.targetWeaponPos.set(-0.14, 1.18 + hipsDelta, 0.24 - recoilKick);
      this.targetWeaponRot.set(aimPitch + recoilP + 0.06, -0.06, -0.08);
    } else if (stance === 'crouch' || state.isCrouching) {
      this.targetWeaponPos.set(-0.12, 1.24 + hipsDelta, 0.22 - recoilKick);
      this.targetWeaponRot.set(aimPitch + recoilP, 0, 0);
    } else if (state.isAiming) {
      this.targetWeaponPos.set(-0.07, 1.25, 0.24 - recoilKick);
      this.targetWeaponRot.set(aimPitch + recoilP, 0, 0);
    } else if (state.isSprinting) {
      // 现代战争战术冲刺：枪口斜下低姿携枪，绝不遮挡伊芙背影曲线
      const sprintBob = Math.sin(this.walkPhase) * 0.032;
      this.targetWeaponPos.set(-0.11, 1.08 + sprintBob, 0.21);
      this.targetWeaponRot.set(-0.32 + aimPitch * 0.35 + recoilP, -0.2, 0.12);
    } else {
      const walkBobY = state.isMoving
        ? Math.sin(this.walkPhase * 2) * 0.012
        : Math.sin(this.animTimer * 2.2) * 0.004;
      const walkBobX = state.isMoving ? Math.cos(this.walkPhase) * 0.008 : 0;
      this.targetWeaponPos.set(-0.10 + walkBobX, 1.16 + walkBobY, 0.22 - recoilKick);
      this.targetWeaponRot.set(aimPitch + recoilP, 0, 0);
    }

    const wepSmooth = 1 - Math.exp(-22 * dt);
    this.targetWeaponQuat.setFromEuler(this.targetWeaponRot);
    this.rightHandSocket.position.lerp(this.targetWeaponPos, wepSmooth);
    this.rightHandSocket.quaternion.slerp(this.targetWeaponQuat, wepSmooth);

    // 4. 实时骨骼空间双臂 2-Bone IK
    this.root.updateMatrixWorld(true);

    const rootWorldQuatInv = this.root.getWorldQuaternion(this.tmpQuatC).invert();
    const qWep = this.rightHandSocket.quaternion;
    const wepPos = this.rightHandSocket.position;

    // 右手紧握后握把，左手根据换弹/切枪/施法阶段动态分离护木
    const rGripPos = this.tmpRGripPos.set(0, -0.04, 0.02).applyQuaternion(qWep).add(wepPos);
    let lOffX = 0.03;
    let lOffY = -0.03;
    let lOffZ = 0.17;
    if (state.isReloading) {
      const rp = state.reloadProgress ?? 0;
      if (state.reloadStage === 'eject') {
        const pull = Math.sin(Math.min(1, rp / 0.34) * Math.PI * 0.5);
        lOffX = 0.03 + pull * 0.09;
        lOffY = -0.03 - pull * 0.19;
        lOffZ = 0.17 - pull * 0.11;
      } else if (state.reloadStage === 'insert') {
        const push = Math.sin(((rp - 0.34) / 0.4) * Math.PI);
        lOffX = 0.03 + Math.abs(push) * 0.06;
        lOffY = -0.03 - Math.abs(push) * 0.14;
        lOffZ = 0.17 - Math.abs(push) * 0.08;
      } else if (state.reloadStage === 'chamber') {
        lOffX = -0.04;
        lOffY = 0.03;
        lOffZ = 0.06;
      }
    } else if (state.skillCastType && state.skillCastType !== 'none') {
      const sp = Math.sin((state.skillCastProgress ?? 0.5) * Math.PI);
      lOffX = 0.03 + sp * 0.24;
      lOffY = -0.03 + sp * 0.22;
      lOffZ = 0.17 + sp * 0.14;
    }
    const lGripPos = this.tmpLGripPos.set(lOffX, lOffY, lOffZ).applyQuaternion(qWep).add(wepPos);

    const blend = this.allureBlend;
    if (rUpperArm && rLowerArm && rUpperArm.parent) {
      const rShoulderInRoot = rUpperArm.getWorldPosition(this.tmpVecC);
      this.root.worldToLocal(rShoulderInRoot);
      const rPoleInRoot = this.tmpVecD.set(
        rShoulderInRoot.x - 0.18,
        rShoulderInRoot.y - 0.34,
        rShoulderInRoot.z - 0.16
      );
      if (blend > 0.02) {
        rGripPos.lerp(this.poseRGripPos, blend);
        rPoleInRoot.lerp(this.poseRPolePos, blend);
      }

      const rArmIK = this.solveTwoBoneIK(
        rShoulderInRoot,
        rGripPos,
        rPoleInRoot,
        this.rightUpperLen,
        this.rightLowerLen,
        false,
        this.rightArmLocalSign
      );

      const parentInRootQuat = rUpperArm.parent
        .getWorldQuaternion(this.tmpQuatA)
        .premultiply(rootWorldQuatInv);
      const qUpperLocal = this.ikParentInv.copy(parentInRootQuat).invert().multiply(rArmIK.qUpper);

      rUpperArm.quaternion.copy(qUpperLocal);
      rLowerArm.quaternion.copy(rArmIK.qLower);

      if (rHand) {
        if (blend > 0.5) {
          rHand.quaternion.setFromEuler(this.poseRHandEuler);
        } else {
          rHand.quaternion.setFromEuler(this.tmpEuler.set(0.15, 0, -0.18 * this.rightArmLocalSign, 'XYZ'));
        }
      }
    }

    if (lUpperArm && lLowerArm && lUpperArm.parent) {
      const lShoulderInRoot = lUpperArm.getWorldPosition(this.tmpVecC);
      this.root.worldToLocal(lShoulderInRoot);
      // 左手肘严格指引向外侧下方与略微后方 (-Z)，彻底防止手肘翻转翘向脑后！
      const lPoleInRoot = this.tmpVecD.set(
        lShoulderInRoot.x + 0.18,
        lShoulderInRoot.y - 0.36,
        lShoulderInRoot.z - 0.14
      );
      if (blend > 0.02) {
        lGripPos.lerp(this.poseLGripPos, blend);
        lPoleInRoot.lerp(this.poseLPolePos, blend);
      }

      const lArmIK = this.solveTwoBoneIK(
        lShoulderInRoot,
        lGripPos,
        lPoleInRoot,
        this.leftUpperLen,
        this.leftLowerLen,
        true,
        this.leftArmLocalSign
      );

      const parentInRootQuat = lUpperArm.parent
        .getWorldQuaternion(this.tmpQuatA)
        .premultiply(rootWorldQuatInv);
      const qUpperLocal = this.ikParentInv.copy(parentInRootQuat).invert().multiply(lArmIK.qUpper);

      lUpperArm.quaternion.copy(qUpperLocal);
      lLowerArm.quaternion.copy(lArmIK.qLower);

      if (lHand) {
        if (blend > 0.5) {
          lHand.quaternion.setFromEuler(this.poseLHandEuler);
        } else {
          lHand.quaternion.setFromEuler(this.tmpEuler.set(0.12, 0.2 * this.leftArmLocalSign, 0.15 * this.leftArmLocalSign, 'XYZ'));
        }
      }
    }
  }

  /**
   * 正交基底锁定平面 Two-Bone IK (彻底消除 setFromUnitVectors 滚转翻转导致的左臂扭断)
   */
  private solveTwoBoneIK(
    rootPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    polePos: THREE.Vector3,
    l1: number,
    l2: number,
    isLeft: boolean,
    armLocalSign: number
  ): { qUpper: THREE.Quaternion; qLower: THREE.Quaternion; qLowerWorld: THREE.Quaternion } {
    const ret = isLeft ? this.ikRetLeft : this.ikRetRight;
    const rootToTarget = this.ikRootToTarget.copy(targetPos).sub(rootPos);
    const dist = rootToTarget.length();
    const minDist = Math.abs(l1 - l2) + 0.005;
    const maxDist = (l1 + l2) * 0.96;
    const clampedDist = THREE.MathUtils.clamp(dist, minDist, maxDist);

    const cosAlpha = THREE.MathUtils.clamp(
      (l1 * l1 + clampedDist * clampedDist - l2 * l2) / (2 * l1 * clampedDist),
      -1,
      1
    );
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    const d = this.ikD;
    if (dist > 1e-5) d.copy(rootToTarget).divideScalar(dist);
    else d.set(0, 0, 1);

    const poleDir = this.ikPoleDir.copy(polePos).sub(rootPos);
    const bendDir = this.ikBendDir.copy(poleDir).addScaledVector(d, -poleDir.dot(d));
    if (bendDir.lengthSq() < 1e-6) bendDir.set(isLeft ? 0.4 : -0.4, -0.9, -0.2);
    bendDir.normalize();

    const upperDir = this.ikUpperDir.copy(d).multiplyScalar(cosAlpha).addScaledVector(bendDir, sinAlpha).normalize();
    const elbowPos = this.ikElbowPos.copy(rootPos).addScaledVector(upperDir, l1);
    const effectiveTarget = this.ikInitialDir.copy(rootPos).addScaledVector(d, clampedDist);
    const lowerDir = this.ikLowerDir.copy(effectiveTarget).sub(elbowPos).normalize();

    // 使用正交基 (bx, by, bz)：精确匹配 VRM 0.x (左臂=-X, 右臂=+X) 与 VRM 1.0 (左臂=+X, 右臂=-X)
    const antiBend = this.ikAntiBend.copy(bendDir).negate();
    if (armLocalSign > 0) {
      this.ikBx.copy(upperDir);
    } else {
      this.ikBx.copy(upperDir).negate();
    }

    if (isLeft) {
      this.ikBy.crossVectors(antiBend, upperDir);
    } else {
      this.ikBy.crossVectors(upperDir, antiBend);
    }

    if (this.ikBy.lengthSq() < 1e-6) this.ikBy.set(0, 1, 0);
    else this.ikBy.normalize();
    this.ikBz.crossVectors(this.ikBx, this.ikBy).normalize();

    this.ikMat.makeBasis(this.ikBx, this.ikBy, this.ikBz);
    ret.qUpper.setFromRotationMatrix(this.ikMat);

    // 小臂严格共用同一个弯曲铰链平面法线 ikBy
    if (armLocalSign > 0) {
      this.ikBx.copy(lowerDir);
    } else {
      this.ikBx.copy(lowerDir).negate();
    }
    this.ikBz.crossVectors(this.ikBx, this.ikBy).normalize();
    this.ikMat.makeBasis(this.ikBx, this.ikBy, this.ikBz);
    ret.qLowerWorld.setFromRotationMatrix(this.ikMat);

    const qUpperInv = this.ikQUpperInv.copy(ret.qUpper).invert();
    ret.qLower.copy(qUpperInv).multiply(ret.qLowerWorld);

    return ret;
  }

  private getHeartTexture(): THREE.CanvasTexture | null {
    if (this.cachedHeartTex) return this.cachedHeartTex;
    if (typeof document === 'undefined') return null;

    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (!ctx) return null;

    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(255, 192, 224, 0.95)');
    g.addColorStop(0.5, 'rgba(244, 114, 182, 0.5)');
    g.addColorStop(1, 'rgba(244, 114, 182, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);

    ctx.fillStyle = '#ffe4f2';
    ctx.beginPath();
    ctx.moveTo(32, 48);
    ctx.bezierCurveTo(10, 34, 10, 16, 23, 16);
    ctx.bezierCurveTo(28, 16, 32, 20, 32, 23);
    ctx.bezierCurveTo(32, 20, 36, 16, 41, 16);
    ctx.bezierCurveTo(54, 16, 54, 34, 32, 48);
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.cachedHeartTex = tex;
    return tex;
  }

  private emitKissParticles(localOrigin: THREE.Vector3): void {
    const tex = this.getHeartTexture();
    if (this.kissParticlePool.length === 0) {
      for (let i = 0; i < 10; i++) {
        const sp = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: tex,
            color: 0xff9ec7,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        sp.visible = false;
        sp.scale.setScalar(0.14);
        this.root.add(sp);
        this.kissParticlePool.push({ sprite: sp, vel: new THREE.Vector3(), life: 0, maxLife: 1.2 });
      }
    }

    let spawned = 0;
    for (const p of this.kissParticlePool) {
      if (p.life <= 0 && spawned < 3) {
        spawned++;
        p.life = 1.15 + spawned * 0.15;
        p.maxLife = p.life;
        p.sprite.position.set(
          localOrigin.x + (Math.random() - 0.5) * 0.08,
          localOrigin.y + (Math.random() - 0.5) * 0.06,
          localOrigin.z + 0.06
        );
        p.vel.set((Math.random() - 0.5) * 0.18, 0.28 + Math.random() * 0.18, 0.55 + Math.random() * 0.25);
        p.sprite.scale.setScalar(0.11 + spawned * 0.025);
        p.sprite.visible = true;
      }
    }
  }

  private updateKissParticles(dt: number): void {
    for (const p of this.kissParticlePool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        p.sprite.material.opacity = 0;
        continue;
      }
      p.sprite.position.addScaledVector(p.vel, dt);
      const ratio = p.life / p.maxLife;
      p.sprite.material.opacity = Math.sin(ratio * Math.PI) * 0.92;
      p.sprite.scale.setScalar(0.13 + (1 - ratio) * 0.12);
    }
  }

  private updateLookAt(dt: number, state: CharacterAnimationState): void {
    const vrm = this.currentVrm;
    if (!vrm) return;

    const wantEye = Boolean(state.cameraWorldPos && (state.isShowcase || this.allureBlend > 0.18));
    let targetYaw = 0;
    let targetPitch = 0;

    if (wantEye && state.cameraWorldPos) {
      this.tmpVecA.copy(state.cameraWorldPos);
      this.root.worldToLocal(this.tmpVecA);
      if (this.tmpVecA.z > -0.25) {
        vrm.lookAt?.lookAt(state.cameraWorldPos);
        targetYaw = THREE.MathUtils.clamp(Math.atan2(this.tmpVecA.x, Math.max(0.35, this.tmpVecA.z)) * 0.48, -0.42, 0.42);
        targetPitch = THREE.MathUtils.clamp((1.48 - this.tmpVecA.y) * 0.22, -0.22, 0.22);
      } else {
        this.root.localToWorld(this.tmpVecB.set(0, 1.48, 3.5));
        vrm.lookAt?.lookAt(this.tmpVecB);
      }
    } else if (vrm.lookAt) {
      this.root.localToWorld(this.tmpVecB.set(0, 1.48, 3.5));
      vrm.lookAt.lookAt(this.tmpVecB);
    }

    const lerpK = 1 - Math.exp(-8 * dt);
    this.lastHeadCamYaw = THREE.MathUtils.lerp(this.lastHeadCamYaw, targetYaw, lerpK);
    this.lastHeadCamPitch = THREE.MathUtils.lerp(this.lastHeadCamPitch, targetPitch, lerpK);
  }

  private updateExpressions(dt: number, state: CharacterAnimationState): void {
    if (!this.currentVrm?.expressionManager) return;
    const em = this.currentVrm.expressionManager;

    this.blinkTimer += dt;
    if (this.blinkTimer >= this.nextBlinkTime) {
      this.isBlinking = true;
      if (this.blinkTimer >= this.nextBlinkTime + 0.14) {
        this.isBlinking = false;
        this.blinkTimer = 0;
        this.nextBlinkTime = 2.2 + Math.random() * 3.4;
      }
    }

    const pose = this.activePose;
    const inPose = this.isShowingPose(state);
    const winkPulse =
      inPose && pose === 'hip_wink'
        ? (this.animTimer % 2.8) < 0.42
          ? 0.96
          : 0.0
        : inPose && pose === 'blow_kiss' && (this.animTimer * 0.42) % 1 > 0.35 && (this.animTimer * 0.42) % 1 < 0.72
          ? 0.94
          : 0.0;

    const targetBlink = winkPulse > 0.2 ? 0.0 : this.isBlinking ? 1.0 : 0.0;
    this.blinkWeight = THREE.MathUtils.lerp(this.blinkWeight, targetBlink, 1 - Math.exp(-32 * dt));
    em.setValue('blink', this.blinkWeight);

    const targetAngry = state.isShooting ? 0.36 : state.isAiming || state.isSliding ? 0.22 : 0.0;
    const kissLipPhase = inPose && pose === 'blow_kiss' && (this.animTimer * 0.42) % 1 > 0.25 && (this.animTimer * 0.42) % 1 < 0.65;
    const targetOh = kissLipPhase ? 0.65 : 0.0;
    const targetAa = state.isShooting ? 0.14 : state.isSprinting ? 0.06 : inPose && pose === 'hair_flip' ? 0.12 : 0.0;
    const targetRelaxed = inPose && (pose === 'hair_flip' || pose === 'glamour_crouch' || pose === 'auto') ? 0.38 : 0.0;
    const targetHappy = state.isInspecting || inPose ? 0.56 : state.isShooting || state.isAiming ? 0.0 : 0.24;

    const exprLerp = 1 - Math.exp(-12 * dt);
    this.exprAngry = THREE.MathUtils.lerp(this.exprAngry, targetAngry, exprLerp);
    this.exprAa = THREE.MathUtils.lerp(this.exprAa, targetAa, exprLerp);
    this.exprHappy = THREE.MathUtils.lerp(this.exprHappy, targetHappy, exprLerp);
    this.exprWinkR = THREE.MathUtils.lerp(this.exprWinkR, winkPulse, 1 - Math.exp(-26 * dt));
    this.exprRelaxed = THREE.MathUtils.lerp(this.exprRelaxed, targetRelaxed, exprLerp);
    this.exprOh = THREE.MathUtils.lerp(this.exprOh, targetOh, exprLerp);

    em.setValue('angry', this.exprAngry);
    em.setValue('aa', this.exprAa);
    em.setValue('happy', this.exprHappy);
    em.setValue('blinkRight', this.exprWinkR);
    em.setValue('relaxed', this.exprRelaxed);
    em.setValue('oh', this.exprOh);
    em.setValue('surprised', 0.0);
  }
}