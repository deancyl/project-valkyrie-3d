import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { AllurePoseId, AnimeGirlModel } from './character/AnimeGirlModel';
import { CyberArena, TacticalArenaLike } from './world/CyberArena';
import { ProjectileSystem } from './combat/Projectiles';
import { WeaponManager, WeaponType } from './combat/Weapons';
import { SkillSystem } from './combat/SkillSystem';
import { EnemyManager, Enemy } from './entities/Enemies';
import type { HitZone } from './entities/TacticalHumanoidRig';
import { WaveManager } from './combat/WaveManager';
import { GameFeel } from './feedback/GameFeel';
import { CyberHud } from './ui/CyberHud';
import { DropSystem, OverclockCard } from './combat/DropSystem';
import { PlayerController } from './core/PlayerController';
import { CameraController } from './core/CameraController';
import { sound } from './audio/SoundEngine';
import { BombDefusalMap } from './pvp/BombDefusalMap';
import { GrenadeSystem } from './pvp/GrenadeSystem';
import { PvpMatchManager } from './pvp/PvpMatchManager';
import { PvpHud } from './ui/PvpHud';
import type { GameModeType, GrenadeType, TeamSide } from './pvp/PvpTypes';

export class ValkyrieGame {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  private readonly shootCameraPos = new THREE.Vector3();
  private readonly shootForward = new THREE.Vector3();
  private readonly tmpUpAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpShootFar = new THREE.Vector3();

  private fpsFrameCount = 0;
  private fpsAccumTime = 0;
  private fpsEl: HTMLElement | null = document.getElementById('fps-monitor');

  private arena: CyberArena;
  private activeMap: TacticalArenaLike;
  private pvpMap: BombDefusalMap | null = null;
  private pvpGrenades: GrenadeSystem | null = null;
  private pvpMgr: PvpMatchManager | null = null;
  private pvpHud = new PvpHud();
  private pvpHudBound = false;
  private gameMode: GameModeType = 'wave';
  private selectedPvpTeam: TeamSide = 'ct';
  private pvpLockFps = true;

  private heroine: AnimeGirlModel;
  private projectileSys: ProjectileSystem;
  private weaponMgr: WeaponManager;
  private skillSys: SkillSystem;
  private enemyMgr: EnemyManager;
  private waveMgr: WaveManager;
  private gameFeel: GameFeel;
  private hud: CyberHud;
  private dropSys: DropSystem;
  private player: PlayerController;
  private camCtrl: CameraController;

  private liveAdsRange = 36.5;
  private killStreak = 0;
  private lastKillTime = 0;

  private isAiming = false;
  private isFiring = false;
  private isInspecting = false;
  private inspectTimer = 0;
  private isGameStarted = false;

  private keys: Record<string, boolean> = {};
  private isPointerLocked = false;
  private isGameOver = false;
  private isShopOpen = false;
  private isPausedForUpgrade = false;

  private shootRaycaster = new THREE.Raycaster();
  private targetMeshesBuffer: THREE.Object3D[] = [];
  private fpsWeaponMount = new THREE.Group();
  private activeWeaponHost: 'tps' | 'fps' = 'tps';
  private rangeTimer = 0;
  private timer = new THREE.Timer();
  private currentCardChoices: OverclockCard[] = [];
  private readonly tmpBlastEye = new THREE.Vector3();
  private readonly tmpBlastTarget = new THREE.Vector3();

  constructor() {
    this.container = document.getElementById('game-container') || document.body;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 450);
    this.scene.add(this.camera);
    this.fpsWeaponMount.position.set(0.21, -0.2, -0.44);
    this.fpsWeaponMount.rotation.set(0, Math.PI, 0);
    this.fpsWeaponMount.visible = false;
    this.camera.add(this.fpsWeaponMount);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.timer.connect(document);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.container.appendChild(this.renderer.domElement);
    this.setupGoldenHourEnvironment();

