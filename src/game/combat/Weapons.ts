import * as THREE from 'three';
import { ProjectileSystem } from './Projectiles';
import { sound } from '../audio/SoundEngine';
import type { HitZone } from '../entities/TacticalHumanoidRig';

export type WeaponType = 'ar' | 'sg' | 'railgun' | 'plasma' | 'pistol' | 'smg';
export type ReloadStage = 'none' | 'eject' | 'insert' | 'chamber';
export type SwitchPhase = 'none' | 'holster' | 'draw';

export interface WeaponConfig {
  id: WeaponType;
  name: string;
  nameEn: string;
  damage: number;
  fireRate: number;
  pelletCount: number;
  maxAmmo: number;
  reserveAmmo: number;
  reloadTime: number;
  tacticalReloadTime: number;
  spread: number;
  adsSpread: number;
  recoilPower: number;
  recoilHoriz: number;
  adsZoom: number;
  bulletColor: number;
  isAutomatic: boolean;
  pierceCount: number;
  isExplosive?: boolean;
  shellByShell?: boolean;
}

export const BASE_WEAPON_CONFIGS: Record<WeaponType, WeaponConfig> = {
  ar: {
    id: 'ar',
    name: 'M4A1 SOPMOD 突击步枪',
    nameEn: 'M4A1 SOPMOD II · 5.56mm',
    damage: 36,
    fireRate: 12.2,
    pelletCount: 1,
    maxAmmo: 30,
    reserveAmmo: 240,
    reloadTime: 1.85,
    tacticalReloadTime: 1.35,
    spread: 0.022,
    adsSpread: 0.004,
    recoilPower: 0.85,
    recoilHoriz: 0.35,
    adsZoom: 1.45,
    bulletColor: 0xffd166,
    isAutomatic: true,
    pierceCount: 0,
  },
  sg: {
    id: 'sg',
    name: 'M870 破门战术霰弹枪',
    nameEn: 'M870 Breacher · 12G',
    damage: 26,
    fireRate: 1.45,
    pelletCount: 8,
    maxAmmo: 8,
    reserveAmmo: 64,
    reloadTime: 2.25,
    tacticalReloadTime: 1.7,
    spread: 0.082,
    adsSpread: 0.052,
    recoilPower: 2.5,
    recoilHoriz: 0.7,
    adsZoom: 1.22,
    bulletColor: 0xff8c42,
    isAutomatic: false,
    pierceCount: 0,
    shellByShell: true,
  },
  railgun: {
    id: 'railgun',
    name: 'AX-50 反器材狙击步枪',
    nameEn: 'AX-50 .50 BMG Sniper',
    damage: 340,
    fireRate: 0.85,
    pelletCount: 1,
    maxAmmo: 5,
    reserveAmmo: 30,
    reloadTime: 2.6,
    tacticalReloadTime: 2.05,
    spread: 0.032,
    adsSpread: 0.0008,
    recoilPower: 3.1,
    recoilHoriz: 0.45,
    adsZoom: 2.45,
    bulletColor: 0xfff3b0,
    isAutomatic: false,
    pierceCount: 2,
  },
  plasma: {
    id: 'plasma',
    name: 'M32A1 战术榴弹发射器',
    nameEn: 'M32A1 40mm HE Launcher',
    damage: 245,
    fireRate: 1.15,
    pelletCount: 1,
    maxAmmo: 6,
    reserveAmmo: 36,
    reloadTime: 2.4,
    tacticalReloadTime: 1.9,
    spread: 0.018,
    adsSpread: 0.006,
    recoilPower: 2.2,
    recoilHoriz: 0.4,
    adsZoom: 1.28,
    bulletColor: 0xff6b35,
    isAutomatic: false,
    pierceCount: 0,
    isExplosive: true,
  },
  pistol: {
    id: 'pistol',
    name: 'USP-S 消音战术手枪',
    nameEn: 'USP-S .45 Tactical',
    damage: 32,
    fireRate: 6.2,
    pelletCount: 1,
    maxAmmo: 12,
    reserveAmmo: 48,
    reloadTime: 1.5,
    tacticalReloadTime: 1.15,
    spread: 0.016,
    adsSpread: 0.005,
    recoilPower: 0.55,
    recoilHoriz: 0.25,
    adsZoom: 1.2,
    bulletColor: 0xffd166,
    isAutomatic: false,
    pierceCount: 0,
  },
  smg: {
    id: 'smg',
    name: 'UMP-45 战术冲锋枪',
    nameEn: 'UMP-45 .45 ACP SMG',
    damage: 24,
    fireRate: 13.5,
    pelletCount: 1,
    maxAmmo: 30,
    reserveAmmo: 120,
    reloadTime: 1.75,
    tacticalReloadTime: 1.3,
    spread: 0.028,
    adsSpread: 0.009,
    recoilPower: 0.62,
    recoilHoriz: 0.32,
    adsZoom: 1.3,
    bulletColor: 0xffd166,
    isAutomatic: true,
    pierceCount: 0,
  },
};

