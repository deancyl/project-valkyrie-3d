import * as THREE from 'three';
import { GameFeel } from '../feedback/GameFeel';
import { Stance, TacticalArenaLike } from '../world/TacticalWorld';
import { WeaponConfig } from '../combat/Weapons';

export type ViewMode = 'tps' | 'fps';

/**
 * 现代战争 / 剑星 一/三人称双视角、碰墙防穿模弹簧臂与开镜缩放控制器
 */
export class CameraController {
  public yaw = 0;
  public pitch = 0;
  public targetYaw = 0;
  public targetPitch = 0;
  public mouseSensitivity = 1.0;

  public viewMode: ViewMode = 'tps';
  public lockedViewMode: ViewMode | null = null;
  /** 第三人称肩位偏置：-1 = 镜头在左肩（人物位于画面右侧），1 = 镜头在右肩（人物位于画面左侧） */
  public shoulderSide: -1 | 1 = -1;

  public isFreeLook = false;
  public freeLookYaw = 0;
  public freeLookPitch = 0;
  public freeLookRadius = 2.15;

  public camRecoilPitch = 0;
  public camRecoilYaw = 0;
  private currentCamRoll = 0;

  private currentCameraDist = 2.8;
  private currentCameraHeight = 1.45;
  private currentCameraSide = -0.85;
  private currentArmRatio = 1.0;
  private currentEyeHeight = 1.48;
  private lastCamFov = -1;

  private readonly tmpSideVec = new THREE.Vector3();
  private readonly tmpBackVec = new THREE.Vector3();
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpAnchor = new THREE.Vector3();
  private readonly tmpShoulderDir = new THREE.Vector3();
  private readonly tmpArmDir = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();

  public reset(): void {
    this.yaw = 0;
    this.pitch = 0;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.camRecoilPitch = 0;
    this.camRecoilYaw = 0;
    this.isFreeLook = false;
    this.freeLookRadius = 2.15;
    this.currentCameraDist = 2.8;
    this.currentCameraSide = this.shoulderSide * 0.85;
    this.currentArmRatio = 1.0;
    this.currentEyeHeight = 1.48;
    if (this.lockedViewMode) {
      this.viewMode = this.lockedViewMode;
    }
  }

  public setLockedViewMode(mode: ViewMode | null): void {
    this.lockedViewMode = mode;
    if (mode) {
      this.viewMode = mode;
      if (mode === 'fps') this.isFreeLook = false;
    }
  }

  public toggleViewMode(force?: ViewMode): ViewMode {
    if (this.lockedViewMode) {
      this.viewMode = this.lockedViewMode;
      return this.viewMode;
    }
    this.viewMode = force ?? (this.viewMode === 'tps' ? 'fps' : 'tps');
    if (this.viewMode === 'fps') {
      this.isFreeLook = false;
    }
    return this.viewMode;
  }

  public applyMouseDelta(dx: number, dy: number, isAiming: boolean, adsZoom: number): void {
    if (dx === 0 && dy === 0) return;

    if (this.isFreeLook) {
      this.freeLookYaw -= dx * 0.0022 * this.mouseSensitivity;
      this.freeLookPitch -= dy * 0.0014 * this.mouseSensitivity;
      this.freeLookPitch = THREE.MathUtils.clamp(this.freeLookPitch, -0.65, 0.75);
      return;
    }

    const zoomDiv = isAiming ? Math.max(1.0, adsZoom * 0.85) : 1.0;
    const sensX = (0.0018 / zoomDiv) * this.mouseSensitivity;
    const sensY = (0.00115 / zoomDiv) * this.mouseSensitivity;

    this.targetYaw -= dx * sensX;
    this.targetPitch -= dy * sensY;
    const maxPitch = this.viewMode === 'fps' ? 1.32 : 0.72;
    const minPitch = this.viewMode === 'fps' ? -1.25 : -0.58;
    this.targetPitch = THREE.MathUtils.clamp(this.targetPitch, minPitch, maxPitch);
  }

