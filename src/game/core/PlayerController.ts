import * as THREE from 'three';
import { Stance, TacticalArenaLike, TraversalCandidate } from '../world/TacticalWorld';
import { GameFeel } from '../feedback/GameFeel';
import { DropSystem } from '../combat/DropSystem';
import { sound } from '../audio/SoundEngine';

/**
 * 玩家写实战术运动学控制器：三态身位 (站/蹲/卧)、单段跳、矮障翻越 (Vault)、高台攀爬 (Mantle)、短距滑铲
 */
export class PlayerController {
  public pos = new THREE.Vector3(0, 0, 8);
  public vel = new THREE.Vector3();

  public hp = 100;
  public maxHp = 100;
  public shield = 60;
  public maxShield = 60;
  public shieldRegenTimer = 0;
  public invulnerableTimer = 0;

  public stance: Stance = 'stand';
  public isSprinting = false;
  public isRolling = false;
  public rollTimer = 0;
  public readonly rollDuration = 0.45;

  public isSliding = false;
  public slideTimer = 0;
  public readonly slideDuration = 0.55;
  public slideDir = new THREE.Vector3(0, 0, -1);

  public traversalType: 'none' | 'vault' | 'mantle' = 'none';
  public traversalProgress = 0;
  public traversalHint: 'none' | 'vault' | 'mantle' = 'none';
  private activeTraversal: TraversalCandidate | null = null;
  private traversalTimer = 0;

  public concealment = 0;
  public wasGrounded = true;
  public canDoubleJump = false;
  public movementLocked = false;

  private footstepTimer = 0;
  private sprintSoundTimer = 0;

  private readonly tmpMoveInput = new THREE.Vector3();
  private readonly tmpWorldDir = new THREE.Vector3();
  private readonly tmpForwardDir = new THREE.Vector3();

  public get isCrouching(): boolean {
    return this.stance === 'crouch';
  }
  public set isCrouching(v: boolean) {
    this.stance = v ? 'crouch' : 'stand';
  }

  public get isProne(): boolean {
    return this.stance === 'prone';
  }

  public get colliderHeight(): number {
    if (this.stance === 'prone') return 0.48;
    if (this.stance === 'crouch' || this.isSliding) return 1.12;
    return 1.65;
  }

  public get eyeHeight(): number {
    if (this.stance === 'prone') return 0.38;
    if (this.stance === 'crouch' || this.isSliding) return 0.98;
    return 1.48;
  }

  public reset(arena: TacticalArenaLike): void {
    this.hp = this.maxHp;
    this.shield = this.maxShield;
    this.shieldRegenTimer = 0;
    this.invulnerableTimer = 0;
    this.pos.set(0, arena.getFloorHeightAt(0, 8, 0), 8);
    this.vel.set(0, 0, 0);
    this.stance = 'stand';
    this.isSliding = false;
    this.isRolling = false;
    this.isSprinting = false;
    this.traversalType = 'none';
    this.traversalProgress = 0;
    this.traversalHint = 'none';
    this.activeTraversal = null;
    this.concealment = 0;
  }

  public toggleCrouch(arena: TacticalArenaLike): boolean {
    if (this.traversalType !== 'none' || this.isSliding) return false;
    if (this.stance === 'crouch') {
      if (!arena.hasHeadroomAt(this.pos, 1.65)) return false;
      this.stance = 'stand';
    } else if (this.stance === 'prone') {
      if (!arena.hasHeadroomAt(this.pos, 1.12)) return false;
      this.stance = 'crouch';
    } else {
      this.stance = 'crouch';
    }
    sound.playAdsCloth();
    return true;
  }

  public toggleProne(arena: TacticalArenaLike): boolean {
    if (this.traversalType !== 'none' || this.isSliding) return false;
    if (this.stance === 'prone') {
      if (arena.hasHeadroomAt(this.pos, 1.65)) {
        this.stance = 'stand';
      } else if (arena.hasHeadroomAt(this.pos, 1.12)) {
        this.stance = 'crouch';
      } else {
        return false;
      }
    } else {
      this.stance = 'prone';
      this.isSprinting = false;
      arena.resolveHorizontalCollision(this.pos, 0.62, 0.48);
    }
    sound.playAdsCloth();
    return true;
  }