const WEAPON_ORDER: WeaponType[] = ['ar', 'sg', 'railgun', 'plasma'];
const ALL_WEAPONS: WeaponType[] = ['ar', 'sg', 'railgun', 'plasma', 'pistol', 'smg'];

function cloneConfigs(src: Record<WeaponType, WeaponConfig>): Record<WeaponType, WeaponConfig> {
  return {
    ar: { ...src.ar },
    sg: { ...src.sg },
    railgun: { ...src.railgun },
    plasma: { ...src.plasma },
    pistol: { ...src.pistol },
    smg: { ...src.smg },
  };
}

export interface ShootRaycastResult {
  hitPoint: THREE.Vector3;
  normal: THREE.Vector3;
  hitTarget: any;
  isHeadshot: boolean;
  hitZone?: HitZone;
}

/**
 * 现代战争战术军械管理系统：
 * - 分阶段换弹状态机 (卸弹匣 -> 装入新弹匣 -> 空仓拉栓上膛 / 战术+1膛弹)
 * - M870 霰弹枪逐发装填 + 开火即时打断
 * - 收枪 -> 切枪 -> 拔枪过渡动画与背部副武器挂载
 */
export class WeaponManager {
  public currentWeapon: WeaponType = 'ar';
  public lastWeapon: WeaponType = 'sg';
  public configs: Record<WeaponType, WeaponConfig> = cloneConfigs(BASE_WEAPON_CONFIGS);
  public allowedWeapons: Set<WeaponType> | null = null;
  public ammoState: Record<WeaponType, { current: number; reserve: number }> = {
    ar: { current: 30, reserve: 240 },
    sg: { current: 8, reserve: 64 },
    railgun: { current: 5, reserve: 30 },
    plasma: { current: 6, reserve: 36 },
    pistol: { current: 12, reserve: 48 },
    smg: { current: 30, reserve: 120 },
  };

  // 分阶段换弹状态
  public isReloading = false;
  public reloadProgress = 0;
  public reloadStage: ReloadStage = 'none';
  public isTacticalReload = false;
  private activeReloadDuration = 1.5;
  private shellAccumTimer = 0;
  private readonly shellInterval = 0.36;
  private chamberSoundPlayed = false;

  // 武器切换过渡状态
  public switchPhase: SwitchPhase = 'none';
  public switchProgress = 0;
  private pendingWeapon: WeaponType | null = null;
  private readonly holsterDuration = 0.12;
  private readonly drawDuration = 0.18;

  private timeSinceLastShot = 999;
  private burstShots = 0;

  public weaponMeshGroup: THREE.Group;
  public backHolsterGroup: THREE.Group;
  private weaponMeshes: Record<WeaponType, THREE.Group> = {} as any;
  private backMeshes: Record<WeaponType, THREE.Group> = {} as any;
  private laserBeam: THREE.Mesh | null = null;
  private sgPumpMesh: THREE.Mesh | null = null;
  public muzzleSocket: THREE.Group;
  public ejectionSocket: THREE.Group;