  public toggleFreeLook(force?: boolean): void {
    if (this.viewMode === 'fps' && force !== false) return;
    this.isFreeLook = force !== undefined ? force : !this.isFreeLook;
    if (this.isFreeLook) {
      this.freeLookYaw = this.yaw;
      this.freeLookPitch = this.pitch;
      this.freeLookRadius = 2.15;
    } else {
      this.targetYaw = this.yaw;
      this.targetPitch = this.pitch;
    }
  }

  public zoomFreeLook(deltaY: number): void {
    this.freeLookRadius = THREE.MathUtils.clamp(this.freeLookRadius + deltaY * 0.0014, 1.15, 2.95);
  }

  public addRecoil(pitchKick: number, yawKick: number): void {
    this.camRecoilPitch += pitchKick;
    this.camRecoilYaw += yawKick;
  }

  public updateAngles(delta: number): void {
    const smoothFactor = Math.min(1.0, delta * 34.0);
    this.pitch = THREE.MathUtils.lerp(this.pitch, this.targetPitch, smoothFactor);
    this.yaw = THREE.MathUtils.lerp(this.yaw, this.targetYaw, smoothFactor);
  }

  public update(
    delta: number,
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    heroineRoot: THREE.Group,
    arena: TacticalArenaLike,
    gameFeel: GameFeel,
    wepCfg: WeaponConfig,
    opts: {
      isGameStarted: boolean;
      isAiming: boolean;
      isSprinting: boolean;
      isSliding: boolean;
      isCrouching: boolean;
      stance?: Stance;
      eyeHeight?: number;
      isMoving?: boolean;
      isReloading?: boolean;
      wasGrounded: boolean;
      strafeLeft: boolean;
      strafeRight: boolean;
    }
  ): void {
    const activeView = this.lockedViewMode ?? this.viewMode;
    this.viewMode = activeView;

    if (!opts.isGameStarted) {
      heroineRoot.visible = true;
      const t = Date.now() * 0.00055;
      const ry = heroineRoot.rotation.y;
      const fwdX = Math.sin(ry);
      const fwdZ = Math.cos(ry);
      // 正前偏 3/4 优雅机位，同时向镜头左侧偏移视点使美少女稳居画面右侧黄金赏鉴区
      const angleOffset = 0.24 + Math.sin(t) * 0.14;
      const cA = Math.cos(angleOffset);
      const sA = Math.sin(angleOffset);
      const toCamX = fwdX * cA + fwdZ * sA;
      const toCamZ = -fwdX * sA + fwdZ * cA;
      // screenRight = camFwd(-toCam) × worldUp(0,1,0) = (toCamZ, 0, -toCamX)
      const camRightX = toCamZ;
      const camRightZ = -toCamX;
      const radius = 2.15;

      camera.position.set(
        playerPos.x + toCamX * radius - camRightX * 0.52,
        playerPos.y + 1.15 + Math.sin(t * 0.8) * 0.03,
        playerPos.z + toCamZ * radius - camRightZ * 0.52
      );
      camera.lookAt(
        playerPos.x - camRightX * 0.58,
        playerPos.y + 0.96,
        playerPos.z - camRightZ * 0.58
      );
      return;
    }

    if (this.isFreeLook && activeView === 'tps') {
      heroineRoot.visible = true;
      const radius = this.freeLookRadius;
      const closeT = THREE.MathUtils.clamp((2.2 - radius) / 1.05, 0, 1);
      const focusY = THREE.MathUtils.lerp(0.98, 1.38, closeT);
      const baseHeight = THREE.MathUtils.lerp(1.22, 1.44, closeT);
      const cy = Math.cos(this.freeLookPitch);
      camera.position.set(
        playerPos.x + Math.sin(this.freeLookYaw) * cy * radius,
        playerPos.y + baseHeight + Math.sin(this.freeLookPitch) * radius,
        playerPos.z + Math.cos(this.freeLookYaw) * cy * radius
      );
      camera.lookAt(playerPos.x, playerPos.y + focusY, playerPos.z);
      return;
    }

    const stance: Stance = opts.stance ?? (opts.isCrouching ? 'crouch' : 'stand');
    const eyeHeightTarget =
      opts.eyeHeight ?? (stance === 'prone' ? 0.38 : stance === 'crouch' || opts.isSliding ? 0.98 : 1.48);

    const baseHipFov = activeView === 'fps' ? 76 : 68;
    const adsFov = Math.max(24, baseHipFov / wepCfg.adsZoom);
    const targetFov =
      (opts.isAiming ? adsFov : opts.isSprinting ? baseHipFov + 8 : opts.isSliding ? baseHipFov + 10 : baseHipFov) +
      gameFeel.fovKick;

    const recDecay = 1 - Math.exp(-15.0 * delta);
    this.camRecoilPitch = THREE.MathUtils.lerp(this.camRecoilPitch, 0, recDecay);
    this.camRecoilYaw = THREE.MathUtils.lerp(this.camRecoilYaw, 0, recDecay);

    const breatheSway =
      opts.isAiming && wepCfg.id === 'railgun' ? Math.sin(performance.now() * 0.0022) * 0.0025 : 0;
    const camLerp = 1 - Math.exp(-14.0 * delta);

    const nextFov = THREE.MathUtils.lerp(camera.fov, targetFov, camLerp);
    if (Math.abs(nextFov - this.lastCamFov) > 0.015) {
      camera.fov = nextFov;
      this.lastCamFov = nextFov;
      camera.updateProjectionMatrix();
    }

    const sideVec = this.tmpSideVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const backVec = this.tmpBackVec.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));

    const effectivePitch = THREE.MathUtils.clamp(
      this.pitch + this.camRecoilPitch - gameFeel.landPitchKick + breatheSway,
      activeView === 'fps' ? -1.25 : -0.6,
      activeView === 'fps' ? 1.32 : 0.75
    );
    const effectiveYaw = this.yaw + this.camRecoilYaw;
    const cosPitch = Math.cos(effectivePitch);

    if (activeView === 'fps') {
      // 第一人称：隐藏玩家本体防穿帮，相机置于眼高并跟随三态高度平滑切换
      heroineRoot.visible = false;
      this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, eyeHeightTarget, camLerp);
      const bobY =
        opts.isMoving && opts.wasGrounded && !opts.isSliding
          ? Math.sin(performance.now() * (opts.isSprinting ? 0.016 : 0.011)) * (opts.isSprinting ? 0.032 : 0.014)
          : 0;

      const camPos = this.tmpCamPos.copy(playerPos);
      camPos.y += this.currentEyeHeight + bobY;
      camPos.add(gameFeel.getTraumaShake());
      camera.position.copy(camPos);

      const lookTarget = this.tmpLookTarget.copy(camPos);
      lookTarget.x += -Math.sin(effectiveYaw) * cosPitch * 40;
      lookTarget.y += Math.sin(effectivePitch) * 40;
      lookTarget.z += -Math.cos(effectiveYaw) * cosPitch * 40;
      camera.lookAt(lookTarget);
    } else {
      heroineRoot.visible = !(opts.isAiming && wepCfg.id === 'railgun' && camera.fov < 44);

      const targetDist = opts.isAiming
        ? 2.05
        : opts.isSprinting
          ? 3.05
          : opts.isSliding
            ? 2.55
            : stance === 'prone'
              ? 2.45
              : 2.8;
      const stanceHeightOffset = opts.isSliding
        ? -0.48
        : stance === 'prone'
          ? -0.82
          : stance === 'crouch'
            ? -0.34
            : 0;
      const targetHeight = (opts.isAiming ? 1.24 : 1.26) + stanceHeightOffset;
      const targetSide = this.shoulderSide * (opts.isAiming ? 0.92 : 0.86);

      const dynamicHeight = Math.max(0.32, targetHeight - this.pitch * 0.18 - gameFeel.landPitchKick * 0.9);
      this.currentCameraHeight = THREE.MathUtils.lerp(this.currentCameraHeight, dynamicHeight, camLerp);
      this.currentCameraSide = THREE.MathUtils.lerp(this.currentCameraSide, targetSide, camLerp);

      const runBobY =
        opts.isSprinting && opts.wasGrounded && !opts.isSliding
          ? Math.sin(performance.now() * 0.015) * 0.032
          : 0;

      // 弹簧臂锚点：从躯干中心向肩部偏移（支持左右肩正负号），防止肩部锚点先穿墙；再向理想机位发射射线防穿模
      const shoulderSign = this.currentCameraSide >= 0 ? 1 : -1;
      const shoulderMag = Math.abs(this.currentCameraSide) * 0.35;
      this.tmpAnchor.copy(playerPos);
      this.tmpAnchor.y += Math.max(0.36, eyeHeightTarget * 0.9);
      const shoulderDir = this.tmpShoulderDir.copy(sideVec).multiplyScalar(shoulderSign);
      const shoulderHit = arena.raycastWorld(this.tmpAnchor, shoulderDir, shoulderMag + 0.18, 'camera');
      const safeShoulder = (shoulderHit ? Math.max(0.0, shoulderHit.distance - 0.18) : shoulderMag) * shoulderSign;
      const anchor = this.tmpAnchor.addScaledVector(sideVec, safeShoulder);

      const idealPos = this.tmpCamPos
        .copy(playerPos)
        .addScaledVector(sideVec, this.currentCameraSide)
        .addScaledVector(backVec, targetDist);
      idealPos.y += this.currentCameraHeight + runBobY;

      const armVec = this.tmpArmDir.subVectors(idealPos, anchor);
      const fullDist = armVec.length();
      let targetArmRatio = 1.0;
      if (fullDist > 0.1) {
        armVec.divideScalar(fullDist);
        const hit = arena.raycastWorld(anchor, armVec, fullDist + 0.18, 'camera');
        if (hit && hit.distance < fullDist + 0.18) {
          targetArmRatio = THREE.MathUtils.clamp((hit.distance - 0.26) / fullDist, 0.04, 1.0);
        }
      }

      // 碰到墙立刻前拉，离开墙则平滑回退；最终机位严格落在 [anchor, hit.point - 0.26] 线段内
      const ratioLerp = targetArmRatio < this.currentArmRatio ? 1 - Math.exp(-32.0 * delta) : camLerp;
      this.currentArmRatio = THREE.MathUtils.lerp(this.currentArmRatio, targetArmRatio, ratioLerp);

      const camPos = this.tmpCamPos.copy(anchor).addScaledVector(armVec, fullDist * this.currentArmRatio);

      const camTerrainY = arena.getTerrainHeight(camPos.x, camPos.z) + 0.32;
      if (camPos.y < camTerrainY) camPos.y = camTerrainY;

      camPos.add(gameFeel.getTraumaShake());
      camera.position.copy(camPos);

      const lookTarget = this.tmpLookTarget
        .copy(playerPos)
        .addScaledVector(sideVec, safeShoulder * 0.65);
      lookTarget.y += Math.max(0.32, this.currentCameraHeight * 0.95);
      lookTarget.x += -Math.sin(effectiveYaw) * cosPitch * 40;
      lookTarget.y += Math.sin(effectivePitch) * 40;
      lookTarget.z += -Math.cos(effectiveYaw) * cosPitch * 40;

      camera.lookAt(lookTarget);
    }

    let targetRoll = 0;
    if (opts.isSliding) targetRoll = -0.065;
    else if (opts.strafeLeft) targetRoll = 0.022;
    else if (opts.strafeRight) targetRoll = -0.022;
    this.currentCamRoll = THREE.MathUtils.lerp(this.currentCamRoll, targetRoll, 1 - Math.exp(-10 * delta));
    camera.rotation.z += this.currentCamRoll + gameFeel.shakeRotation.z;
  }
}