    const renderScene = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
      0.28,
      0.3,
      0.94
    );
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(renderScene);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.arena = new CyberArena(this.scene);
    this.activeMap = this.arena;
    this.heroine = new AnimeGirlModel();
    this.heroine.setPose('hip_wink');
    this.scene.add(this.heroine.root);

    this.player = new PlayerController();
    this.camCtrl = new CameraController();
    const groundHeightFn = (x: number, z: number) => this.arena.getTerrainHeight(x, z);
    this.player.pos.y = this.arena.getFloorHeightAt(this.player.pos.x, this.player.pos.z, 0);

    this.projectileSys = new ProjectileSystem(this.scene, groundHeightFn);
    this.weaponMgr = new WeaponManager(this.projectileSys);
    this.heroine.rightHandSocket.add(this.weaponMgr.weaponMeshGroup);
    this.heroine.backWeaponSocket.add(this.weaponMgr.backHolsterGroup);

    this.enemyMgr = new EnemyManager(this.scene);
    this.enemyMgr.setGroundHeightFn(groundHeightFn);
    this.enemyMgr.setResolveCollisionFn((pos, r, h) => this.arena.resolveHorizontalCollision(pos, r, h));
    this.enemyMgr.setBlockedCheckFn((pos, r, h) => this.arena.isBlockedHorizontal(pos, r, h));
    this.enemyMgr.setLineOfSightFn((from, to) => this.arena.hasLineOfSight(from, to));
    this.enemyMgr.setOnEnemyFireFn((from, to) => this.projectileSys.spawnTracer(from, to, 0xf87171));

    this.waveMgr = new WaveManager(this.scene, this.enemyMgr);
    this.waveMgr.setGroundHeightFn(groundHeightFn);
    this.waveMgr.setResolveCollisionFn((pos, r, h) => this.arena.resolveHorizontalCollision(pos, r, h));
    this.waveMgr.setBlockedCheckFn((pos, r, h) => this.arena.isBlockedHorizontal(pos, r, h));
    this.waveMgr.setLineOfSightFn((from, to) => this.arena.hasLineOfSight(from, to));
    this.waveMgr.setOnBossFireFn((from, to) => this.projectileSys.spawnTracer(from, to, 0xf87171));

    this.gameFeel = new GameFeel(this.scene);
    this.gameFeel.setScene(this.scene);
    this.hud = new CyberHud();
    this.dropSys = new DropSystem(this.scene);
    this.dropSys.setGroundHeightFn(groundHeightFn);

    this.skillSys = new SkillSystem(
      this.enemyMgr,
      this.waveMgr,
      this.projectileSys,
      this.gameFeel,
      this.weaponMgr,
      this.hud
    );

    (window as any).game = this;

    this.bindInputs();
    this.bindWindowResize();
    this.bindShopEvents();

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  private bindInputs(): void {
    const overlay = document.getElementById('overlay');
    const startBtn = document.getElementById('start-btn');
    const restartBtn = document.getElementById('restart-btn');
    const modeWaveBtn = document.getElementById('mode-btn-wave');
    const modePvpBtn = document.getElementById('mode-btn-pvp');
    const pvpOpts = document.getElementById('pvp-start-opts');
    const teamCtBtn = document.getElementById('pvp-team-ct');
    const teamTBtn = document.getElementById('pvp-team-t');
    const lockFpsChk = document.getElementById('pvp-lock-fps') as HTMLInputElement | null;

    modeWaveBtn?.addEventListener('click', () => {
      this.gameMode = 'wave';
      modeWaveBtn.classList.add('active');
      modePvpBtn?.classList.remove('active');
      if (pvpOpts) pvpOpts.style.display = 'none';
    });
    modePvpBtn?.addEventListener('click', () => {
      this.gameMode = 'pvp';
      modePvpBtn.classList.add('active');
      modeWaveBtn?.classList.remove('active');
      if (pvpOpts) pvpOpts.style.display = 'flex';
    });
    teamCtBtn?.addEventListener('click', () => {
      this.selectedPvpTeam = 'ct';
      teamCtBtn.classList.add('active');
      teamTBtn?.classList.remove('active');
    });
    teamTBtn?.addEventListener('click', () => {
      this.selectedPvpTeam = 't';
      teamTBtn.classList.add('active');
      teamCtBtn?.classList.remove('active');
    });
    lockFpsChk?.addEventListener('change', () => {
      this.pvpLockFps = lockFpsChk.checked;
    });

    let isMouseDown = false;
    let lastMouseX = 0;
    let lastMouseY = 0;

    const requestLock = (startNewMatch = false) => {
      sound.resume();
      sound.startBgm();
      if (overlay) overlay.style.display = 'none';
      if (startNewMatch) {
        this.heroine.setPose('auto');
        this.syncShowcaseDockState();
        this.activateSelectedMode();
      }
      this.isPointerLocked = true;
      this.isGameStarted = true;
      this.safeRequestPointerLock();
    };

    const poseLabels: Record<AllurePoseId, string> = {
      auto: '自动魅惑 S 曲待机',
      hip_wink: '叉腰回眸 Wink',
      hair_flip: '慵懒撩发伸展',
      glamour_crouch: '优雅展腿半蹲',
      blow_kiss: '俏皮飞吻翘脚',
    };

    document.querySelectorAll('#showcase-dock .sd-btn[data-pose]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pose = (e.currentTarget as HTMLElement).dataset.pose as AllurePoseId | undefined;
        if (!pose) return;
        this.heroine.setPose(pose);
        this.syncShowcaseDockState();
        sound.playSlide();
        if (this.isGameStarted) {
          this.hud.showKillBanner('VALKYRIE POSE', `摆拍姿态: ${poseLabels[pose]}`, false);
        }
      });
    });

    document.getElementById('sd-btn-avatar')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerAvatarSwitch();
    });
    document.getElementById('sd-btn-stocking')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerStockingToggle();
    });
    document.getElementById('sd-btn-denier')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerDenierCycle();
    });
    document.getElementById('sd-btn-wings')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerWingsToggle();
    });
    this.syncShowcaseDockState();

    if (startBtn) startBtn.addEventListener('click', () => requestLock(true));
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        this.restartGame();
        requestLock(false);
      });
    }

    this.renderer.domElement.addEventListener('click', () => {
      const pvpMatchEnded = this.gameMode === 'pvp' && this.pvpMgr?.phase === 'match_end';
      if (
        !this.isPointerLocked &&
        this.isGameStarted &&
        !this.isShopOpen &&
        !this.pvpHud.isBuyMenuOpen &&
        !this.isPausedForUpgrade &&
        !pvpMatchEnded
      ) {
        requestLock(false);
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === document.body;
    });

    document.addEventListener('mousemove', (e) => {
      if (this.isGameOver || this.isShopOpen || this.pvpHud.isBuyMenuOpen || this.isPausedForUpgrade) return;
      if (overlay && overlay.style.display !== 'none') return;

      let dx = 0;
      let dy = 0;
      if (this.isPointerLocked) {
        dx = THREE.MathUtils.clamp(e.movementX, -70, 70);
        dy = THREE.MathUtils.clamp(e.movementY, -50, 50);
      } else if (isMouseDown) {
        dx = THREE.MathUtils.clamp(e.clientX - lastMouseX, -70, 70);
        dy = THREE.MathUtils.clamp(e.clientY - lastMouseY, -50, 50);
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
      }

      this.camCtrl.applyMouseDelta(dx, dy, this.isAiming, this.weaponMgr.getConfig().adsZoom);
    });

    document.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement | null)?.closest('#showcase-dock')) return;
      if (this.isGameOver || this.isShopOpen || this.pvpHud.isBuyMenuOpen || this.isPausedForUpgrade) return;
      if (this.gameMode === 'pvp' && this.pvpMgr?.phase === 'match_end') return;
      if (overlay && overlay.style.display !== 'none') return;

      isMouseDown = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      if (e.button === 0) {
        if (this.gameMode === 'pvp' && this.pvpMgr) {
          const local = this.pvpMgr.getLocalPlayer();
          if (local && !local.alive) {
            this.pvpMgr.cycleSpectateTarget();
            return;
          }
        }
        this.isFiring = true;
        this.performShoot();
      } else if (e.button === 2) {
        if (this.gameMode === 'pvp' && this.pvpMgr && !this.pvpMgr.getLocalPlayer()?.alive) return;
        if (!this.isAiming) sound.playAdsCloth();
        this.isAiming = true;
        this.weaponMgr.setLaserVisible(true);
      }
    });

    document.addEventListener('mouseup', (e) => {
      isMouseDown = false;
      if (e.button === 0) this.isFiring = false;
      else if (e.button === 2) {
        this.isAiming = false;
        this.weaponMgr.setLaserVisible(false);
      }
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.isGameStarted && this.camCtrl.isFreeLook && this.camCtrl.viewMode === 'tps') {
          this.camCtrl.zoomFreeLook(e.deltaY);
          return;
        }
        if (!this.isGameStarted || this.isGameOver || this.isShopOpen || this.isPausedForUpgrade || this.pvpHud.isBuyMenuOpen) return;
        if (this.gameMode === 'pvp' && this.pvpMgr) {
          const local = this.pvpMgr.getLocalPlayer();
          if (!local?.alive || this.pvpMgr.phase === 'match_end') return;
        }
        if (Math.abs(e.deltaY) > 4) {
          this.isAiming = false;
          this.weaponMgr.cycleWeapon(e.deltaY > 0 ? 1 : -1);
        }
      },
      { passive: true }
    );

    document.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;

      if (this.gameMode === 'pvp' && this.pvpMgr) {
        if (e.code === 'Escape' && this.pvpHud.isBuyMenuOpen) {
          this.togglePvpBuyMenu(false);
          return;
        }
        if (e.code === 'Tab') {
          e.preventDefault();
          this.pvpHud.setScoreboardOpen(true);
          return;
        }
        if (e.code === 'KeyB') {
          this.togglePvpBuyMenu();
          return;
        }
        if (this.pvpHud.isBuyMenuOpen) {
          const digitMatch = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
          if (digitMatch) {
            this.pvpHud.tryQuickBuyByIndex(parseInt(digitMatch[1], 10) - 1);
          }
          return;
        }
        if (e.code === 'F4') {
          this.pvpMgr.skipFreeze();
          return;
        }

        const local = this.pvpMgr.getLocalPlayer();
        if (e.code === 'KeyQ') {
          this.isAiming = false;
          this.weaponMgr.quickSwap();
          return;
        }
        if (e.code === 'Digit1') {
          if (local?.primaryWeapon) {
            this.isAiming = false;
            this.weaponMgr.switchWeapon(local.primaryWeapon);
          }
          return;
        }
        if (e.code === 'Digit2') {
          this.isAiming = false;
          this.weaponMgr.switchWeapon('pistol');
          return;
        }
        if (e.code === 'Digit3') {
          return;
        }
        if (e.code === 'Digit4' || e.code === 'Digit5' || e.code === 'Digit6') {
          const gType: GrenadeType = e.code === 'Digit4' ? 'smoke' : e.code === 'Digit5' ? 'flash' : 'he';
          this.throwPvpGrenade(gType);
          return;
        }
        if (e.code === 'KeyE') {
          this.pvpMgr.setLocalDefuseOrPlantHeld(true);
          return;
        }
        if (e.code === 'KeyG' || e.code === 'KeyT') return;
      }

      if (this.isPausedForUpgrade) {
        if (e.code === 'Digit1' || e.code === 'Numpad1') this.selectOverclockByIndex(0);
        else if (e.code === 'Digit2' || e.code === 'Numpad2') this.selectOverclockByIndex(1);
        else if (e.code === 'Digit3' || e.code === 'Numpad3') this.selectOverclockByIndex(2);
        return;
      }

      if (e.code === 'Tab') {
        e.preventDefault();
        this.isAiming = false;
        this.weaponMgr.quickSwap();
        return;
      }

      if (e.code === 'Digit1') { this.isAiming = false; this.weaponMgr.switchWeapon('ar'); }
      else if (e.code === 'Digit2') { this.isAiming = false; this.weaponMgr.switchWeapon('sg'); }
      else if (e.code === 'Digit3') { this.isAiming = false; this.weaponMgr.switchWeapon('railgun'); }
      else if (e.code === 'Digit4') { this.isAiming = false; this.weaponMgr.switchWeapon('plasma'); }

      if (e.code === 'KeyR') {
        if (this.player.traversalType === 'none') this.weaponMgr.startReload();
      }
      if (e.code === 'KeyQ') {
        this.skillSys.triggerEmpBlast(
          this.player.pos,
          (en) => this.handleEnemyDeath(en),
          () => this.handleBossDeath()
        );
      }
      if (e.code === 'KeyG') {
        this.skillSys.triggerCryoOrb(this.player.pos, this.camera);
      }
      if (e.code === 'KeyE') {
        this.skillSys.toggleBulletTime();
      }
      if (e.code === 'KeyT') {
        this.skillSys.triggerBlinkSurge(
          this.player.pos,
          this.camCtrl.yaw,
          this.heroine.root,
          (x, z, y) => this.arena.getFloorHeightAt(x, z, y),
          (p, r, h) => this.arena.resolveHorizontalCollision(p, r, h),
          (amt) => { this.player.shield = Math.min(this.player.maxShield, this.player.shield + amt); },
          (en) => this.handleEnemyDeath(en)
        );
      }

      if (e.code === 'Space') {
        if (this.player.isSliding) {
          this.player.triggerSlideJump(this.gameFeel, this.dropSys, () => {
            this.hud.showKillBanner('SLIDE JUMP!', '战术滑铲跃起 · 保持火力压制!', false);
          });
        } else if (!this.player.tryStartTraversal(this.camCtrl.yaw, this.activeMap, this.gameFeel)) {
          this.player.triggerJump(this.keys, this.camCtrl.yaw, this.activeMap, this.heroine.root, this.gameFeel);
        }
      }

      if (e.code === 'KeyZ' && !this.player.isSliding && this.player.traversalType === 'none') {
        this.player.toggleProne(this.activeMap);
      }

      if (e.code === 'KeyC' && !this.player.isSliding && this.player.traversalType === 'none') {
        const horizSpeed = Math.hypot(this.player.vel.x, this.player.vel.z);
        if (this.player.isSprinting || horizSpeed > 8.2) {
          this.player.triggerSlide(this.camCtrl.yaw, this.gameFeel, this.dropSys, (p) => {
            this.projectileSys.spawnImpactSparks(p, new THREE.Vector3(0, 1, 0), 6, 0xb8a382);
            if (this.gameMode === 'wave' && this.dropSys.activeUpgrades.has('FROST_NOVA')) {
              this.projectileSys.spawnCryoExplosion(p);
              sound.playFreeze();
              this.enemyMgr.enemies.forEach((en) => {
                if (en.mesh.position.distanceTo(p) <= 8.5) {
                  this.enemyMgr.freezeEnemy(en, 3.5);
                }
              });
            }
          });
        } else {
          this.player.toggleCrouch(this.activeMap);
        }
      }

      if (e.code === 'KeyB') this.toggleShop();
      if (e.code === 'KeyM') {
        const isOpen = this.hud.toggleBigMap();
        if (isOpen) document.exitPointerLock();
        else this.safeRequestPointerLock();
      }
      if (e.code === 'KeyF') this.camCtrl.toggleFreeLook();
      if (e.code === 'AltLeft' || e.code === 'AltRight') this.camCtrl.toggleFreeLook(true);

      if (e.code === 'BracketLeft') {
        this.camCtrl.mouseSensitivity = Math.max(0.4, Number((this.camCtrl.mouseSensitivity - 0.1).toFixed(1)));
        this.hud.showKillBanner('MOUSE SENSITIVITY', `鼠标视角灵敏度: ${Math.round(this.camCtrl.mouseSensitivity * 100)}%`, false);
        sound.playSlide();
      }
      if (e.code === 'BracketRight') {
        this.camCtrl.mouseSensitivity = Math.min(2.5, Number((this.camCtrl.mouseSensitivity + 0.1).toFixed(1)));
        this.hud.showKillBanner('MOUSE SENSITIVITY', `鼠标视角灵敏度: ${Math.round(this.camCtrl.mouseSensitivity * 100)}%`, false);
        sound.playSlide();
      }

      if (e.code === 'KeyI' && !this.isInspecting) {
        this.isInspecting = true;
        this.inspectTimer = 2.4;
        sound.playReload();
      }

      if (e.code === 'KeyV') {
        const mode = this.camCtrl.toggleViewMode();
        const modeText = mode === 'fps' ? '已切换：第一人称战术视口 (FPS)' : '已切换：第三人称越肩视角 (TPS)';
        this.hud.showKillBanner('VIEW MODE', modeText, false);
        sound.playSlide();
      }
      if (e.code === 'KeyU') this.triggerAvatarSwitch();
      if (e.code === 'KeyO') this.triggerWingsToggle();
      if (e.code === 'KeyK') this.triggerStockingToggle();
      if (e.code === 'KeyL') this.triggerDenierCycle();
      if (e.code === 'KeyH' && this.isGameStarted && !this.isPausedForUpgrade) {
        const nextPose = this.heroine.cyclePose();
        this.syncShowcaseDockState();
        const names: Record<AllurePoseId, string> = {
          auto: '自动魅惑 S 曲待机',
          hip_wink: '叉腰回眸 Wink',
          hair_flip: '慵懒撩发伸展',
          glamour_crouch: '优雅展腿半蹲',
          blow_kiss: '俏皮飞吻翘脚',
        };
        this.hud.showKillBanner('VALKYRIE POSE', `摆拍姿态: ${names[nextPose]}`, false);
        sound.playSlide();
      }
      if (e.code === 'KeyP') {
        const rimOn = this.heroine.toggleRimLight();
        this.hud.showKillBanner('RIM LIGHT', rimOn ? '《剑星》双色角色轮廓背光: 已开启' : '角色轮廓背光: 已关闭', false);
        sound.playSlide();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      if (this.gameMode === 'pvp' && this.pvpMgr) {
        if (e.code === 'Tab') this.pvpHud.setScoreboardOpen(false);
        if (e.code === 'KeyE') this.pvpMgr.setLocalDefuseOrPlantHeld(false);
      }
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        this.camCtrl.toggleFreeLook(false);
      }
    });
  }

  private syncShowcaseDockState(): void {
    document.querySelectorAll('#showcase-dock .sd-btn[data-pose]').forEach((btn) => {
      const p = (btn as HTMLElement).dataset.pose;
      btn.classList.toggle('active', p === this.heroine.activePose);
    });
  }

  private triggerAvatarSwitch(): void {
    this.heroine.switchAvatar();
    const nextName = this.heroine.currentAvatarIndex === 0 ? '剑星伊芙 · 暗黑纳米战衣' : '剑星伊芙 · 星际空降战服';
    this.hud.showKillBanner('AVATAR SWITCH', `切换外观: ${nextName}`, false);
    sound.playUpgrade();
  }

  private triggerWingsToggle(): void {
    const vis = this.heroine.toggleWings();
    this.hud.showKillBanner('WINGS TOGGLE', vis ? '等离子光翼已展开' : '光翼已收起 · 展现伊芙战衣背影', false);
    sound.playSlide();
  }

  private triggerStockingToggle(): void {
    const style = this.heroine.toggleStockingStyle();
    const styleName = style === 'pantyhose' ? '连裤透肉黑丝 (Pantyhose)' : '过膝绝对领域黑丝 (Thigh-High)';
    this.hud.showKillBanner('STOCKING STYLE', `黑丝款式: ${styleName}`, false);
    sound.playUpgrade();
  }

  private triggerDenierCycle(): void {
    const deniers = [0.36, 0.48, 0.78];
    const cur = this.heroine.stockingDenier;
    const nextIdx = Math.abs(cur - 0.36) < 0.05 ? 1 : Math.abs(cur - 0.48) < 0.05 ? 2 : 0;
    this.heroine.setStockingDenier(deniers[nextIdx]);
    const desc = nextIdx === 0 ? '30D 极薄透肉诱惑' : nextIdx === 1 ? '40D 黄金半透黑丝' : '80D 浓黑高密质感';
    this.hud.showKillBanner('DENIER ADJUST', `透肉厚度: ${desc}`, false);
    sound.playSlide();
  }

  private applyOverclockEffect(cardId: string): void {
    this.dropSys.applyUpgrade(cardId);
    if (cardId === 'OVERCLOCK_TRIGGER') {
      Object.values(this.weaponMgr.configs).forEach((cfg) => {
        cfg.fireRate *= 1.35;
        cfg.maxAmmo = Math.floor(cfg.maxAmmo * 1.5);
        cfg.reloadTime *= 0.6;
        cfg.tacticalReloadTime *= 0.6;
      });
    }
  }

  private safeRequestPointerLock(): void {
    try {
      const p = document.body.requestPointerLock() as unknown as Promise<void>;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // ignore pointer lock rejections in headless/sandbox environments
    }
  }

  private selectOverclockByIndex(index: number): void {
    if (this.currentCardChoices[index]) {
      this.applyOverclockEffect(this.currentCardChoices[index].id);
      this.hud.hideOverclockModal();
      this.isPausedForUpgrade = false;
      this.safeRequestPointerLock();
    }
  }

  private bindShopEvents(): void {
    const closeBtn = document.getElementById('shop-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => this.toggleShop(false));

    document.querySelectorAll('.buy-btn').forEach((btn) => {
      const el = btn as HTMLButtonElement;
      if (!el.dataset.origLabel) el.dataset.origLabel = el.textContent || '购买';
      btn.addEventListener('click', (e) => {
        const target = e.currentTarget as HTMLElement;
        const item = target.getAttribute('data-item');
        const cost = parseInt(target.getAttribute('data-cost') || '100', 10);

        if (this.hud.credits >= cost) {
          this.hud.credits -= cost;
          this.hud.addCredits(0);
          sound.playUpgrade();
          target.textContent = '已装备';
          (target as HTMLButtonElement).disabled = true;

          if (item === 'mag') {
            Object.values(this.weaponMgr.ammoState).forEach((a) => (a.reserve += 100));
            this.weaponMgr.getConfig().maxAmmo = Math.floor(this.weaponMgr.getConfig().maxAmmo * 1.5);
          } else if (item === 'lifesteal') {
            this.applyOverclockEffect('NANO_LEECH');
          } else if (item === 'pierce') {
            this.applyOverclockEffect('PIERCE_BEAM');
          } else if (item === 'firerate') {
            this.weaponMgr.getConfig().fireRate *= 1.3;
          }
        } else {
          sound.playEmptyMag();
        }
      });
    });
  }

  private toggleShop(forceState?: boolean): void {
    if (this.gameMode === 'pvp') {
      this.togglePvpBuyMenu(forceState);
      return;
    }
    const shopModal = document.getElementById('shop-modal');
    if (!shopModal) return;
    this.isShopOpen = forceState !== undefined ? forceState : !this.isShopOpen;
    shopModal.style.display = this.isShopOpen ? 'flex' : 'none';
    if (this.isShopOpen) document.exitPointerLock();
    else this.safeRequestPointerLock();
  }

  private ensurePvpInitialized(): void {
    if (this.pvpMap && this.pvpMgr && this.pvpGrenades) return;
    this.pvpMap = new BombDefusalMap(this.scene);
    this.pvpGrenades = new GrenadeSystem(this.scene, this.projectileSys);
    this.pvpMgr = new PvpMatchManager(this.scene, this.pvpMap, this.pvpGrenades, {
      onFireTracer: (from, to, color) => this.projectileSys.spawnTracer(from, to, color ?? 0xfacc15),
      onBotGunshot: (wep, pos) => {
        const dist = pos.distanceTo(this.camera.position);
        if (dist < 56) {
          const vol = Math.max(0.1, 0.62 * (1 - dist / 58));
          sound.playGunshot(wep, vol);
        }
      },
      onLocalPlayerReset: (pos, yaw, primary) => {
        this.player.pos.copy(pos);
        this.player.vel.set(0, 0, 0);
        this.player.stance = 'stand';
        this.player.isSliding = false;
        this.player.traversalType = 'none';
        this.player.hp = 100;
        this.isFiring = false;
        this.isAiming = false;
        this.camCtrl.yaw = yaw;
        this.camCtrl.targetYaw = yaw;
        this.camCtrl.pitch = 0;
        this.camCtrl.targetPitch = 0;
        this.weaponMgr.configurePvpLoadout(primary, true);
        if (this.pvpHud.isBuyMenuOpen) {
          this.pvpHud.setBuyMenuOpen(false);
        }
      },
      onLocalLoadoutChanged: (primary) => {
        this.weaponMgr.configurePvpLoadout(primary, true);
      },
      onLocalDamaged: (hpDmg, attackerPos) => {
        if (hpDmg > 0) {
          this.gameFeel.addTrauma(0.32);
          this.gameFeel.addFovKick(-1.8);
          if (attackerPos) this.hud.triggerDamageDirection(attackerPos, this.player.pos, this.camCtrl.yaw);
        }
      },
      onBombExplosion: (pos) => {
        this.projectileSys.spawnPlasmaExplosion(pos, 0xff5500, 0xfacc15);
        this.gameFeel.addTrauma(1.0);
        this.gameFeel.addFovKick(5.0);
      },
      onMatchEnd: () => {
        this.isFiring = false;
        this.isAiming = false;
        this.pvpHud.setBuyMenuOpen(false);
        this.pvpHud.setScoreboardOpen(false);
        document.exitPointerLock();
      },
      onBanner: (title, sub, isAlert) => {
        this.hud.showKillBanner(title, sub, Boolean(isAlert));
      },
    });

    if (!this.pvpHudBound) {
      this.pvpHudBound = true;
      this.pvpHud.bindBuyHandlers(
        (itemId) => {
          if (!this.pvpMgr) return { ok: false, reason: '对局未初始化' };
          const local = this.pvpMgr.getLocalPlayer();
          return local ? this.pvpMgr.buyItem(local.id, itemId) : { ok: false, reason: '玩家未就绪' };
        },
        () => this.togglePvpBuyMenu(false),
        () => {
          this.activateSelectedMode();
          this.safeRequestPointerLock();
        },
        () => this.returnToMainMenu()
      );
    }
  }

  public activateSelectedMode(): void {
    this.isGameOver = false;
    this.isFiring = false;
    this.isAiming = false;
    this.keys = {};
    this.camCtrl.reset();

    if (this.gameMode === 'pvp') {
      this.ensurePvpInitialized();
      this.arena.setVisible(false);
      this.enemyMgr.clearAll();
      this.waveMgr.reset();
      this.pvpMap!.setVisible(true);
      this.activeMap = this.pvpMap!;
      this.player.movementLocked = false;
      this.camCtrl.setLockedViewMode(this.pvpLockFps ? 'fps' : null);
      if (!this.pvpLockFps) this.camCtrl.toggleViewMode('fps');
      this.hud.setMode('pvp');
      this.pvpHud.setVisible(true);
      this.pvpMgr!.startMatch(this.selectedPvpTeam);
    } else {
      this.pvpMgr?.clearAllVisuals();
      this.pvpMap?.setVisible(false);
      this.arena.setVisible(true);
      this.activeMap = this.arena;
      this.player.movementLocked = false;
      this.camCtrl.setLockedViewMode(null);
      this.hud.setMode('wave');
      this.pvpHud.setVisible(false);
      this.weaponMgr.resetWaveMode();
      this.restartGame();
    }
  }

  private togglePvpBuyMenu(forceState?: boolean): void {
    if (!this.pvpMgr) return;
    const next = forceState !== undefined ? forceState : !this.pvpHud.isBuyMenuOpen;
    const local = this.pvpMgr.getLocalPlayer();
    const canBuy = local ? this.pvpMgr.canActorBuy(local.id) : false;
    this.pvpHud.setBuyMenuOpen(next, this.pvpMgr.getSnapshot(), canBuy);
    if (next) document.exitPointerLock();
    else this.safeRequestPointerLock();
  }

  private throwPvpGrenade(gType: GrenadeType): void {
    if (!this.pvpMgr) return;
    const local = this.pvpMgr.getLocalPlayer();
    if (!local || !local.alive) return;
    this.camera.getWorldDirection(this.shootForward);
    const origin = this.shootCameraPos.copy(this.player.pos).setY(this.player.pos.y + 1.38).addScaledVector(this.shootForward, 0.55);
    const thrown = this.pvpMgr.useGrenade(local.id, gType, origin, this.shootForward);
    if (!thrown) sound.playEmptyMag();
  }

  private returnToMainMenu(): void {
    this.isGameStarted = false;
    this.isFiring = false;
    this.isAiming = false;
    this.pvpHud.setVisible(false);
    this.pvpMgr?.clearAllVisuals();
    this.pvpMap?.setVisible(false);
    this.arena.setVisible(true);
    this.activeMap = this.arena;
    this.camCtrl.setLockedViewMode(null);
    this.hud.setMode('wave');
    document.exitPointerLock();
    const overlay = document.getElementById('overlay');
    if (overlay) overlay.style.display = 'flex';
  }

  private buildShootTargetBuffer(): void {
    this.targetMeshesBuffer.length = 0;
    if (this.gameMode === 'pvp' && this.pvpMgr) {
      const local = this.pvpMgr.getLocalPlayer();
      for (const a of this.pvpMgr.actors) {
        if (a.alive && a.rig && (!local || a.team !== local.team)) {
          this.targetMeshesBuffer.push(a.rig.root);
        }
      }
      return;
    }
    for (const e of this.enemyMgr.enemies) {
      if (!e.isDead && e.mesh) this.targetMeshesBuffer.push(e.mesh);
    }
    if (this.waveMgr.boss && this.waveMgr.boss.isAlive && this.waveMgr.boss.mesh) {
      this.targetMeshesBuffer.push(this.waveMgr.boss.mesh);
    }
    for (const b of this.arena.barrels) {
      if (!b.isDead && b.mesh) this.targetMeshesBuffer.push(b.mesh);
    }
  }

  private performShoot(): void {
    if (this.player.traversalType !== 'none') return;
    if (this.gameMode === 'pvp' && this.pvpMgr) {
      const local = this.pvpMgr.getLocalPlayer();
      if (!local || !local.alive || this.pvpMgr.phase === 'freeze' || this.pvpMgr.phase === 'round_end' || this.pvpMgr.phase === 'match_end') {
        return;
      }
    }
    const cameraPos = this.shootCameraPos.copy(this.camera.position);
    const forward = this.shootForward;
    this.camera.getWorldDirection(forward);

    const horizSpeed = Math.hypot(this.player.vel.x, this.player.vel.z);
    const moveSpreadBonus = THREE.MathUtils.clamp(horizSpeed * 0.0022, 0, 0.028);

    const cfg = this.weaponMgr.getConfig();
    const maxPierce = cfg.pierceCount + (this.dropSys.activeUpgrades.has('PIERCE_BEAM') ? 3 : 0);
    const piercedExtraHits: Array<{
      hitPoint: THREE.Vector3;
      normal: THREE.Vector3;
      hitTarget: any;
      isHeadshot: boolean;
      hitZone?: HitZone;
    }> = [];
    const btFireRateBonus = this.gameFeel.isBulletTime ? 1.3 : 1.0;

    this.buildShootTargetBuffer();

    const { shot, hits, recoilPitchKick, recoilYawKick } = this.weaponMgr.shoot(
      cameraPos,
      forward,
      this.isAiming,
      (rayOrigin, rayDir) => {
        const staticHit = this.activeMap.raycastWorld(rayOrigin, rayDir, 160, 'bullet');
        const maxDynDist = staticHit ? staticHit.distance : 160;

        if (this.targetMeshesBuffer.length > 0) {
          this.shootRaycaster.set(rayOrigin, rayDir);
          this.shootRaycaster.near = 0.1;
          this.shootRaycaster.far = maxDynDist;
          const intersects = this.shootRaycaster.intersectObjects(this.targetMeshesBuffer, true);

          if (intersects.length > 0) {
            const seenTargetKeys = new Set<string>();
            let firstResult: {
              hitPoint: THREE.Vector3;
              normal: THREE.Vector3;
              hitTarget: any;
              isHeadshot: boolean;
              hitZone?: HitZone;
            } | null = null;
            let pierceUsed = 0;

            for (const hit of intersects) {
              let rootObj: THREE.Object3D | null = (hit.object.userData?.enemyRoot as THREE.Object3D | undefined) ?? null;
              if (!rootObj) {
                rootObj = hit.object;
                while (rootObj && rootObj.parent && rootObj.parent !== this.scene) {
                  rootObj = rootObj.parent;
                }
              }
              if (!rootObj) continue;

              const rawZone: HitZone | undefined =
                (hit.object.userData?.hitZone as HitZone | undefined) ??
                (hit.object.name === 'front_shield'
                  ? 'shield'
                  : hit.object.name === 'boss_eye' ||
                      hit.object.name === 'enemy_weakpoint' ||
                      hit.object.name === 'boss_weakpoint'
                    ? 'weakpoint'
                    : hit.object.name === 'enemy_head'
                      ? 'head'
                      : undefined);

              const targetKey = `${rootObj.uuid}:${rawZone === 'shield' ? 'shield' : 'body'}`;
              if (seenTargetKeys.has(targetKey)) continue;
              seenTargetKeys.add(targetKey);

              // 穿透武器击中防爆盾牌时消耗 1 次穿透层并跳过盾牌刮痧，直接穿打盾后躯干
              if (rawZone === 'shield' && pierceUsed < maxPierce) {
                pierceUsed++;
                continue;
              }

              const isHeadHit = rawZone === 'head' || (rawZone === undefined && hit.object.name === 'enemy_head');
              const entry = {
                hitPoint: hit.point,
                normal: hit.face?.normal || this.tmpUpAxis,
                hitTarget: rootObj,
                isHeadshot: isHeadHit,
                hitZone: rawZone,
              };

              if (!firstResult) {
                firstResult = entry;
              } else {
                piercedExtraHits.push(entry);
              }

              const isLivingActor =
                (this.gameMode === 'pvp' && this.pvpMgr
                  ? this.pvpMgr.actors.some((a) => a.alive && a.rig?.root === rootObj)
                  : this.enemyMgr.enemies.some((e) => e.mesh === rootObj) ||
                    (this.waveMgr.boss && this.waveMgr.boss.isAlive && this.waveMgr.boss.mesh === rootObj));
              if (!isLivingActor || pierceUsed + (firstResult ? 1 : 0) + piercedExtraHits.length > maxPierce + 1) {
                break;
              }
              if (pierceUsed >= maxPierce) break;
              pierceUsed++;
            }
            if (firstResult) return firstResult;
          }
        }

        if (staticHit) {
          return {
            hitPoint: staticHit.point,
            normal: staticHit.normal,
            hitTarget: staticHit.obstacle?.mesh ?? this.activeMap.terrainMesh,
            isHeadshot: false,
          };
        }

        return {
          hitPoint: this.tmpShootFar.copy(rayOrigin).addScaledVector(rayDir, 130),
          normal: this.tmpUpAxis,
          hitTarget: null,
          isHeadshot: false,
        };
      },
      moveSpreadBonus,
      this.player.isSliding ? 'crouch' : this.player.stance,
      btFireRateBonus
    );

    if (!shot) return;

    this.enemyMgr.notifySound(this.player.pos, 36);

    this.heroine.triggerRecoil(cfg.recoilPower);
    this.gameFeel.addTrauma(0.1 * cfg.recoilPower);
    if (cfg.id === 'railgun' || cfg.id === 'sg') {
      this.gameFeel.addFovKick(cfg.id === 'railgun' ? 2.4 : 1.6);
    }
    this.camCtrl.addRecoil(recoilPitchKick, recoilYawKick);

    const allHits = [
      ...hits,
      ...piercedExtraHits.map((pe) => ({ ...pe, baseDamage: Math.floor(cfg.damage * 0.78) })),
    ];

    allHits.forEach((h) => {
      if (this.gameMode === 'pvp' && this.pvpMgr) {
        if (!h.hitTarget) return;
        const botTarget = this.pvpMgr.actors.find((a) => a.rig?.root === h.hitTarget);
        this.projectileSys.spawnImpactSparks(
          h.hitPoint,
          h.normal,
          h.isHeadshot ? 10 : 6,
          botTarget ? (h.isHeadshot ? 0xfef08a : 0xf43f5e) : 0xd6c7b2
        );
        const local = this.pvpMgr.getLocalPlayer();
        if (botTarget && local && botTarget.alive) {
          const { hit, actualDamage, isHeadshot, killed } = this.pvpMgr.applyBulletHit(
            local.id,
            botTarget.id,
            h.baseDamage,
            h.hitZone ?? 'torso',
            cfg.id,
            h.hitPoint,
            forward
          );
          if (hit) {
            this.hud.showHitmarker(isHeadshot, isHeadshot);
            sound.playHit(isHeadshot, isHeadshot);
            this.gameFeel.spawnDamageNumber(h.hitPoint, actualDamage, isHeadshot, isHeadshot);
            if (killed) this.gameFeel.triggerKillConfirm(isHeadshot);
          }
        }
        return;
      }

      if (cfg.isExplosive) this.applyExplosiveSplash(h.hitPoint, 10.5, cfg.damage);
      if (!h.hitTarget) return;

      const enemyTarget = this.enemyMgr.enemies.find((e) => e.mesh === h.hitTarget);
      const isBossHit = !!(this.waveMgr.boss && this.waveMgr.boss.isAlive && h.hitTarget === this.waveMgr.boss.mesh);
      const isShieldFrontHit = !!(enemyTarget?.type === 'shield_mech' && h.hitZone === 'shield' && !cfg.isExplosive);
      if (!isShieldFrontHit) {
        this.projectileSys.spawnImpactSparks(
          h.hitPoint,
          h.normal,
          h.isHeadshot ? 12 : 7,
          h.isHeadshot || h.hitZone === 'weakpoint'
            ? 0xfef08a
            : enemyTarget || isBossHit
              ? 0xf43f5e
              : 0xd6c7b2
        );
      }

      const barrel = this.arena.barrels.find((b) => b.mesh === h.hitTarget);
      if (barrel && !barrel.isDead) {
        this.hud.showHitmarker(true, false);
        sound.playHit(false, true);
        barrel.hp -= h.baseDamage;
        if (barrel.hp <= 0) this.detonateBarrel(barrel);
        return;
      }

      const enemy = this.enemyMgr.enemies.find((e) => e.mesh === h.hitTarget);
      if (enemy && !enemy.isDead) {
        const zone = h.hitZone;
        const isShieldBlocked = zone === 'shield' && !cfg.isExplosive && enemy.type === 'shield_mech';

        const isFrenzy = this.dropSys.activeUpgrades.has('FRENZY_HUNTER') && this.hud.combo >= 30;
        const btCritBonus = this.gameFeel.isBulletTime ? 0.25 : 0;
        const hasCardCrit = !isShieldBlocked && (isFrenzy || Math.random() < 0.22 + btCritBonus || this.hud.combo >= 30);
        const cardCritMult = hasCardCrit ? (isFrenzy ? 2.4 : 1.65) : 1.0;

        const partMult =
          zone === 'head'
            ? 2.6
            : zone === 'weakpoint'
              ? 1.8
              : zone === 'limb'
                ? 0.75
                : 1.0;

        // 部位倍率与卡牌暴击取高值封顶合并（不连乘溢出）
        const finalMult = isShieldBlocked ? 1.0 : Math.max(partMult, cardCritMult);
        const rawScaledDmg = Math.floor(h.baseDamage * finalMult);

        const { isDead, actualDamage, isHeadshot, blockedByShield } = this.enemyMgr.applyDamage(
          enemy,
          rawScaledDmg,
          h.hitPoint,
          forward,
          !!cfg.isExplosive,
          zone
        );

        const isWeakOrCrit = !blockedByShield && (hasCardCrit || zone === 'weakpoint');
        if (blockedByShield) {
          this.projectileSys.spawnImpactSparks(h.hitPoint, h.normal, 8, 0xfbbf24);
          this.hud.showHitmarker(false, false);
          sound.playHit(false, false);
        } else if (isHeadshot) {
          this.hud.showHitmarker(true, true);
          sound.playHit(true, true);
        } else {
          this.hud.showHitmarker(isWeakOrCrit, false);
          sound.playHit(false, isWeakOrCrit);
        }

        this.gameFeel.spawnDamageNumber(h.hitPoint, actualDamage, isWeakOrCrit, isHeadshot);
        this.hud.addCombo(actualDamage);
        this.skillSys.addBetaEnergy(isHeadshot ? 8 : zone === 'weakpoint' ? 6 : 3);

        if (!blockedByShield && this.dropSys.activeUpgrades.has('CHAIN_LIGHTNING') && (isWeakOrCrit || isHeadshot)) {
          this.triggerChainLightning(enemy.mesh.position, 3);
        }
        if (this.dropSys.activeUpgrades.has('NANO_LEECH')) {
          this.player.shield = Math.min(this.player.maxShield, this.player.shield + actualDamage * 0.12);
        }
        if (isDead) this.handleEnemyDeath(enemy, isHeadshot);
        return;
      }

      if (this.waveMgr.boss && this.waveMgr.boss.isAlive && h.hitTarget === this.waveMgr.boss.mesh) {
        const zone = h.hitZone;
        const partMult = zone === 'weakpoint' ? 1.8 : zone === 'head' ? 1.65 : zone === 'limb' ? 0.75 : 1.0;
        const isFrenzy = this.dropSys.activeUpgrades.has('FRENZY_HUNTER') && this.hud.combo >= 30;
        const hasCardCrit = isFrenzy || this.hud.combo >= 30;
        // Boss 取消 28% 纯随机暴击；卡牌暴击打非弱点最高封顶 1.35x，实打弱点面罩/弹箱触发真 1.8x
        const finalMult = hasCardCrit ? Math.max(partMult, 1.35) : partMult;
        const preScaledDmg = Math.floor(h.baseDamage * finalMult);

        const { isDead, actualDamage, isIceShatter } = this.waveMgr.boss.takeDamage(preScaledDmg, false);
        const isWeakHit = zone === 'weakpoint' || zone === 'head' || isIceShatter;
        this.hud.showHitmarker(isWeakHit || hasCardCrit, zone === 'head' || zone === 'weakpoint');
        sound.playHit(zone === 'weakpoint', isWeakHit || hasCardCrit);
        this.gameFeel.spawnDamageNumber(h.hitPoint, actualDamage, isWeakHit || hasCardCrit, zone === 'weakpoint');
        this.hud.addCombo(actualDamage);
        this.skillSys.addBetaEnergy(isWeakHit ? 8 : 4);
        if (isDead) this.handleBossDeath();
      }
    });
  }

  private detonateBarrel(barrel: { mesh: THREE.Group; pos: THREE.Vector3; hp: number; isDead: boolean }): void {
    barrel.isDead = true;
    barrel.mesh.visible = false;
    this.projectileSys.spawnPlasmaExplosion(barrel.pos, 0xff5500, 0xfacc15);
    sound.playExplosion();
    this.gameFeel.addTrauma(0.72);
    this.gameFeel.addFovKick(4.2);
    this.applyExplosiveSplash(barrel.pos, 14.0, 360);
  }

  private applyExplosiveSplash(center: THREE.Vector3, radius: number, maxDmg: number): void {
    const hasSingularity = this.dropSys.activeUpgrades.has('SINGULARITY_GRAVITY');
    this.tmpBlastEye.set(center.x, center.y + 0.45, center.z);
    this.enemyMgr.enemies.forEach((e) => {
      if (e.isDead) return;
      const dist = e.mesh.position.distanceTo(center);
      if (dist <= radius) {
        this.tmpBlastTarget.set(e.mesh.position.x, e.mesh.position.y + e.height * 0.65, e.mesh.position.z);
        if (!this.arena.hasLineOfSight(this.tmpBlastEye, this.tmpBlastTarget)) return;

        const falloff = Math.max(0.3, 1 - dist / radius);
        const splashDmg = Math.floor(maxDmg * falloff);
        const dir = hasSingularity
          ? center.clone().sub(e.mesh.position).normalize()
          : e.mesh.position.clone().sub(center).normalize();
        const { isDead } = this.enemyMgr.applyDamage(e, splashDmg, e.mesh.position, dir, true);
        this.gameFeel.spawnDamageNumber(e.mesh.position, splashDmg, true);
        if (isDead) this.handleEnemyDeath(e);
      }
    });
    if (this.waveMgr.boss && this.waveMgr.boss.isAlive) {
      const bPos = this.waveMgr.boss.mesh.position;
      const bDist = bPos.distanceTo(center);
      if (bDist <= radius + 0.8) {
        this.tmpBlastTarget.set(bPos.x, bPos.y + 1.15, bPos.z);
        if (this.arena.hasLineOfSight(this.tmpBlastEye, this.tmpBlastTarget)) {
          const falloff = Math.max(0.35, 1 - bDist / (radius + 0.8));
          const bossSplashDmg = Math.floor(maxDmg * falloff);
          const { isDead, actualDamage } = this.waveMgr.boss.takeDamage(bossSplashDmg, false);
          this.gameFeel.spawnDamageNumber(bPos, actualDamage, true);
          if (isDead) this.handleBossDeath();
        }
      }
    }
    this.arena.barrels.forEach((b) => {
      if (!b.isDead && b.pos.distanceTo(center) <= radius * 0.85) {
        this.tmpBlastTarget.set(b.pos.x, b.pos.y + 0.5, b.pos.z);
        if (this.arena.hasLineOfSight(this.tmpBlastEye, this.tmpBlastTarget)) {
          b.hp = 0;
          this.detonateBarrel(b);
        }
      }
    });
  }

  private triggerChainLightning(startPos: THREE.Vector3, chainCount: number): void {
    let currentPos = startPos;
    let hitCount = 0;
    for (const e of this.enemyMgr.enemies) {
      if (e.isDead || hitCount >= chainCount) continue;
      const d = e.mesh.position.distanceTo(currentPos);
      if (d > 0.5 && d < 15.0) {
        hitCount++;
        this.projectileSys.spawnTracer(currentPos, e.mesh.position, 0xa855f7);
        const chainDmg = 120;
        const { isDead } = this.enemyMgr.applyDamage(e, chainDmg, e.mesh.position, new THREE.Vector3(0, 1, 0), true);
        this.gameFeel.spawnDamageNumber(e.mesh.position, chainDmg, true);
        if (isDead) this.handleEnemyDeath(e);
        currentPos = e.mesh.position;
      }
    }
  }

  private handleEnemyDeath(enemy: Enemy, isHeadshot = false): void {
    this.hud.addCredits(enemy.creditsValue);
    this.gameFeel.triggerKillConfirm(isHeadshot);
    this.skillSys.addBetaEnergy(14);

    if (this.dropSys.activeUpgrades.has('NANO_LEECH')) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 15);
      this.player.shield = Math.min(this.player.maxShield, this.player.shield + 15);
    }

    this.dropSys.spawnDrop(enemy.mesh.position, 2, 40, enemy.creditsValue);

    const now = Date.now() * 0.001;
    if (now - this.lastKillTime < 3.8) this.killStreak++;
    else this.killStreak = 1;
    this.lastKillTime = now;

    if (isHeadshot) this.hud.showKillBanner('HEADSHOT CONFIRMED', `+${enemy.scoreValue} 精准爆头击杀`, true);
    else if (this.killStreak >= 5) this.hud.showKillBanner('TACTICAL ACE!', `5 连杀 · 战区统治!`, false);
    else if (this.killStreak === 4) this.hud.showKillBanner('QUAD KILL!', `4 连杀 · 火力压制!`, false);
    else if (this.killStreak === 3) this.hud.showKillBanner('TRIPLE KILL!', `3 连杀!`, false);
    else if (this.killStreak === 2) this.hud.showKillBanner('DOUBLE KILL!', `2 连杀!`, false);
  }

  private handleBossDeath(): void {
    this.hud.addCredits(600);
    this.skillSys.addBetaEnergy(60);
    this.dropSys.spawnDrop(this.waveMgr.boss!.mesh.position, 6, 120, 100);
    this.gameFeel.triggerHitStop(0.09);
    this.gameFeel.addTrauma(0.9);
    this.gameFeel.addFovKick(5.0);
    this.hud.showKillBanner('BOSS DESTROYED', '核心要塞领主已被肃清 · 前哨战区解放!', false);
  }

  private onPlayerDamage(amount: number, attackerPos?: THREE.Vector3): void {
    if (this.player.isRolling || this.player.isSliding || this.isGameOver || this.player.invulnerableTimer > 0) return;

    this.player.shieldRegenTimer = 4.0;
    this.gameFeel.addTrauma(0.45);
    this.gameFeel.addFovKick(-2.5);
    if (attackerPos) {
      this.hud.triggerDamageDirection(attackerPos, this.player.pos, this.camCtrl.yaw);
    }

    if (this.player.shield > 0) {
      const rem = amount - this.player.shield;
      this.player.shield = Math.max(0, this.player.shield - amount);
      if (this.player.shield === 0 && this.dropSys.activeUpgrades.has('ABSOLUTE_AEGIS')) {
        this.player.invulnerableTimer = 2.5;
        this.gameFeel.spawnEmpShockwave(this.player.pos);
      }
      if (rem > 0) this.player.hp = Math.max(0, this.player.hp - rem);
    } else {
      this.player.hp = Math.max(0, this.player.hp - amount);
    }

    if (this.player.hp <= 0) this.triggerGameOver();
  }

  private triggerGameOver(): void {
    this.isGameOver = true;
    document.exitPointerLock();
    const modal = document.getElementById('game-over-modal');
    if (modal) modal.style.display = 'flex';

    const sScore = document.getElementById('stat-score');
    const sWave = document.getElementById('stat-wave');
    const sCombo = document.getElementById('stat-combo');
    if (sScore) sScore.textContent = `${this.hud.score}`;
    if (sWave) sWave.textContent = `${this.waveMgr.currentWave}`;
    if (sCombo) sCombo.textContent = `${this.hud.combo}`;
  }

  public restartGame(): void {
    this.player.reset(this.arena);
    this.camCtrl.reset();
    this.skillSys.reset();
    this.weaponMgr.resetAll();
    this.dropSys.reset();
    this.gameFeel.reset();
    this.hud.reset();
    this.arena.resetBarrels();
    this.killStreak = 0;
    this.lastKillTime = 0;
    this.isGameOver = false;
    this.isFiring = false;
    this.isAiming = false;
    this.isShopOpen = false;
    this.isPausedForUpgrade = false;
    this.keys = {};

    const shopModal = document.getElementById('shop-modal');
    if (shopModal) shopModal.style.display = 'none';
    document.querySelectorAll('.buy-btn').forEach((btn) => {
      const el = btn as HTMLButtonElement;
      el.disabled = false;
      if (el.dataset.origLabel) el.textContent = el.dataset.origLabel;
    });

    for (const orb of this.projectileSys.cryoOrbs) {
      this.scene.remove(orb.mesh);
    }
    this.projectileSys.cryoOrbs.length = 0;

    const modal = document.getElementById('game-over-modal');
    if (modal) modal.style.display = 'none';

    this.enemyMgr.enemies.forEach((e) => this.scene.remove(e.mesh));
    this.enemyMgr.enemies = [];
    if (this.waveMgr.boss) {
      this.scene.remove(this.waveMgr.boss.mesh);
      this.waveMgr.boss = null;
    }
    this.waveMgr.reset();
  }

  private animate(): void {
    requestAnimationFrame(this.animate);

    this.timer.update();
    const rawDelta = Math.min(this.timer.getDelta(), 0.08);
    this.fpsFrameCount++;
    this.fpsAccumTime += rawDelta;
    if (this.fpsAccumTime >= 0.5) {
      const fps = Math.round(this.fpsFrameCount / this.fpsAccumTime);
      (window as unknown as { __gameFps?: number }).__gameFps = fps;
      if (this.fpsEl) this.fpsEl.textContent = `${fps} FPS`;
      this.fpsFrameCount = 0;
      this.fpsAccumTime = 0;
    }

    if (this.isPausedForUpgrade) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.gameFeel.update(rawDelta, this.camera);
    if (this.gameFeel.hitStopTimer > 0) {
      this.composer.render();
      return;
    }

    const worldDelta = rawDelta * (this.gameMode === 'pvp' ? 1.0 : this.gameFeel.timeDilation);
    const playerDelta = rawDelta * (this.gameMode === 'pvp' ? 1.0 : this.gameFeel.isBulletTime ? 0.65 : 1.0);

    if (this.gameMode === 'pvp' && this.pvpMgr && this.pvpMap) {
      const snapPre = this.pvpMgr.getSnapshot();
      const localPre = this.pvpMgr.getLocalPlayer();
      const isSpectating = Boolean(localPre && !localPre.alive);
      this.player.movementLocked =
        !localPre?.alive ||
        snapPre.phase === 'freeze' ||
        snapPre.phase === 'round_end' ||
        snapPre.phase === 'match_end';

      this.camCtrl.updateAngles(playerDelta);
      if (!isSpectating) {
        this.player.update(
          playerDelta,
          this.keys,
          this.camCtrl.yaw,
          this.isAiming,
          this.isFiring,
          this.activeMap,
          this.heroine.root,
          this.gameFeel
        );
        this.pvpMgr.syncLocalPlayerPose(this.player.pos, this.camCtrl.yaw);
      }

      const specActor = isSpectating && snapPre.spectateTargetId
        ? this.pvpMgr.actors.find((a) => a.id === snapPre.spectateTargetId && a.alive)
        : null;
      const viewPos = specActor ? specActor.pos : this.player.pos;

      // 观战 FPS 防穿模：仅隐藏被附身队友的 rig，其余存活单位保持可见
      for (const a of this.pvpMgr.actors) {
        if (!a.rig || !a.alive) continue;
        a.rig.root.visible = !(specActor && a.id === specActor.id && this.camCtrl.viewMode === 'fps');
      }

      if (
        !isSpectating &&
        !this.player.movementLocked &&
        !this.pvpHud.isBuyMenuOpen &&
        this.isFiring &&
        this.weaponMgr.getConfig().isAutomatic
      ) {
        this.performShoot();
      }

      this.camCtrl.update(
        playerDelta,
        this.camera,
        viewPos,
        this.heroine.root,
        this.activeMap,
        this.gameFeel,
        this.weaponMgr.getConfig(),
        {
          isGameStarted: this.isGameStarted,
          isAiming: isSpectating ? false : this.isAiming,
          isSprinting: isSpectating ? false : this.player.isSprinting,
          isSliding: isSpectating ? false : this.player.isSliding,
          isCrouching: isSpectating ? false : this.player.isCrouching,
          stance: isSpectating ? 'stand' : this.player.stance,
          eyeHeight: isSpectating ? 1.48 : this.player.eyeHeight,
          isMoving: isSpectating ? false : this.player.vel.lengthSq() > 0.1,
          isReloading: this.weaponMgr.isReloading,
          wasGrounded: this.player.wasGrounded,
          strafeLeft: !!this.keys['KeyA'],
          strafeRight: !!this.keys['KeyD'],
        }
      );

      this.updateWeaponViewMount(playerDelta);
      if (isSpectating) {
        this.heroine.root.visible = false;
        this.fpsWeaponMount.visible = false;
      }

      this.pvpMgr.update(worldDelta);
      const snapPost = this.pvpMgr.getSnapshot();
      const localPost = this.pvpMgr.getLocalPlayer();
      this.pvpHud.update(snapPost, localPost ? this.pvpMgr.canActorBuy(localPost.id) : false);
      this.pvpHud.updateWorldMarkers(snapPost, this.camera, this.pvpMap, snapPost.spectateTargetId);
      this.hud.updatePvp(
        rawDelta,
        snapPost,
        this.weaponMgr,
        this.pvpMap,
        viewPos,
        this.camCtrl.yaw,
        this.player.stance,
        this.camCtrl.viewMode
      );
    } else {
      if (!this.isGameOver) {
        this.skillSys.update(rawDelta);
        this.camCtrl.updateAngles(playerDelta);
        this.player.update(
          playerDelta,
          this.keys,
          this.camCtrl.yaw,
          this.isAiming,
          this.isFiring,
          this.arena,
          this.heroine.root,
          this.gameFeel,
          (noisePos) => this.enemyMgr.notifySound(noisePos, 10)
        );
        this.camCtrl.update(
          playerDelta,
          this.camera,
          this.player.pos,
          this.heroine.root,
          this.arena,
          this.gameFeel,
          this.weaponMgr.getConfig(),
          {
            isGameStarted: this.isGameStarted,
            isAiming: this.isAiming,
            isSprinting: this.player.isSprinting,
            isSliding: this.player.isSliding,
            isCrouching: this.player.isCrouching,
            stance: this.player.stance,
            eyeHeight: this.player.eyeHeight,
            isMoving: this.player.vel.lengthSq() > 0.1,
            isReloading: this.weaponMgr.isReloading,
            wasGrounded: this.player.wasGrounded,
            strafeLeft: !!this.keys['KeyA'],
            strafeRight: !!this.keys['KeyD'],
          }
        );
        this.updateWeaponViewMount(playerDelta);
        this.updateCombat(worldDelta);
      }

      this.dropSys.update(
        worldDelta,
        this.player.pos,
        (_exp, credits) => {
          this.hud.addCredits(credits);
          this.hud.updateExp(this.dropSys.level, this.dropSys.currentExp, this.dropSys.maxExp);
        },
        (_newLevel, cards) => {
          this.currentCardChoices = cards;
          this.isPausedForUpgrade = true;
          document.exitPointerLock();
          this.hud.showOverclockModal(cards, (cardId) => {
            this.applyOverclockEffect(cardId);
            this.isPausedForUpgrade = false;
            this.safeRequestPointerLock();
          });
        }
      );

      this.hud.update(
        rawDelta,
        this.player.hp,
        this.player.maxHp,
        this.player.shield,
        this.player.maxShield,
        this.weaponMgr,
        this.waveMgr,
        this.enemyMgr,
        this.player.pos,
        this.camCtrl.yaw,
        this.gameFeel.isBulletTime,
        this.skillSys.empCooldown,
        this.skillSys.cryoCooldown,
        this.camera,
        this.arena,
        this.skillSys.getHudSnapshot(),
        {
          stance: this.player.stance,
          concealment: this.player.concealment,
          traversalHint: this.player.traversalHint,
          stealthState: this.enemyMgr.getGlobalStealthState(),
          viewMode: this.camCtrl.viewMode,
        }
      );
    }

    if (this.isInspecting) {
      this.inspectTimer -= rawDelta;
      if (this.inspectTimer <= 0) {
        this.isInspecting = false;
        this.heroine.applyHoldingGunPose();
      }
    }

    const heroineYaw = this.heroine.root.rotation.y;
    const baseSpeed =
      this.player.stance === 'prone'
        ? 1.85
        : this.player.isCrouching
          ? 4.0
          : this.isAiming
            ? 4.2
            : this.player.isSprinting
              ? 10.5
              : 6.8;
    const localStrafeX = Math.cos(heroineYaw) * this.player.vel.x - Math.sin(heroineYaw) * this.player.vel.z;
    const localStrafeZ = Math.sin(heroineYaw) * this.player.vel.x + Math.cos(heroineYaw) * this.player.vel.z;

    const isShowcase = !this.isGameStarted || (this.camCtrl.isFreeLook && this.camCtrl.viewMode === 'tps');
    const showDock =
      isShowcase &&
      !this.isShopOpen &&
      !this.pvpHud.isBuyMenuOpen &&
      !this.isPausedForUpgrade &&
      !this.hud.isBigMapOpen &&
      !this.isGameOver;
    document.body.classList.toggle('showcase-active', showDock);
    const showcaseDock = document.getElementById('showcase-dock');
    if (showcaseDock) {
      showcaseDock.style.display = showDock ? 'flex' : 'none';
    }

    const animState = {
      isMoving: this.player.vel.lengthSq() > 0.1,
      isSprinting: this.player.isSprinting,
      isAiming: this.isAiming,
      isCrouching: this.player.isCrouching,
      stance: this.player.stance,
      traversalType: this.player.traversalType,
      traversalProgress: this.player.traversalProgress,
      isRolling: this.player.isRolling,
      isSliding: this.player.isSliding,
      isShooting: this.isFiring,
      isInspecting: this.isInspecting,
      isShowcase,
      cameraWorldPos: this.camera.position,
      isReloading: this.weaponMgr.isReloading,
      reloadProgress: this.weaponMgr.reloadProgress,
      reloadStage: this.weaponMgr.reloadStage,
      switchPhase: this.weaponMgr.switchPhase,
      switchProgress: this.weaponMgr.switchProgress,
      skillCastType: this.skillSys.activeCastType,
      skillCastProgress: 1 - this.skillSys.castTimer / Math.max(0.01, this.skillSys.castDuration),
      moveSpeed: this.player.vel.length(),
      lookPitch: this.camCtrl.pitch,
      lookYaw: this.camCtrl.yaw,
      rollProgress: this.player.rollTimer / this.player.rollDuration,
      slideProgress: this.player.slideTimer / this.player.slideDuration,
      strafeX: localStrafeX / baseSpeed,
      strafeZ: localStrafeZ / baseSpeed,
    };

    const hideWeaponsForAllure =
      this.heroine.isShowingPose(animState) && !this.isFiring && !this.isAiming && !this.weaponMgr.isReloading;
    this.weaponMgr.setShowcaseHidden(hideWeaponsForAllure);

    this.heroine.update(playerDelta, animState);

    this.weaponMgr.update(playerDelta);
    this.projectileSys.update(worldDelta);
    this.activeMap.update(worldDelta);

    if (this.isAiming) {
      this.rangeTimer += rawDelta;
      if (this.rangeTimer >= 0.1) {
        this.rangeTimer = 0;
        this.buildShootTargetBuffer();
        this.camera.getWorldDirection(this.shootForward);
        const staticHit = this.activeMap.raycastWorld(this.camera.position, this.shootForward, 160, 'bullet');
        const staticDist = staticHit ? staticHit.distance : 120.0;
        let dynDist = staticDist;
        if (this.targetMeshesBuffer.length > 0) {
          this.shootRaycaster.set(this.camera.position, this.shootForward);
          this.shootRaycaster.near = 0.5;
          this.shootRaycaster.far = staticDist;
          const hits = this.shootRaycaster.intersectObjects(this.targetMeshesBuffer, true);
          if (hits.length > 0) dynDist = hits[0].distance;
        }
        this.liveAdsRange = dynDist;
      }
    }

    this.hud.setAiming(this.isAiming, this.liveAdsRange, this.weaponMgr.currentWeapon === 'railgun');

    this.composer.render();
  }

  private updateWeaponViewMount(delta: number): void {
    const mode = this.camCtrl.viewMode;
    if (mode !== this.activeWeaponHost) {
      this.activeWeaponHost = mode;
      if (mode === 'fps') {
        this.fpsWeaponMount.add(this.weaponMgr.weaponMeshGroup);
        this.weaponMgr.weaponMeshGroup.scale.setScalar(0.54);
      } else {
        this.heroine.rightHandSocket.add(this.weaponMgr.weaponMeshGroup);
        this.weaponMgr.weaponMeshGroup.scale.setScalar(0.84);
      }
    }

    const railScopeActive = this.isAiming && this.weaponMgr.currentWeapon === 'railgun' && this.camera.fov < 44;
    this.fpsWeaponMount.visible = mode === 'fps' && this.isGameStarted && !railScopeActive;
    if (mode === 'fps') {
      const moving = this.player.vel.lengthSq() > 0.25;
      const swayPhase = performance.now() * 0.008;
      const bobX = moving ? Math.cos(swayPhase) * 0.007 : 0;
      const bobY = moving ? Math.abs(Math.sin(swayPhase)) * 0.008 : Math.sin(performance.now() * 0.002) * 0.002;
      const reloadDrop = this.weaponMgr.isReloading ? -0.09 : 0;
      const targetX = (this.isAiming ? 0.0 : 0.21) + bobX;
      const targetY = (this.isAiming ? -0.142 : -0.198) + bobY + reloadDrop;
      const targetZ = this.isAiming ? -0.34 : -0.44;
      const lerpF = 1 - Math.exp(-18 * delta);
      this.fpsWeaponMount.position.x = THREE.MathUtils.lerp(this.fpsWeaponMount.position.x, targetX, lerpF);
      this.fpsWeaponMount.position.y = THREE.MathUtils.lerp(this.fpsWeaponMount.position.y, targetY, lerpF);
      this.fpsWeaponMount.position.z = THREE.MathUtils.lerp(this.fpsWeaponMount.position.z, targetZ, lerpF);
    }
  }

  private updateCombat(delta: number): void {
    if (this.isFiring && this.weaponMgr.getConfig().isAutomatic) {
      this.performShoot();
    }

    for (let i = this.projectileSys.cryoOrbs.length - 1; i >= 0; i--) {
      const orb = this.projectileSys.cryoOrbs[i];
      const orbPos = orb.mesh.position;
      const gy = this.arena.getTerrainHeight(orbPos.x, orbPos.z);
      const hitObstacle = this.arena.isBlockedHorizontal(orbPos, 0.32, 0.32);
      let shouldDetonate = orbPos.y <= gy + 0.25 || hitObstacle || Math.abs(orbPos.x) > 58 || Math.abs(orbPos.z) > 58;

      if (!shouldDetonate) {
        for (const e of this.enemyMgr.enemies) {
          if (e.mesh.position.distanceTo(orbPos) < 2.5) {
            shouldDetonate = true;
            break;
          }
        }
      }
      if (!shouldDetonate && this.waveMgr.boss && this.waveMgr.boss.isAlive) {
        const bossPos = this.waveMgr.boss.mesh.position;
        const dx = bossPos.x - orbPos.x;
        const dy = bossPos.y + 1.15 - orbPos.y;
        const dz = bossPos.z - orbPos.z;
        if (Math.hypot(dx, dy, dz) < 3.0) shouldDetonate = true;
      }

      if (shouldDetonate) {
        this.projectileSys.spawnCryoExplosion(orbPos);
        sound.playFreeze();
        this.gameFeel.addTrauma(0.42);

        this.enemyMgr.enemies.forEach((e) => {
          if (e.mesh.position.distanceTo(orbPos) <= 10.5) {
            this.enemyMgr.freezeEnemy(e, 4.5);
            this.gameFeel.spawnDamageNumber(e.mesh.position, 90, true);
          }
        });
        if (this.waveMgr.boss && this.waveMgr.boss.isAlive) {
          const bossPos = this.waveMgr.boss.mesh.position;
          const bDist = Math.hypot(bossPos.x - orbPos.x, bossPos.y + 1.15 - orbPos.y, bossPos.z - orbPos.z);
          if (bDist <= 11.5) {
            const { isDead, actualDamage } = this.waveMgr.boss.takeDamage(260, true);
            this.gameFeel.spawnDamageNumber(bossPos, actualDamage, true);
            if (isDead) this.handleBossDeath();
            else this.waveMgr.boss.freeze(4.5);
          }
        }
        this.scene.remove(orb.mesh);
        this.projectileSys.cryoOrbs.splice(i, 1);
      }
    }

    this.waveMgr.update(
      delta,
      this.player.pos,
      (pickupType) => {
        if (pickupType === 'hp') {
          this.player.hp = Math.min(this.player.maxHp, this.player.hp + 40);
          this.player.shield = Math.min(this.player.maxShield, this.player.shield + 25);
          this.hud.showKillBanner('MEDKIT APPLIED', '+40 HP / +25 SHIELD', false);
        } else if (pickupType === 'ammo') {
          this.weaponMgr.replenishAmmo();
          this.hud.showKillBanner('AMMO RESUPPLY', '全部武器备用弹药已补满', false);
        } else if (pickupType === 'buff') {
          this.player.shield = this.player.maxShield;
          this.skillSys.addBetaEnergy(50);
          this.hud.addCredits(150);
          this.hud.showKillBanner('TACTICAL OVERDRIVE', '护盾全满 · +50 贝塔能量', true);
        }
      },
      (dmg, attackerPos) => this.onPlayerDamage(dmg, attackerPos)
    );
    this.enemyMgr.update(
      delta,
      this.player.pos,
      (dmg, attackerPos) => this.onPlayerDamage(dmg, attackerPos),
      {
        stance: this.player.stance,
        concealment: this.player.concealment,
        eyeHeight: this.player.eyeHeight,
      }
    );
  }

  private bindWindowResize(): void {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setSize(window.innerWidth, window.innerHeight);
      if (this.bloomPass) {
        this.bloomPass.resolution.set(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5));
      }
    });
  }

  private setupGoldenHourEnvironment(): void {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext('2d')!;

      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0.0, '#1e4270');
      grad.addColorStop(0.32, '#5a88b5');
      grad.addColorStop(0.47, '#f2b87a');
      grad.addColorStop(0.51, '#e89552');
      grad.addColorStop(0.58, '#5b5241');
      grad.addColorStop(0.8, '#383428');
      grad.addColorStop(1.0, '#221e18');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 256);

      const sun = ctx.createRadialGradient(130, 114, 4, 130, 114, 68);
      sun.addColorStop(0, 'rgba(255, 246, 214, 1.0)');
      sun.addColorStop(0.35, 'rgba(255, 200, 128, 0.72)');
      sun.addColorStop(1, 'rgba(255, 160, 80, 0)');
      ctx.fillStyle = sun;
      ctx.fillRect(40, 30, 180, 180);

      const equirectTex = new THREE.CanvasTexture(canvas);
      equirectTex.mapping = THREE.EquirectangularReflectionMapping;
      equirectTex.colorSpace = THREE.SRGBColorSpace;

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(equirectTex);
      this.scene.environment = envRT.texture;
      this.scene.environmentIntensity = 0.78;

      equirectTex.dispose();
      pmrem.dispose();
    } catch (err) {
      console.warn('IBL environment skipped:', err);
    }
  }
}

new ValkyrieGame();