  public recoilKick = 0;
  public recoilPitch = 0;
  public recoilRoll = 0;
  public currentSpread = 0.022;
  private pumpAnim = 0;

  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpEjectPos = new THREE.Vector3();
  private readonly tmpWorldQuat = new THREE.Quaternion();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpPerturbed = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);

  constructor(private projectileSys: ProjectileSystem) {
    this.weaponMeshGroup = new THREE.Group();
    this.weaponMeshGroup.scale.setScalar(0.84);

    this.backHolsterGroup = new THREE.Group();
    this.backHolsterGroup.scale.setScalar(0.62);
    // 斜贴背部肩胛骨平面 (ZYX 先绕Y=90°使枪管沿X横向，再绕Z=48°斜向上下错肩，彻底避免横穿脖子)
    this.backHolsterGroup.position.set(-0.12, -0.04, -0.145);
    this.backHolsterGroup.rotation.order = 'ZYX';
    this.backHolsterGroup.rotation.set(-0.08, Math.PI / 2, 0.85);

    this.muzzleSocket = new THREE.Group();
    this.ejectionSocket = new THREE.Group();

    this.buildAllWeaponModels();
    this.switchWeapon('ar', true);
  }

  public resetAll(): void {
    this.configs = cloneConfigs(BASE_WEAPON_CONFIGS);
    this.ammoState = {
      ar: { current: this.configs.ar.maxAmmo, reserve: this.configs.ar.reserveAmmo },
      sg: { current: this.configs.sg.maxAmmo, reserve: this.configs.sg.reserveAmmo },
      railgun: { current: this.configs.railgun.maxAmmo, reserve: this.configs.railgun.reserveAmmo },
      plasma: { current: this.configs.plasma.maxAmmo, reserve: this.configs.plasma.reserveAmmo },
      pistol: { current: this.configs.pistol.maxAmmo, reserve: this.configs.pistol.reserveAmmo },
      smg: { current: this.configs.smg.maxAmmo, reserve: this.configs.smg.reserveAmmo },
    };
    this.cancelReload();
    this.switchPhase = 'none';
    this.pendingWeapon = null;
    this.burstShots = 0;
    this.lastWeapon = 'sg';
    this.switchWeapon('ar', true);
  }

  public resetWaveMode(): void {
    this.allowedWeapons = null;
    this.resetAll();
  }

  public configurePvpLoadout(primary: WeaponType | null, refillAmmo = true): void {
    this.configs = cloneConfigs(BASE_WEAPON_CONFIGS);
    this.allowedWeapons = primary ? new Set<WeaponType>([primary, 'pistol']) : new Set<WeaponType>(['pistol']);
    if (refillAmmo) {
      this.ammoState.pistol = { current: this.configs.pistol.maxAmmo, reserve: this.configs.pistol.reserveAmmo };
      if (primary) {
        this.ammoState[primary] = {
          current: this.configs[primary].maxAmmo,
          reserve: this.configs[primary].reserveAmmo,
        };
      }
    }
    this.cancelReload();
    this.switchPhase = 'none';
    this.pendingWeapon = null;
    this.burstShots = 0;
    const equip = primary ?? 'pistol';
    this.lastWeapon = primary ? 'pistol' : 'pistol';
    this.switchWeapon(equip, true);
    if (primary) this.lastWeapon = 'pistol';
  }

  private buildAllWeaponModels(): void {
    const gunmetalMat = new THREE.MeshStandardMaterial({ color: 0x1b1f26, metalness: 0.82, roughness: 0.34 });
    const polymerTanMat = new THREE.MeshStandardMaterial({ color: 0x8f7d60, metalness: 0.12, roughness: 0.68 });
    const polymerBlackMat = new THREE.MeshStandardMaterial({ color: 0x22262c, metalness: 0.18, roughness: 0.72 });
    const steelBarrelMat = new THREE.MeshStandardMaterial({ color: 0x353b44, metalness: 0.88, roughness: 0.25 });
    const opticLensMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const greenLaserMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });

    // 1. M4A1
    const arGroup = new THREE.Group();
    const arReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.36), gunmetalMat);
    arReceiver.position.set(0, 0, 0.12);
    arGroup.add(arReceiver);
    const arHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.075, 0.28), polymerTanMat);
    arHandguard.position.set(0, 0.012, 0.42);
    arGroup.add(arHandguard);
    const arBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.016, 0.24, 12), steelBarrelMat);
    arBarrel.rotation.x = Math.PI / 2;
    arBarrel.position.set(0, 0.018, 0.64);
    arGroup.add(arBarrel);
    const arStock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.22), polymerTanMat);
    arStock.position.set(0, -0.01, -0.14);
    arGroup.add(arStock);
    const arMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.19, 0.075), polymerBlackMat);
    arMag.position.set(0, -0.13, 0.2);
    arMag.rotation.x = -0.22;
    arGroup.add(arMag);
    const arOptic = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.052, 0.095), polymerBlackMat);
    arOptic.position.set(0, 0.082, 0.15);
    arGroup.add(arOptic);
    const arLens = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.026), opticLensMat);
    arLens.position.set(0, 0.082, 0.101);
    arGroup.add(arLens);
    const peq = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.085), polymerTanMat);
    peq.position.set(0.024, 0.06, 0.48);
    arGroup.add(peq);
    this.weaponMeshes.ar = arGroup;
    this.weaponMeshGroup.add(arGroup);

    // 2. M870
    const sgGroup = new THREE.Group();
    const sgReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.105, 0.34), gunmetalMat);
    sgReceiver.position.set(0, 0, 0.12);
    sgGroup.add(sgReceiver);
    const sgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.5, 12), steelBarrelMat);
    sgBarrel.rotation.x = Math.PI / 2;
    sgBarrel.position.set(0, 0.028, 0.48);
    sgGroup.add(sgBarrel);
    const sgTube = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.44, 10), gunmetalMat);
    sgTube.rotation.x = Math.PI / 2;
    sgTube.position.set(0, -0.015, 0.45);
    sgGroup.add(sgTube);
    const sgPump = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.058, 0.19), polymerBlackMat);
    sgPump.position.set(0, -0.022, 0.42);
    sgGroup.add(sgPump);
    this.sgPumpMesh = sgPump;
    const sgStock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.1, 0.24), polymerBlackMat);
    sgStock.position.set(0, -0.02, -0.14);
    sgStock.rotation.x = 0.12;
    sgGroup.add(sgStock);
    this.weaponMeshes.sg = sgGroup;
    this.weaponMeshGroup.add(sgGroup);

    // 3. AX-50
    const rgGroup = new THREE.Group();
    const rgChassis = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.115, 0.56), polymerTanMat);
    rgChassis.position.set(0, 0, 0.18);
    rgGroup.add(rgChassis);
    const rgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.56, 12), steelBarrelMat);
    rgBarrel.rotation.x = Math.PI / 2;
    rgBarrel.position.set(0, 0.025, 0.68);
    rgGroup.add(rgBarrel);
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.042, 0.09), gunmetalMat);
    brake.position.set(0, 0.025, 0.96);
    rgGroup.add(brake);
    const rgScope = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.34, 16), gunmetalMat);
    rgScope.rotation.x = Math.PI / 2;
    rgScope.position.set(0, 0.11, 0.22);
    rgGroup.add(rgScope);
    const rgMag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.15, 0.11), gunmetalMat);
    rgMag.position.set(0, -0.11, 0.22);
    rgGroup.add(rgMag);
    this.weaponMeshes.railgun = rgGroup;
    this.weaponMeshGroup.add(rgGroup);

    // 4. M32A1
    const plGroup = new THREE.Group();
    const plFrame = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.36), gunmetalMat);
    plFrame.position.set(0, 0, 0.12);
    plGroup.add(plFrame);
    const plDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.14, 14), polymerBlackMat);
    plDrum.rotation.x = Math.PI / 2;
    plDrum.position.set(0, 0.0, 0.24);
    plGroup.add(plDrum);
    const plBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.32, 14), steelBarrelMat);
    plBarrel.rotation.x = Math.PI / 2;
    plBarrel.position.set(0, 0.02, 0.48);
    plGroup.add(plBarrel);
    const plStock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.22), polymerTanMat);
    plStock.position.set(0, -0.02, -0.13);
    plGroup.add(plStock);
    this.weaponMeshes.plasma = plGroup;
    this.weaponMeshGroup.add(plGroup);

    // 5. USP-S 消音战术手枪
    const pistolGroup = new THREE.Group();
    const pSlide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.056, 0.22), gunmetalMat);
    pSlide.position.set(0, 0.025, 0.08);
    pistolGroup.add(pSlide);
    const pGrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.12, 0.052), polymerBlackMat);
    pGrip.position.set(0, -0.055, 0.01);
    pGrip.rotation.x = 0.2;
    pistolGroup.add(pGrip);
    const pSupp = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.18, 10), steelBarrelMat);
    pSupp.rotation.x = Math.PI / 2;
    pSupp.position.set(0, 0.028, 0.27);
    pistolGroup.add(pSupp);
    this.weaponMeshes.pistol = pistolGroup;
    this.weaponMeshGroup.add(pistolGroup);

    // 6. UMP-45 战术冲锋枪
    const smgGroup = new THREE.Group();
    const smgRec = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.095, 0.3), gunmetalMat);
    smgRec.position.set(0, 0.005, 0.12);
    smgGroup.add(smgRec);
    const smgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.2, 10), steelBarrelMat);
    smgBarrel.rotation.x = Math.PI / 2;
    smgBarrel.position.set(0, 0.02, 0.35);
    smgGroup.add(smgBarrel);
    const smgMag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.17, 0.048), polymerBlackMat);
    smgMag.position.set(0, -0.11, 0.16);
    smgMag.rotation.x = -0.1;
    smgGroup.add(smgMag);
    const smgStock = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.16), polymerBlackMat);
    smgStock.position.set(0, 0.0, -0.1);
    smgGroup.add(smgStock);
    this.weaponMeshes.smg = smgGroup;
    this.weaponMeshGroup.add(smgGroup);

    // 克隆一份用于背部挂枪槽
    for (const key of ALL_WEAPONS) {
      const clone = this.weaponMeshes[key].clone();
      clone.visible = false;
      this.backMeshes[key] = clone;
      this.backHolsterGroup.add(clone);
    }

    const laserGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 18, 6);
    laserGeo.rotateX(Math.PI / 2);
    laserGeo.translate(0, 0, 9);
    this.laserBeam = new THREE.Mesh(laserGeo, greenLaserMat);
    this.laserBeam.position.set(0.024, 0.055, 0.54);
    this.laserBeam.visible = false;
    this.weaponMeshGroup.add(this.laserBeam);

    this.muzzleSocket.position.set(0, 0.024, 0.78);
    this.ejectionSocket.position.set(0.045, 0.035, 0.16);
    this.weaponMeshGroup.add(this.muzzleSocket);
    this.weaponMeshGroup.add(this.ejectionSocket);
  }

  public switchWeapon(type: WeaponType, instant = false): void {
    if (this.allowedWeapons && !this.allowedWeapons.has(type)) {
      if (!instant) return;
    }
    const target = this.pendingWeapon ?? this.currentWeapon;
    if (!instant && target === type) return;
    if (instant && this.currentWeapon === type && this.weaponMeshes[type].visible) {
      this.syncBackHolster();
      return;
    }

    this.cancelReload();
    this.setLaserVisible(false);

    if (instant) {
      this.applyWeaponSwap(type);
      this.switchPhase = 'none';
      this.switchProgress = 0;
      this.pendingWeapon = null;
      return;
    }

    this.pendingWeapon = type;
    this.switchPhase = 'holster';
    this.switchProgress = 0;
    sound.playAdsCloth();
  }

  public cycleWeapon(dir: number): void {
    const order = this.allowedWeapons ? ALL_WEAPONS.filter((w) => this.allowedWeapons!.has(w)) : WEAPON_ORDER;
    if (order.length <= 1) return;
    const base = this.pendingWeapon ?? this.currentWeapon;
    const idx = Math.max(0, order.indexOf(base));
    const nextIdx = (idx + (dir > 0 ? 1 : -1) + order.length) % order.length;
    this.switchWeapon(order[nextIdx]);
  }

  public quickSwap(): void {
    if (this.lastWeapon && this.lastWeapon !== this.currentWeapon) {
      if (this.allowedWeapons && !this.allowedWeapons.has(this.lastWeapon)) return;
      this.switchWeapon(this.lastWeapon);
    }
  }

  private applyWeaponSwap(type: WeaponType): void {
    if (this.currentWeapon !== type) {
      this.lastWeapon = this.currentWeapon;
    }
    this.currentWeapon = type;
    this.burstShots = 0;

    for (const key of ALL_WEAPONS) {
      this.weaponMeshes[key].visible = key === type;
    }

    if (type === 'railgun') this.muzzleSocket.position.set(0, 0.025, 1.0);
    else if (type === 'sg') this.muzzleSocket.position.set(0, 0.028, 0.75);
    else if (type === 'plasma') this.muzzleSocket.position.set(0, 0.02, 0.66);
    else if (type === 'pistol') this.muzzleSocket.position.set(0, 0.028, 0.36);
    else if (type === 'smg') this.muzzleSocket.position.set(0, 0.02, 0.46);
    else this.muzzleSocket.position.set(0, 0.018, 0.78);

    this.syncBackHolster();
    sound.playReload();
  }

  private syncBackHolster(): void {
    const backType =
      this.lastWeapon !== this.currentWeapon && (!this.allowedWeapons || this.allowedWeapons.has(this.lastWeapon))
        ? this.lastWeapon
        : this.allowedWeapons
          ? null
          : 'railgun';
    for (const key of ALL_WEAPONS) {
      this.backMeshes[key].visible = backType !== null && key === backType && key !== this.currentWeapon;
    }
  }

  public setShowcaseHidden(hidden: boolean): void {
    this.weaponMeshGroup.visible = !hidden;
    this.backHolsterGroup.visible = !hidden;
  }

  public getConfig(): WeaponConfig {
    return this.configs[this.currentWeapon];
  }

  public getAmmo(): { current: number; reserve: number } {
    return this.ammoState[this.currentWeapon];
  }

  public setLaserVisible(visible: boolean): void {
    if (this.laserBeam) {
      this.laserBeam.visible =
        visible && this.switchPhase === 'none' && (this.currentWeapon === 'ar' || this.currentWeapon === 'sg');
    }
  }

  public cancelReload(): void {
    this.isReloading = false;
    this.reloadProgress = 0;
    this.reloadStage = 'none';
    this.shellAccumTimer = 0;
    this.chamberSoundPlayed = false;
  }

  public shoot(
    cameraPos: THREE.Vector3,
    shootDir: THREE.Vector3,
    isAiming: boolean,
    performRaycast: (origin: THREE.Vector3, dir: THREE.Vector3) => ShootRaycastResult,
    movementSpreadBonus = 0,
    stanceOrCrouch: boolean | 'stand' | 'crouch' | 'prone' = false,
    fireRateMultiplier = 1.0
  ): { shot: boolean; hits: Array<ShootRaycastResult & { baseDamage: number }>; recoilPitchKick: number; recoilYawKick: number } {
    if (this.switchPhase !== 'none') {
      return { shot: false, hits: [], recoilPitchKick: 0, recoilYawKick: 0 };
    }

    const config = this.getConfig();
    const ammo = this.getAmmo();

    // 霰弹枪逐发装填中如果有子弹且玩家主动射击，立即打断换弹并开火
    if (this.isReloading) {
      if (config.shellByShell && ammo.current > 0) {
        this.cancelReload();
      } else {
        return { shot: false, hits: [], recoilPitchKick: 0, recoilYawKick: 0 };
      }
    }

    if (this.timeSinceLastShot < 1 / (config.fireRate * fireRateMultiplier)) {
      return { shot: false, hits: [], recoilPitchKick: 0, recoilYawKick: 0 };
    }

    if (ammo.current <= 0) {
      sound.playEmptyMag();
      this.startReload();
      return { shot: false, hits: [], recoilPitchKick: 0, recoilYawKick: 0 };
    }

    ammo.current--;
    this.timeSinceLastShot = 0;
    this.burstShots++;

    sound.playGunshot(config.id);

    this.weaponMeshGroup.updateMatrixWorld(true);
    this.muzzleSocket.getWorldPosition(this.tmpWorldPos);
    this.ejectionSocket.getWorldPosition(this.tmpEjectPos);

    this.projectileSys.spawnMuzzleFlash(this.tmpWorldPos, config.bulletColor);

    this.weaponMeshGroup.getWorldQuaternion(this.tmpWorldQuat);
    const ejectRight = this.tmpRight.set(1, 0.25, -0.15).applyQuaternion(this.tmpWorldQuat).normalize();
    if (config.id !== 'plasma') {
      this.projectileSys.spawnCasing(this.tmpEjectPos, ejectRight, config.id === 'sg' ? 0xdc2626 : 0xeab308);
    }
    if (config.id === 'sg') {
      this.pumpAnim = 1.0;
    }

    const stanceMult =
      stanceOrCrouch === 'prone'
        ? 0.55
        : stanceOrCrouch === 'crouch' || stanceOrCrouch === true
          ? 0.78
          : 1.0;
    const adsMult = isAiming ? 0.48 : 1.0;
    const burstFactor = Math.min(1.45, 0.88 + this.burstShots * 0.06);

    const recoilPitchKick = 0.015 * config.recoilPower * adsMult * stanceMult * burstFactor;
    const horizSign = this.burstShots % 3 === 0 ? -1 : 1;
    const recoilYawKick =
      (horizSign * 0.35 + (Math.random() - 0.5) * 1.1) *
      0.008 *
      config.recoilHoriz *
      config.recoilPower *
      adsMult *
      stanceMult;

    this.recoilKick = Math.min(0.16, 0.065 * config.recoilPower * adsMult);
    this.recoilPitch = Math.min(0.28, 0.13 * config.recoilPower * adsMult);
    this.recoilRoll = (Math.random() - 0.5) * 0.08 * config.recoilPower * adsMult;

    const camRight = this.tmpRight.crossVectors(shootDir, this.worldUp);
    if (camRight.lengthSq() < 1e-5) camRight.set(1, 0, 0);
    else camRight.normalize();
    const camUp = this.tmpUp.crossVectors(camRight, shootDir).normalize();

    const baseSpread = isAiming ? config.adsSpread : config.spread;
    const targetSpread = (baseSpread + movementSpreadBonus * (isAiming ? 0.25 : 1.0)) * stanceMult;
    this.currentSpread = Math.min(0.11, Math.max(targetSpread, this.currentSpread + config.spread * (isAiming ? 0.18 : 0.42)));

    const hitResults: Array<ShootRaycastResult & { baseDamage: number }> = [];

    for (let p = 0; p < config.pelletCount; p++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * this.currentSpread;
      const sx = Math.cos(angle) * r;
      const sy = Math.sin(angle) * r;

      this.tmpPerturbed
        .copy(shootDir)
        .addScaledVector(camRight, sx)
        .addScaledVector(camUp, sy)
        .normalize();

      const hitInfo = performRaycast(cameraPos, this.tmpPerturbed);

      this.projectileSys.spawnTracer(this.tmpWorldPos, hitInfo.hitPoint, config.bulletColor);

      hitResults.push({
        hitPoint: hitInfo.hitPoint,
        normal: hitInfo.normal,
        hitTarget: hitInfo.hitTarget,
        isHeadshot: hitInfo.isHeadshot,
        hitZone: hitInfo.hitZone,
        baseDamage: config.damage,
      });

      if (config.isExplosive) {
        this.projectileSys.spawnPlasmaExplosion(hitInfo.hitPoint, 0xff6b2b, 0xfbbf24);
        sound.playExplosion();
      }
    }

    return { shot: true, hits: hitResults, recoilPitchKick, recoilYawKick };
  }

  public startReload(): void {
    if (this.switchPhase !== 'none') return;
    const config = this.getConfig();
    const ammo = this.getAmmo();
    // 战术+1膛弹上限允许满弹夹多压一发（非逐发霰弹枪）
    const tacticalCap = config.shellByShell ? config.maxAmmo : config.maxAmmo + 1;
    if (this.isReloading || ammo.current >= tacticalCap || ammo.reserve <= 0) return;
    if (ammo.current === config.maxAmmo && !config.shellByShell) {
      // 允许从满弹再压入 +1 膛弹? 仅在未满 maxAmmo 时换弹更自然
      return;
    }

    this.isReloading = true;
    this.reloadProgress = 0;
    this.shellAccumTimer = 0;
    this.chamberSoundPlayed = false;
    this.isTacticalReload = ammo.current > 0;
    this.reloadStage = config.shellByShell ? 'insert' : 'eject';
    this.activeReloadDuration = this.isTacticalReload ? config.tacticalReloadTime : config.reloadTime;
    sound.playReload();
  }

  /**
   * 技能即时战术补弹（如女武神瞬身充能触发）
   */
  public instantTacticalTopUp(): void {
    const cfg = this.getConfig();
    const ammo = this.getAmmo();
    const needed = Math.max(0, cfg.maxAmmo - ammo.current);
    const actual = Math.min(needed, ammo.reserve);
    ammo.current += actual;
    ammo.reserve -= actual;
    this.cancelReload();
  }

  public replenishAmmo(type?: WeaponType): void {
    const types: WeaponType[] = type ? [type] : ['ar', 'sg', 'railgun', 'plasma'];
    types.forEach((t) => {
      const cfg = this.configs[t];
      this.ammoState[t].reserve = Math.min(cfg.reserveAmmo * 2, this.ammoState[t].reserve + cfg.maxAmmo * 2);
    });
  }

  public update(delta: number): void {
    this.timeSinceLastShot += delta;
    if (this.timeSinceLastShot > 0.28) {
      this.burstShots = 0;
    }

    // 1. 武器切换收枪/拔枪过渡推进
    if (this.switchPhase === 'holster') {
      this.switchProgress += delta / this.holsterDuration;
      if (this.switchProgress >= 1.0) {
        if (this.pendingWeapon) {
          this.applyWeaponSwap(this.pendingWeapon);
          this.pendingWeapon = null;
        }
        this.switchPhase = 'draw';
        this.switchProgress = 0;
      }
    } else if (this.switchPhase === 'draw') {
      this.switchProgress += delta / this.drawDuration;
      if (this.switchProgress >= 1.0) {
        this.switchPhase = 'none';
        this.switchProgress = 0;
      }
    }

    // 2. 枪身弹簧阻尼回正
    const decay = 1 - Math.exp(-16 * delta);
    this.recoilKick = THREE.MathUtils.lerp(this.recoilKick, 0, decay);
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, 1 - Math.exp(-14 * delta));
    this.recoilRoll = THREE.MathUtils.lerp(this.recoilRoll, 0, decay);
    this.currentSpread = THREE.MathUtils.lerp(this.currentSpread, this.getConfig().spread, 1 - Math.exp(-9 * delta));

    if (this.pumpAnim > 0 && this.sgPumpMesh) {
      this.pumpAnim = Math.max(0, this.pumpAnim - delta * 3.8);
      const slide = Math.sin(this.pumpAnim * Math.PI) * 0.085;
      this.sgPumpMesh.position.z = 0.42 - slide;
    }

    // 3. 分阶段换弹动画与弹药注入
    if (this.isReloading) {
      const config = this.getConfig();
      const ammo = this.getAmmo();

      if (config.shellByShell) {
        // M870 逐发装填循环
        this.shellAccumTimer += delta;
        const shellsNeeded = Math.min(config.maxAmmo - ammo.current, ammo.reserve);
        const totalShellTime = Math.max(0.25, shellsNeeded * this.shellInterval);
        this.reloadProgress = Math.min(1.0, (this.reloadProgress * totalShellTime + delta) / totalShellTime);
        this.reloadStage = 'insert';

        if (this.shellAccumTimer >= this.shellInterval) {
          this.shellAccumTimer -= this.shellInterval;
          if (ammo.current < config.maxAmmo && ammo.reserve > 0) {
            ammo.current++;
            ammo.reserve--;
            sound.playAdsCloth();
          }
          if (ammo.current >= config.maxAmmo || ammo.reserve <= 0) {
            this.cancelReload();
            sound.playReload();
          }
        }
      } else {
        this.reloadProgress += delta / Math.max(0.4, this.activeReloadDuration);
        if (this.reloadProgress < 0.34) {
          this.reloadStage = 'eject';
        } else if (this.reloadProgress < 0.74 || this.isTacticalReload) {
          this.reloadStage = 'insert';
        } else {
          this.reloadStage = 'chamber';
          if (!this.chamberSoundPlayed) {
            this.chamberSoundPlayed = true;
            sound.playAdsCloth();
          }
        }

        if (this.reloadProgress >= 1.0) {
          const targetCap = this.isTacticalReload ? config.maxAmmo + 1 : config.maxAmmo;
          const needed = Math.max(0, targetCap - ammo.current);
          const actual = Math.min(needed, ammo.reserve);
          ammo.current += actual;
          ammo.reserve -= actual;
          this.cancelReload();
        }
      }
    }

    // 4. 枪械局部偏移与倾角 (切换下沉 / 换弹侧倾)
    let switchDropY = 0;
    let switchPitch = 0;
    if (this.switchPhase === 'holster') {
      const p = Math.min(1, this.switchProgress);
      switchDropY = -p * 0.22;
      switchPitch = p * 0.55;
    } else if (this.switchPhase === 'draw') {
      const p = 1 - Math.min(1, this.switchProgress);
      switchDropY = -p * 0.22;
      switchPitch = p * 0.45;
    }

    const reloadTilt = this.isReloading ? Math.sin(Math.min(1, this.reloadProgress) * Math.PI) * 0.48 : 0;

    this.weaponMeshGroup.position.set(0, switchDropY, -this.recoilKick);
    this.weaponMeshGroup.rotation.x = this.recoilPitch - reloadTilt * 0.32 + switchPitch;
    this.weaponMeshGroup.rotation.z = this.recoilRoll + reloadTilt;
  }
}