  public triggerSlide(
    playerYaw: number,
    gameFeel: GameFeel,
    dropSys: DropSystem,
    onSpark: (pos: THREE.Vector3) => void
  ): void {
    if (this.traversalType !== 'none') return;
    this.stance = 'crouch';
    this.isSliding = true;
    this.slideTimer = 0;

    const sin = Math.sin(playerYaw);
    const cos = Math.cos(playerYaw);
    this.slideDir.set(sin, 0, cos).negate().normalize();

    sound.playSlide();
    gameFeel.addFovKick(2.2);
    onSpark(this.pos);

    if (dropSys.activeUpgrades.has('HOLOGRAM_DECOY')) {
      gameFeel.spawnHologramDecoy(this.pos.clone());
    }
  }

  public triggerSlideJump(gameFeel: GameFeel, dropSys: DropSystem, onBanner: () => void): void {
    this.isSliding = false;
    this.slideTimer = 0;
    this.stance = 'stand';
    const boost = dropSys.activeUpgrades.has('SLIDE_JUMP_JET') ? 1.15 : 1.0;
    this.vel.y = 8.8 * boost;
    this.vel.x += this.slideDir.x * 6.5 * boost;
    this.vel.z += this.slideDir.z * 6.5 * boost;
    sound.playDash();
    gameFeel.addFovKick(2.0);
    onBanner();
  }

  public tryStartTraversal(
    playerYaw: number,
    arena: TacticalArenaLike,
    gameFeel: GameFeel
  ): boolean {
    if (this.movementLocked || this.traversalType !== 'none' || this.isSliding) return false;
    const forward = this.tmpForwardDir.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw)).normalize();
    const floorY = arena.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
    const isGrounded = this.pos.y <= floorY + 0.14;
    const cand = arena.probeTraversal(this.pos, forward, isGrounded);
    if (!cand) return false;

    this.activeTraversal = cand;
    this.traversalType = cand.type;
    this.traversalProgress = 0;
    this.traversalTimer = 0;
    this.stance = 'stand';
    this.isSprinting = false;
    this.vel.set(0, 0, 0);
    sound.playAdsCloth();
    gameFeel.addTrauma(0.06);
    return true;
  }

  public triggerJump(
    _keys: Record<string, boolean>,
    _playerYaw: number,
    arena: TacticalArenaLike,
    _heroineRoot: THREE.Group,
    gameFeel: GameFeel
  ): void {
    if (this.movementLocked || this.traversalType !== 'none') return;

    // 卧倒按空格优先起身为蹲伏，避免原地起跳
    if (this.stance === 'prone') {
      this.toggleCrouch(arena);
      return;
    }

    const floorY = arena.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
    const isGrounded = this.pos.y <= floorY + 0.08;
    if (isGrounded) {
      this.stance = 'stand';
      this.vel.y = 8.4; // 单段写实跳 (~1.10m 高度)
      sound.playSlide();
      gameFeel.addTrauma(0.04);
    }
  }

  public update(
    delta: number,
    keys: Record<string, boolean>,
    playerYaw: number,
    isAiming: boolean,
    isFiring: boolean,
    arena: TacticalArenaLike,
    heroineRoot: THREE.Group,
    gameFeel: GameFeel,
    onSprintNoise?: (pos: THREE.Vector3) => void
  ): void {
    if (this.invulnerableTimer > 0) this.invulnerableTimer -= delta;
    if (this.movementLocked) {
      this.vel.set(0, 0, 0);
      this.isSprinting = false;
      this.traversalHint = 'none';
      this.pos.y = arena.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
      heroineRoot.position.copy(this.pos);
      heroineRoot.rotation.y = playerYaw + Math.PI;
      return;
    }

    if (this.shieldRegenTimer > 0) {
      this.shieldRegenTimer -= delta;
    } else if (this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + delta * 18);
    }

    // 翻越 / 攀爬曲线插值
    if (this.activeTraversal && this.traversalType !== 'none') {
      this.traversalTimer += delta;
      const t = Math.min(1.0, this.traversalTimer / Math.max(0.05, this.activeTraversal.duration));
      this.traversalProgress = t;
      const omt = 1 - t;
      const { startPos, apexPos, endPos } = this.activeTraversal;

      this.pos.set(
        omt * omt * startPos.x + 2 * omt * t * apexPos.x + t * t * endPos.x,
        omt * omt * startPos.y + 2 * omt * t * apexPos.y + t * t * endPos.y,
        omt * omt * startPos.z + 2 * omt * t * apexPos.z + t * t * endPos.z
      );

      const moveDx = endPos.x - startPos.x;
      const moveDz = endPos.z - startPos.z;
      if (moveDx * moveDx + moveDz * moveDz > 1e-4) {
        heroineRoot.rotation.y = Math.atan2(moveDx, moveDz);
      }
      heroineRoot.position.copy(this.pos);
      this.traversalHint = 'none';
      this.concealment = arena.getConcealmentAt(this.pos, this.stance);

      if (t >= 1.0) {
        this.pos.copy(endPos);
        this.vel.set(0, 0, 0);
        this.traversalType = 'none';
        this.traversalProgress = 0;
        this.activeTraversal = null;
        this.wasGrounded = true;
      }
      return;
    }

    // 战术短距滑铲
    if (this.isSliding) {
      this.slideTimer += delta;
      const ratio = Math.min(1, this.slideTimer / this.slideDuration);
      const slideSpeed = 13.5 * (1.0 - ratio * 0.85);
      this.pos.addScaledVector(this.slideDir, slideSpeed * delta);
      arena.resolveHorizontalCollision(this.pos, 0.42, 0.9);
      this.keepInBounds();
      this.pos.y = arena.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
      if (this.slideTimer >= this.slideDuration) {
        this.isSliding = false;
        this.slideTimer = 0;
        this.stance = 'crouch';
      }
      heroineRoot.position.copy(this.pos);
      this.concealment = arena.getConcealmentAt(this.pos, this.stance);
      return;
    }

    arena.jumpPads.forEach((padPos) => {
      const d = Math.hypot(this.pos.x - padPos.x, this.pos.z - padPos.z);
      if (d < 2.4 && Math.abs(this.pos.y - padPos.y) < 1.0) {
        this.vel.y = 14.5;
        this.stance = 'stand';
        sound.playDash();
        gameFeel.spawnEmpShockwave(padPos);
      }
    });

    const prevVelY = this.vel.y;
    this.vel.y += -32.0 * delta;
    this.pos.y += this.vel.y * delta;

    const floorY = arena.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
    const isGrounded = this.pos.y <= floorY + 0.06;
    if (this.pos.y <= floorY) {
      if (!this.wasGrounded && prevVelY < -6.0) {
        gameFeel.triggerLandingImpact(Math.abs(prevVelY));
      }
      this.pos.y = floorY;
      this.vel.y = 0;
    }
    this.wasGrounded = isGrounded;

    const wantsSprint =
      !!(keys['ShiftLeft'] || keys['ShiftRight']) &&
      !isAiming &&
      this.stance !== 'prone' &&
      !!keys['KeyW'];
    if (wantsSprint && this.stance === 'crouch' && arena.hasHeadroomAt(this.pos, 1.65)) {
      this.stance = 'stand';
    }
    this.isSprinting = wantsSprint && this.stance === 'stand';

    const baseSpeed =
      this.stance === 'prone'
        ? 1.85
        : this.stance === 'crouch'
          ? 4.0
          : isAiming
            ? 4.2
            : this.isSprinting
              ? 10.5
              : 6.8;

    const moveInput = this.tmpMoveInput.set(0, 0, 0);
    if (keys['KeyW']) moveInput.z -= 1;
    if (keys['KeyS']) moveInput.z += 1;
    if (keys['KeyA']) moveInput.x -= 1;
    if (keys['KeyD']) moveInput.x += 1;

    if (moveInput.lengthSq() > 0) {
      moveInput.normalize();
      const sin = Math.sin(playerYaw);
      const cos = Math.cos(playerYaw);
      const worldDir = this.tmpWorldDir
        .set(moveInput.x * cos + moveInput.z * sin, 0, -moveInput.x * sin + moveInput.z * cos)
        .normalize();

      if (isGrounded) {
        const accelRate = Math.min(1.0, delta * 16.0);
        this.vel.x = THREE.MathUtils.lerp(this.vel.x, worldDir.x * baseSpeed, accelRate);
        this.vel.z = THREE.MathUtils.lerp(this.vel.z, worldDir.z * baseSpeed, accelRate);

        const stepInterval = this.isSprinting ? 0.32 : this.stance === 'prone' ? 0.72 : this.stance === 'crouch' ? 0.56 : 0.44;
        this.footstepTimer += delta;
        if (this.footstepTimer >= stepInterval) {
          this.footstepTimer = 0;
          if (this.stance !== 'prone') sound.playFootstep(this.isSprinting);
        }

        if (this.isSprinting && onSprintNoise) {
          this.sprintSoundTimer += delta;
          if (this.sprintSoundTimer >= 0.45) {
            this.sprintSoundTimer = 0;
            onSprintNoise(this.pos);
          }
        }
      } else {
        const airAccel = 18.0 * delta;
        this.vel.x += worldDir.x * airAccel;
        this.vel.z += worldDir.z * airAccel;
        const horizSpeed = Math.hypot(this.vel.x, this.vel.z);
        const maxAirSpeed = Math.max(baseSpeed, 14.0);
        if (horizSpeed > maxAirSpeed) {
          const ratio = maxAirSpeed / horizSpeed;
          this.vel.x *= ratio;
          this.vel.z *= ratio;
        }
      }
    } else {
      this.footstepTimer = 0.2;
      if (isGrounded) {
        const brakeRate = Math.min(1.0, delta * 19.0);
        this.vel.x = THREE.MathUtils.lerp(this.vel.x, 0, brakeRate);
        this.vel.z = THREE.MathUtils.lerp(this.vel.z, 0, brakeRate);
      } else {
        this.vel.x = THREE.MathUtils.lerp(this.vel.x, 0, delta * 1.5);
        this.vel.z = THREE.MathUtils.lerp(this.vel.z, 0, delta * 1.5);
      }
    }

    this.pos.x += this.vel.x * delta;
    this.pos.z += this.vel.z * delta;

    const colRadius = this.stance === 'prone' ? 0.62 : 0.42;
    arena.resolveHorizontalCollision(this.pos, colRadius, this.colliderHeight);
    this.keepInBounds();
    heroineRoot.position.copy(this.pos);

    const isMoving = this.vel.lengthSq() > 0.2;
    const isCombatMode = isAiming || isFiring;

    if (isCombatMode) {
      heroineRoot.rotation.y = playerYaw + Math.PI;
    } else if (isMoving) {
      const moveYaw = Math.atan2(this.vel.x, this.vel.z);
      let diff = moveYaw - heroineRoot.rotation.y;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      heroineRoot.rotation.y += diff * Math.min(1, delta * 12);
    } else {
      let diff = playerYaw + Math.PI - heroineRoot.rotation.y;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      heroineRoot.rotation.y += diff * Math.min(1, delta * 7);
    }

    // 卧倒状态按空格优先起身为蹲，不弹出翻越/攀爬提示
    if (this.stance === 'prone') {
      this.traversalHint = 'none';
    } else {
      const fwd = this.tmpForwardDir.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw)).normalize();
      const probe = arena.probeTraversal(this.pos, fwd, isGrounded);
      this.traversalHint = probe ? probe.type : 'none';
    }
    this.concealment = arena.getConcealmentAt(this.pos, this.stance);
  }

  private keepInBounds(): void {
    const limit = 52;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -limit, limit);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -limit, limit);
  }
}
