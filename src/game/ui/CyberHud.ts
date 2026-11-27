import * as THREE from 'three';
import { WeaponManager } from '../combat/Weapons';
import { WaveManager } from '../combat/WaveManager';
import { EnemyManager } from '../entities/Enemies';
import { OverclockCard } from '../combat/DropSystem';
import { SkillHudSnapshot } from '../combat/SkillSystem';
import { sound } from '../audio/SoundEngine';
import type { BombDefusalMap } from '../pvp/BombDefusalMap';
import type { PvpMatchSnapshot } from '../pvp/PvpTypes';

interface ThreatPoolItem {
  el: HTMLElement;
  arrow: HTMLElement;
  diamond: HTMLElement;
  dist: HTMLElement;
  hpBar: HTMLElement;
  hpFill: HTMLElement;
  isOffscreen: boolean;
  isBoss: boolean;
}

export class CyberHud {
  private radarCanvas: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D;

  private hpFill: HTMLElement;
  private hpText: HTMLElement;
  private shieldFill: HTMLElement;
  private shieldText: HTMLElement;
  private levelBadge: HTMLElement;
  private expFill: HTMLElement;
  private expText: HTMLElement;

  private weaponName: HTMLElement;
  private ammoCount: HTMLElement;
  private reloadIndicator: HTMLElement;
  private waveBanner: HTMLElement;
  private waveTitle: HTMLElement;
  private waveSub: HTMLElement;
  private bossBarWrapper: HTMLElement;
  private bossFill: HTMLElement;
  private bossHpText: HTMLElement;
  private comboCount: HTMLElement;
  private comboRank: HTMLElement;
  private comboWrapper: HTMLElement;
  private bulletTimeBadge: HTMLElement;
  private empKeyBadge: HTMLElement;
  private cryoKeyBadge: HTMLElement | null = null;
  private creditsText: HTMLElement;

  // 全息开镜瞄具
  private adsScope: HTMLElement | null = null;
  private adsRange: HTMLElement | null = null;

  // 击杀横幅
  private killBanner: HTMLElement | null = null;
  private kbTitle: HTMLElement | null = null;
  private kbSub: HTMLElement | null = null;
  private killBannerTimer: number | null = null;

  // 超频升级卡牌弹窗
  private overclockModal: HTMLElement | null = null;
  private ocCardsGrid: HTMLElement | null = null;
  public isOverclockOpen = false;

  // 3D 战术态势感知视口指示器 (零 innerHTML 纯 GPU 合成)
  private threatHudEl: HTMLElement | null = null;
  private threatPool: ThreatPoolItem[] = [];
  private tmpThreatVec = new THREE.Vector3();
  private readonly tmpPlayerEye = new THREE.Vector3();
  private readonly tmpEnemyEye = new THREE.Vector3();
  private cachedRadarCovers: { x: number; z: number }[] | null = null;

  // 左上角常驻任务看板 (不被 Boss 血条遮挡)
  private missionWaveBadge: HTMLElement | null = null;
  private missionTargetDesc: HTMLElement | null = null;
  private missionProgressFill: HTMLElement | null = null;
  private enemyRemainCount: HTMLElement | null = null;
  private objCheck1: HTMLElement | null = null;
  private objCheck2: HTMLElement | null = null;

  // 全屏战术大地图系统 (M 键)
  private bigMapModal: HTMLElement | null = null;
  private bigMapCanvas: HTMLCanvasElement | null = null;
  private bigMapCtx: CanvasRenderingContext2D | null = null;
  public isBigMapOpen = false;

  // 顶部 MW 战术航向罗盘 & 动态受击来袭方向弧
  private compassCanvas: HTMLCanvasElement | null = null;
  private compassCtx: CanvasRenderingContext2D | null = null;
  private lastCompassYaw = 999;

  private dmgRingEl: HTMLElement | null = null;
  private dmgArcEl: HTMLElement | null = null;
  private dmgIndTimer = 0;

  // DOM 脏值缓存，消除 60FPS 重复 innerHTML 重排
  private lastAmmoKey = '';
  private lastWeaponNameStr = '';
  private lastWaveKey = '';
  private reloadRingSvg: HTMLElement | null = null;
  private reloadArcCircle: SVGCircleElement | null = null;
  private betaEnergyFill: HTMLElement | null = null;
  private betaEnergyText: HTMLElement | null = null;
  private lastSkillKey = '';
  private stealthStatusEl: HTMLElement | null = null;
  private traversalPromptEl: HTMLElement | null = null;
  private stancePillEl: HTMLElement | null = null;
  private lastTacticalKey = '';

  public combo = 0;
  private comboTimer = 0;
  public score = 0;
  public credits = 0;
  private hudMode: 'wave' | 'pvp' = 'wave';

  constructor() {
    this.radarCanvas = document.getElementById('radar-canvas') as HTMLCanvasElement;
    this.radarCtx = this.radarCanvas.getContext('2d')!;

    this.hpFill = document.getElementById('hp-fill')!;
    this.hpText = document.getElementById('hp-text')!;
    this.shieldFill = document.getElementById('shield-fill')!;
    this.shieldText = document.getElementById('shield-text')!;

    this.levelBadge = document.getElementById('level-badge')!;
    this.expFill = document.getElementById('exp-fill')!;
    this.expText = document.getElementById('exp-text')!;

    this.weaponName = document.getElementById('weapon-name')!;
    this.ammoCount = document.getElementById('ammo-count')!;
    this.reloadIndicator = document.getElementById('reload-indicator')!;
    this.waveBanner = document.getElementById('wave-banner')!;
    this.waveTitle = document.getElementById('wave-title')!;
    this.waveSub = document.getElementById('wave-sub')!;
    this.bossBarWrapper = document.getElementById('boss-hud')!;
    this.bossFill = document.getElementById('boss-fill')!;
    this.bossHpText = document.getElementById('boss-hp-text')!;
    this.comboCount = document.getElementById('combo-count')!;
    this.comboRank = document.getElementById('combo-rank')!;
    this.comboWrapper = document.getElementById('combo-wrapper')!;
    this.bulletTimeBadge = document.getElementById('bullet-time-badge')!;
    this.empKeyBadge = document.getElementById('emp-key-badge') as HTMLElement;
    this.cryoKeyBadge = document.getElementById('cryo-key-badge');
    this.creditsText = document.getElementById('credits-val')!;
    this.reloadRingSvg = document.getElementById('crosshair-reload-ring');
    this.reloadArcCircle = document.getElementById('reload-arc-circle') as unknown as SVGCircleElement;
    this.betaEnergyFill = document.getElementById('beta-energy-fill');
    this.betaEnergyText = document.getElementById('beta-energy-text');
    this.stealthStatusEl = document.getElementById('stealth-status');
    this.traversalPromptEl = document.getElementById('traversal-prompt');
    this.stancePillEl = document.getElementById('stance-pill');

    this.adsScope = document.getElementById('ads-scope');
    this.adsRange = document.getElementById('ads-range');

    this.killBanner = document.getElementById('kill-banner');
    this.kbTitle = document.getElementById('kb-title');
    this.kbSub = document.getElementById('kb-sub');

    this.overclockModal = document.getElementById('overclock-modal');
    this.ocCardsGrid = document.getElementById('oc-cards-grid');

    // 绑定 3D 态势感知指示器与任务看板
    this.threatHudEl = document.getElementById('threat-hud');
    this.missionWaveBadge = document.getElementById('mission-wave-badge');
    this.missionTargetDesc = document.getElementById('mission-target-desc');
    this.missionProgressFill = document.getElementById('mission-progress-fill');
    this.enemyRemainCount = document.getElementById('enemy-remain-count');
    this.objCheck1 = document.getElementById('obj-check-1');
    this.objCheck2 = document.getElementById('obj-check-2');

    // 绑定顶部战术罗盘与受击方向指示弧
    this.compassCanvas = document.getElementById('compass-canvas') as HTMLCanvasElement;
    if (this.compassCanvas) {
      this.compassCtx = this.compassCanvas.getContext('2d');
    }
    this.dmgRingEl = document.getElementById('damage-indicator-ring');
    this.dmgArcEl = document.getElementById('damage-indicator-arc');

    // 绑定战术大地图
    this.bigMapModal = document.getElementById('tactical-map-modal');
    this.bigMapCanvas = document.getElementById('big-map-canvas') as HTMLCanvasElement;
    if (this.bigMapCanvas) {
      this.bigMapCtx = this.bigMapCanvas.getContext('2d');
    }
    if (this.bigMapModal) {
      this.bigMapModal.addEventListener('click', (e) => {
        if (e.target === this.bigMapModal) {
          this.toggleBigMap(false);
          try {
            const p = document.body.requestPointerLock() as unknown as Promise<void>;
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {}
        }
      });
    }
  }

  public toggleBigMap(forceState?: boolean): boolean {
    if (!this.bigMapModal) return false;
    this.isBigMapOpen = forceState !== undefined ? forceState : !this.isBigMapOpen;
    this.bigMapModal.style.display = this.isBigMapOpen ? 'flex' : 'none';
    if (this.isBigMapOpen) {
      sound.playSlide();
    }
    return this.isBigMapOpen;
  }

  private syncSkillCard(
    cardId: string,
    maskId: string,
    cdId: string,
    cd: number,
    maxCd: number,
    hasEnergy: boolean,
    isActive: boolean
  ): void {
    const card = document.getElementById(cardId);
    const mask = document.getElementById(maskId);
    const cdEl = document.getElementById(cdId);
    if (!card || !mask || !cdEl) return;

    const ready = cd <= 0 && hasEnergy;
    card.classList.toggle('ready', ready);
    card.classList.toggle('active', isActive);
    card.classList.toggle('no-energy', cd <= 0 && !hasEnergy);

    const pct = cd > 0 ? Math.min(100, (cd / Math.max(0.1, maxCd)) * 100) : 0;
    mask.style.height = `${pct}%`;
    cdEl.textContent = isActive ? 'ACTIVE' : cd > 0 ? `${cd.toFixed(1)}s` : hasEnergy ? 'READY' : 'LOW E';
  }

  public addCredits(amount: number): void {
    this.credits += amount;
    if (this.creditsText) {
      this.creditsText.textContent = `${this.credits}`;
    }
  }

  public reset(): void {
    this.combo = 0;
    this.comboTimer = 0;
    this.score = 0;
    this.credits = 0;
    this.addCredits(0);
    this.updateExp(1, 0, 100);
    this.comboCount.textContent = 'x0';
    this.comboRank.textContent = 'B';
    this.comboRank.style.color = '#22c55e';
    this.comboWrapper.style.opacity = '0';
    this.lastWaveKey = '';
    this.lastAmmoKey = '';
    this.lastWeaponNameStr = '';
    this.lastSkillKey = '';
    this.lastTacticalKey = '';
    this.dmgIndTimer = 0;
    if (this.dmgRingEl) this.dmgRingEl.style.opacity = '0';
    const hurtOverlay = document.getElementById('hurt-overlay');
    if (hurtOverlay) hurtOverlay.style.opacity = '0';
    this.hideOverclockModal();
    this.toggleBigMap(false);
    this.setAiming(false);
  }

  public updateExp(level: number, currentExp: number, maxExp: number): void {
    if (this.levelBadge) this.levelBadge.textContent = `LV. ${level}`;
    if (this.expText) this.expText.textContent = `EXP ${currentExp} / ${maxExp}`;
    if (this.expFill) {
      const pct = Math.max(0, Math.min(100, (currentExp / maxExp) * 100));
      this.expFill.style.width = `${pct}%`;
    }
  }

  public setAiming(isAiming: boolean, targetRange = 36.5, isSniper = false): void {
    if (!this.adsScope) return;
    this.adsScope.style.display = isAiming ? 'block' : 'none';
    if (isAiming) {
      this.adsScope.classList.toggle('sniper-mode', isSniper);
      if (this.adsRange) {
        this.adsRange.textContent = `${targetRange.toFixed(1)}m`;
      }
    }
  }

  public showKillBanner(title: string, sub: string, isHeadshot = false): void {
    if (!this.killBanner || !this.kbTitle || !this.kbSub) return;

    if (this.killBannerTimer !== null) {
      clearTimeout(this.killBannerTimer);
    }

    this.kbTitle.textContent = title;
    this.kbSub.textContent = sub;

    if (isHeadshot) {
      this.kbTitle.style.color = '#ef4444';
      this.kbTitle.style.borderColor = '#ef4444';
      this.kbTitle.style.textShadow = '0 0 16px #ef4444, 0 0 32px rgba(239, 68, 68, 0.9)';
    } else {
      this.kbTitle.style.color = '#38bdf8';
      this.kbTitle.style.borderColor = '#38bdf8';
      this.kbTitle.style.textShadow = '0 0 14px #06b6d4, 0 0 28px rgba(6, 182, 212, 0.8)';
    }

    this.killBanner.classList.add('kill-banner-show');

    this.killBannerTimer = window.setTimeout(() => {
      if (this.killBanner) {
        this.killBanner.classList.remove('kill-banner-show');
      }
      this.killBannerTimer = null;
    }, 1800);
  }

  public showOverclockModal(cards: OverclockCard[], onSelect: (cardId: string) => void): void {
    if (!this.overclockModal || !this.ocCardsGrid) return;
    this.isOverclockOpen = true;
    this.overclockModal.style.display = 'flex';
    this.ocCardsGrid.innerHTML = '';

    sound.playUpgrade();

    cards.forEach((card, idx) => {
      const cardEl = document.createElement('div');
      cardEl.className = `oc-card ${card.tier === 'legendary' ? 'oc-card-legendary' : ''}`;
      cardEl.innerHTML = `
        <div class="oc-card-key">[${idx + 1}]</div>
        <div class="oc-card-icon">${card.icon}</div>
        <div class="oc-card-name">${card.name}</div>
        <div class="oc-card-sub">${card.nameEn} · ${card.tier.toUpperCase()}</div>
        <div class="oc-card-desc">${card.desc}</div>
        <button class="oc-card-btn">植入协议 [${idx + 1}]</button>
      `;

      cardEl.addEventListener('click', () => {
        this.hideOverclockModal();
        onSelect(card.id);
      });

      this.ocCardsGrid!.appendChild(cardEl);
    });
  }

  public hideOverclockModal(): void {
    if (this.overclockModal) {
      this.overclockModal.style.display = 'none';
    }
    this.isOverclockOpen = false;
  }

  public setMode(mode: 'wave' | 'pvp'): void {
    this.hudMode = mode;
    this.cachedRadarCovers = null;
    this.lastWeaponNameStr = '';
    this.lastAmmoKey = '';
    this.lastTacticalKey = '';

    const isWave = mode === 'wave';
    const toggle = (sel: string, show: boolean) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (el) el.style.display = show ? '' : 'none';
    };

    toggle('#mission-tracker', isWave);
    toggle('#skill-bar', isWave);
    toggle('#combo-wrapper', isWave);
    toggle('.exp-unit', isWave);
    toggle('.credits-box', isWave);
    toggle('#stealth-status', isWave);
    if (!isWave && this.bossBarWrapper) this.bossBarWrapper.style.display = 'none';
    if (!isWave && this.threatHudEl) {
      for (const item of this.threatPool) item.el.style.display = 'none';
    }

    const shieldTag = document.querySelector('.tag-shield');
    if (shieldTag) shieldTag.textContent = isWave ? 'SHIELD' : 'ARMOR';

    const s1 = document.getElementById('slot-1');
    const s2 = document.getElementById('slot-2');
    const s3 = document.getElementById('slot-3');
    const s4 = document.getElementById('slot-4');
    const tacticalActions = document.querySelector('.tactical-actions');
    if (isWave) {
      if (s1) s1.innerHTML = '<span class="num">1</span> M4A1步枪';
      if (s2) s2.innerHTML = '<span class="num">2</span> M870霰弹';
      if (s3) s3.innerHTML = '<span class="num">3</span> AX-50狙击';
      if (s4) {
        s4.style.display = '';
        s4.innerHTML = '<span class="num">4</span> M32A1榴弹';
      }
      if (tacticalActions) {
        tacticalActions.innerHTML = [
          '<div class="action-key"><span class="key">TAB/滚轮</span> 切枪</div>',
          '<div class="action-key"><span class="key">R</span> 换弹</div>',
          '<div class="action-key"><span class="key">C</span> 蹲/滑铲</div>',
          '<div class="action-key"><span class="key">Z</span> 卧倒</div>',
          '<div class="action-key"><span class="key">SPACE</span> 跳/翻越/攀爬</div>',
          '<div class="action-key"><span class="key">V</span> 一/三人称</div>',
          '<div class="action-key"><span class="key">M/B/F</span> 地图/商城/环视</div>',
          '<div class="action-key"><span class="key">K/L/P/U</span> 黑丝/背光/模型</div>',
        ].join('');
      }
    } else {
      if (s1) s1.innerHTML = '<span class="num">1</span> 主武器';
      if (s2) s2.innerHTML = '<span class="num">2</span> 战术手枪';
      if (s3) s3.innerHTML = '<span class="num">Q</span> 快速切枪';
      if (s4) s4.style.display = 'none';
      if (tacticalActions) {
        tacticalActions.innerHTML = [
          '<div class="action-key"><span class="key">1/2/Q</span> 切枪</div>',
          '<div class="action-key"><span class="key">B</span> 买枪</div>',
          '<div class="action-key"><span class="key">E</span> 装/拆C4</div>',
          '<div class="action-key"><span class="key">4/5/6</span> 烟/闪/雷</div>',
          '<div class="action-key"><span class="key">TAB</span> 记分板</div>',
          '<div class="action-key"><span class="key">R</span> 换弹</div>',
          '<div class="action-key"><span class="key">C/Z</span> 蹲/卧</div>',
          '<div class="action-key"><span class="key">M/V</span> 地图/视角</div>',
        ].join('');
      }
    }
  }

  public addCombo(damage: number): void {
    this.combo++;
    this.comboTimer = 3.5;
    this.score += damage * Math.max(1, Math.floor(this.combo / 5));

    this.comboCount.textContent = `x${this.combo}`;
    this.comboWrapper.style.transform = 'scale(1.25)';
    setTimeout(() => {
      this.comboWrapper.style.transform = 'scale(1.0)';
    }, 120);

    if (this.combo >= 30) {
      this.comboRank.textContent = 'SSS';
      this.comboRank.style.color = '#f59e0b';
    } else if (this.combo >= 20) {
      this.comboRank.textContent = 'SS';
      this.comboRank.style.color = '#ec4899';
    } else if (this.combo >= 12) {
      this.comboRank.textContent = 'S';
      this.comboRank.style.color = '#a855f7';
    } else if (this.combo >= 6) {
      this.comboRank.textContent = 'A';
      this.comboRank.style.color = '#38bdf8';
    } else {
      this.comboRank.textContent = 'B';
      this.comboRank.style.color = '#22c55e';
    }
  }

  public update(
    delta: number,
    hp: number,
    maxHp: number,
    shield: number,
    maxShield: number,
    weaponMgr: WeaponManager,
    waveMgr: WaveManager,
    enemyMgr: EnemyManager,
    playerPos: THREE.Vector3,
    playerYaw: number,
    isBulletTime: boolean,
    empCooldown: number,
    cryoCooldown = 0,
    camera?: THREE.Camera,
    arena?: any,
    skills?: SkillHudSnapshot,
    tactical?: {
      stance: 'stand' | 'crouch' | 'prone';
      concealment: number;
      traversalHint: 'none' | 'vault' | 'mantle';
      stealthState: 'hidden' | 'searching' | 'combat';
      viewMode: 'tps' | 'fps';
    }
  ): void {
    const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    const shieldPct = Math.max(0, Math.min(100, (shield / maxShield) * 100));
    this.hpFill.style.width = `${hpPct}%`;
    this.hpText.textContent = `${Math.ceil(hp)} / ${maxHp}`;
    this.shieldFill.style.width = `${shieldPct}%`;
    this.shieldText.textContent = `${Math.ceil(shield)} / ${maxShield}`;

    const hurtOverlay = document.getElementById('hurt-overlay');
    if (hurtOverlay) {
      if (hp <= 30) {
        hurtOverlay.style.opacity = `${0.3 + Math.sin(Date.now() * 0.008) * 0.25}`;
      } else {
        hurtOverlay.style.opacity = '0';
      }
    }

    const cfg = weaponMgr.getConfig();
    const ammo = weaponMgr.getAmmo();
    if (this.lastWeaponNameStr !== cfg.name || this.hudMode === 'pvp') {
      this.lastWeaponNameStr = cfg.name;
      this.weaponName.textContent = cfg.name;
      if (this.hudMode === 'pvp') {
        const s1 = document.getElementById('slot-1');
        const s2 = document.getElementById('slot-2');
        const isPistol = weaponMgr.currentWeapon === 'pistol';
        if (s1) s1.classList.toggle('active', !isPistol);
        if (s2) s2.classList.toggle('active', isPistol);
      } else {
        const wTypes = ['ar', 'sg', 'railgun', 'plasma'];
        for (let idx = 0; idx < 4; idx++) {
          const el = document.getElementById(`slot-${idx + 1}`);
          if (el) el.classList.toggle('active', weaponMgr.currentWeapon === wTypes[idx]);
        }
      }
    }

    const ammoKey = `${ammo.current}/${ammo.reserve}`;
    if (this.lastAmmoKey !== ammoKey) {
      this.lastAmmoKey = ammoKey;
      this.ammoCount.innerHTML = `<span class="current-ammo">${ammo.current}</span> / <span class="reserve-ammo">${ammo.reserve}</span>`;
    }

    if (weaponMgr.isReloading) {
      const stageLabel =
        weaponMgr.reloadStage === 'eject'
          ? '卸除空弹匣'
          : weaponMgr.reloadStage === 'chamber'
            ? '推弹上膛'
            : cfg.shellByShell
              ? '逐发装填中'
              : weaponMgr.isTacticalReload
                ? '战术装填中'
                : '装入新弹匣';
      this.reloadIndicator.style.display = 'block';
      this.reloadIndicator.style.opacity = '1';
      this.reloadIndicator.textContent = `${stageLabel} (${Math.floor(weaponMgr.reloadProgress * 100)}%)`;

      if (this.reloadRingSvg && this.reloadArcCircle) {
        this.reloadRingSvg.style.display = 'block';
        const circumference = 2 * Math.PI * 20;
        const offset = circumference * (1 - Math.min(1, Math.max(0, weaponMgr.reloadProgress)));
        this.reloadArcCircle.style.strokeDasharray = `${circumference.toFixed(1)}`;
        this.reloadArcCircle.style.strokeDashoffset = `${offset.toFixed(1)}`;
      }
    } else if (weaponMgr.switchPhase !== 'none') {
      this.reloadIndicator.style.display = 'block';
      this.reloadIndicator.style.opacity = '1';
      this.reloadIndicator.textContent = weaponMgr.switchPhase === 'holster' ? '收枪切换中...' : '拔枪就绪中...';
      if (this.reloadRingSvg) this.reloadRingSvg.style.display = 'none';
    } else {
      if (this.reloadIndicator.style.opacity !== '0') {
        this.reloadIndicator.style.opacity = '0';
        this.reloadIndicator.style.display = 'none';
      }
      if (this.reloadRingSvg && this.reloadRingSvg.style.display !== 'none') {
        this.reloadRingSvg.style.display = 'none';
      }
    }

    // 计数统计 (0 数组筛选 GC)
    let activeEnemies = 0;
    for (let i = 0; i < enemyMgr.enemies.length; i++) {
      if (!enemyMgr.enemies[i].isDead) activeEnemies++;
    }
    const bossAlive = !!(waveMgr.boss && waveMgr.boss.isAlive);
    const totalAlive = activeEnemies + (bossAlive ? 1 : 0);

    const waveKey = `${waveMgr.waveState}_${waveMgr.currentWave}_${Math.ceil(waveMgr.intermissionTimer)}_${totalAlive}`;
    if (this.lastWaveKey !== waveKey) {
      this.lastWaveKey = waveKey;
      if (this.missionWaveBadge && this.missionTargetDesc) {
        if (waveMgr.isIntermission) {
          this.missionWaveBadge.textContent = `第 ${waveMgr.currentWave + 1} / ${waveMgr.maxWaves} 波次 · 准备中`;
          this.missionTargetDesc.textContent = `倒计时 ${Math.ceil(waveMgr.intermissionTimer)} 秒 · [B] 随身商城 / [M] 大地图`;
        } else if (waveMgr.isBossWave) {
          this.missionWaveBadge.textContent = `第 ${waveMgr.currentWave} / ${waveMgr.maxWaves} 波次 · ⚠ 领主降临 ⚠`;
          this.missionTargetDesc.textContent = `集火击溃重装防爆机枪首领（瞄准面罩/背部弹箱弱点）`;
        } else {
          this.missionWaveBadge.textContent = `第 ${waveMgr.currentWave} / ${waveMgr.maxWaves} 波次 · 作战中`;
          this.missionTargetDesc.textContent = `清剿前哨据点敌军突击小队与防爆盾卫`;
        }
      }
      if (this.enemyRemainCount) {
        this.enemyRemainCount.textContent = `${totalAlive} / ${waveMgr.totalEnemiesInWave}`;
      }
      if (this.missionProgressFill) {
        const remaining = totalAlive + waveMgr.enemiesRemainingToSpawn;
        const killed = Math.max(0, waveMgr.totalEnemiesInWave - remaining);
        const pct = waveMgr.totalEnemiesInWave > 0 ? (killed / waveMgr.totalEnemiesInWave) * 100 : 0;
        this.missionProgressFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
      }
      if (this.objCheck1) {
        const allDead = activeEnemies === 0 && waveMgr.enemiesRemainingToSpawn === 0 && !bossAlive;
        this.objCheck1.textContent = allDead ? '✓' : '◻';
        this.objCheck1.style.color = allDead ? '#22c55e' : '#ef4444';
      }
    }

    // Boss 状态栏
    if (bossAlive && waveMgr.boss) {
      this.bossBarWrapper.style.display = 'flex';
      const bPct = Math.max(0, Math.min(100, (waveMgr.boss.hp / waveMgr.boss.maxHp) * 100));
      this.bossFill.style.width = `${bPct}%`;
      this.bossHpText.textContent = `[阶段 ${waveMgr.boss.phase}/3] 重装防爆首领: ${Math.ceil(waveMgr.boss.hp)} / ${waveMgr.boss.maxHp}`;
    } else {
      this.bossBarWrapper.style.display = 'none';
    }

    this.bulletTimeBadge.style.display = isBulletTime ? 'block' : 'none';

    const betaEnergy = skills ? skills.betaEnergy : 100;
    const maxBeta = skills ? skills.maxBetaEnergy : 100;
    const qCd = skills ? skills.empCooldown : empCooldown;
    const qMax = skills ? skills.empMaxCooldown : 9;
    const gCd = skills ? skills.cryoCooldown : cryoCooldown;
    const gMax = skills ? skills.cryoMaxCooldown : 6;
    const tCd = skills ? skills.blinkCooldown : 0;
    const tMax = skills ? skills.blinkMaxCooldown : 8;

    const skillKey = `${Math.round(betaEnergy)}_${qCd.toFixed(1)}_${gCd.toFixed(1)}_${tCd.toFixed(1)}_${isBulletTime}`;
    if (this.lastSkillKey !== skillKey) {
      this.lastSkillKey = skillKey;
      if (this.betaEnergyFill) {
        this.betaEnergyFill.style.width = `${Math.max(0, Math.min(100, (betaEnergy / maxBeta) * 100))}%`;
      }
      if (this.betaEnergyText) {
        this.betaEnergyText.textContent = `${Math.floor(betaEnergy)}`;
      }
      this.syncSkillCard('skill-q', 'skill-q-mask', 'skill-q-cd', qCd, qMax, betaEnergy >= 20, false);
      this.syncSkillCard('skill-g', 'skill-g-mask', 'skill-g-cd', gCd, gMax, betaEnergy >= 15, false);
      this.syncSkillCard('skill-e', 'skill-e-mask', 'skill-e-cd', 0, 1, betaEnergy >= 15 || isBulletTime, isBulletTime);
      this.syncSkillCard('skill-t', 'skill-t-mask', 'skill-t-cd', tCd, tMax, betaEnergy >= 25, false);
    }

    // 受击方向指示弧衰减
    if (this.dmgIndTimer > 0 && this.dmgRingEl) {
      this.dmgIndTimer = Math.max(0, this.dmgIndTimer - delta);
      this.dmgRingEl.style.opacity = `${Math.min(1, this.dmgIndTimer * 1.6).toFixed(2)}`;
    }

    // 连击计时器衰减
    if (this.comboTimer > 0) {
      this.comboTimer -= delta;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.comboCount.textContent = 'x0';
        this.comboRank.textContent = 'B';
        this.comboRank.style.color = '#22c55e';
      }
    }

    // 战术姿态 / 隐蔽状态 / 翻越攀爬提示更新 (脏值跳过防重排)
    if (tactical) {
      const concealed = tactical.concealment >= 0.2;
      const tKey = `${tactical.stealthState}_${tactical.traversalHint}_${tactical.stance}_${concealed}_${tactical.viewMode}`;
      if (this.lastTacticalKey !== tKey) {
        this.lastTacticalKey = tKey;
        if (this.stealthStatusEl) {
          this.stealthStatusEl.className = `stealth-${tactical.stealthState}`;
          this.stealthStatusEl.textContent =
            tactical.stealthState === 'combat'
              ? '已暴露 · 敌军交火锁定'
              : tactical.stealthState === 'searching'
                ? '警戒 · 敌军正在搜寻'
                : concealed
                  ? '掩蔽 · 隐匿身形中'
                  : '隐蔽 · 未被发现';
        }
        if (this.traversalPromptEl) {
          if (tactical.traversalHint === 'vault') {
            this.traversalPromptEl.style.display = 'block';
            this.traversalPromptEl.textContent = '[SPACE] 翻越障碍物';
          } else if (tactical.traversalHint === 'mantle') {
            this.traversalPromptEl.style.display = 'block';
            this.traversalPromptEl.textContent = '[SPACE] 抓边攀爬上台';
          } else {
            this.traversalPromptEl.style.display = 'none';
          }
        }
        if (this.stancePillEl) {
          const stLabel = tactical.stance === 'prone' ? '卧倒' : tactical.stance === 'crouch' ? '蹲伏' : '站立';
          const viewLabel = tactical.viewMode === 'fps' ? '第一人称' : '第三人称';
          const concealSuffix = concealed ? ' · 草丛/掩体隐蔽' : '';
          this.stancePillEl.textContent = `姿态: ${stLabel} · 视角: ${viewLabel}${concealSuffix}`;
          this.stancePillEl.classList.toggle('concealed', concealed);
        }
      }
    }

    // 绘制 3D 态势感知视口敌人标记与边缘预警
    this.renderThreatIndicators(enemyMgr, waveMgr, playerPos, camera, arena);

    // 绘制顶部 MW 战术航向罗盘条
    this.renderCompass(playerYaw);

    // 绘制 360° 赛博雷达
    this.renderRadar(enemyMgr, playerPos, playerYaw, waveMgr, arena);

    // 绘制全屏战术大地图 (按 M 键展开时)
    if (this.isBigMapOpen) {
      this.renderBigMap(enemyMgr, waveMgr, playerPos, playerYaw, arena);
    }
  }

  /**
   * 3D 态势感知视口指示器 (零 innerHTML 纯 GPU transform 合成，消除 60FPS 页面重排卡顿)
   * 视野内：显示 3D 红色菱形标记、距离与微型血条
   * 视野外：在屏幕边缘绘制高亮红色预警箭头与距离
   */
  private renderThreatIndicators(
    enemyMgr: EnemyManager,
    waveMgr: WaveManager,
    playerPos: THREE.Vector3,
    camera?: THREE.Camera,
    arena?: any
  ): void {
    if (!this.threatHudEl || !camera) return;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w / 2;
    const cy = h / 2;
    const edgePadding = 42;

    const targets: {
      pos: THREE.Vector3;
      hp: number;
      maxHp: number;
      isBoss: boolean;
      type: string;
      alertState: 'unaware' | 'alert' | 'combat';
    }[] = [];

    for (const e of enemyMgr.enemies) {
      if (!e.isDead && e.mesh) {
        const d = playerPos.distanceTo(e.mesh.position);
        // 未发现且被掩体挡住或距离较远的敌人不给全图透视红标
        if (e.alertState === 'unaware') {
          if (d > 24) continue;
          if (arena?.hasLineOfSight) {
            this.tmpPlayerEye.set(playerPos.x, playerPos.y + 1.35, playerPos.z);
            this.tmpEnemyEye.set(e.mesh.position.x, e.mesh.position.y + e.height * 0.75, e.mesh.position.z);
            if (!arena.hasLineOfSight(this.tmpPlayerEye, this.tmpEnemyEye)) continue;
          }
        }
        targets.push({
          pos: e.mesh.position,
          hp: e.hp,
          maxHp: e.maxHp,
          isBoss: false,
          type: e.type,
          alertState: e.alertState,
        });
      }
    }

    if (waveMgr.boss && waveMgr.boss.isAlive && waveMgr.boss.mesh) {
      targets.push({
        pos: waveMgr.boss.mesh.position,
        hp: waveMgr.boss.hp,
        maxHp: waveMgr.boss.maxHp,
        isBoss: true,
        type: 'boss',
        alertState: 'combat',
      });
    }

    // 动态扩充 DOM 缓存池 (仅初次构建 DOM 节点，后续 0 innerHTML 重建)
    while (this.threatPool.length < targets.length) {
      const el = document.createElement('div');
      el.className = 'threat-marker';
      el.innerHTML = `
        <span class="threat-arrow" style="display:none; font-size: 15px;">➤</span>
        <div class="threat-diamond">◆</div>
        <div class="threat-dist">0m</div>
        <div class="threat-hp-bar"><div class="threat-hp-fill" style="width: 100%"></div></div>
      `;
      this.threatHudEl.appendChild(el);
      this.threatPool.push({
        el,
        arrow: el.querySelector('.threat-arrow') as HTMLElement,
        diamond: el.querySelector('.threat-diamond') as HTMLElement,
        dist: el.querySelector('.threat-dist') as HTMLElement,
        hpBar: el.querySelector('.threat-hp-bar') as HTMLElement,
        hpFill: el.querySelector('.threat-hp-fill') as HTMLElement,
        isOffscreen: false,
        isBoss: false,
      });
    }

    for (let i = 0; i < this.threatPool.length; i++) {
      const item = this.threatPool[i];
      if (i >= targets.length) {
        item.el.style.display = 'none';
        continue;
      }

      const target = targets[i];
      item.el.style.display = 'flex';

      this.tmpThreatVec.copy(target.pos);
      this.tmpThreatVec.y += target.isBoss ? 2.85 : 2.05;

      const dist = playerPos.distanceTo(target.pos);
      const proj = this.tmpThreatVec.project(camera);

      const isInFront = proj.z > 0 && proj.z < 1;
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;

      const isInView =
        isInFront &&
        sx >= edgePadding &&
        sx <= w - edgePadding &&
        sy >= edgePadding &&
        sy <= h - edgePadding;

      const hpPct = Math.max(0, Math.min(100, (target.hp / target.maxHp) * 100));

      if (isInView) {
        if (item.isOffscreen || item.isBoss !== target.isBoss) {
          item.el.className = target.isBoss ? 'threat-marker boss-marker' : 'threat-marker';
          item.arrow.style.display = 'none';
          item.diamond.style.display = 'block';
          item.hpBar.style.display = 'block';
          item.diamond.textContent = target.isBoss ? '💀' : '◆';
          item.isOffscreen = false;
          item.isBoss = target.isBoss;
        }
        item.el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
        item.diamond.textContent = target.isBoss
          ? '💀'
          : target.alertState === 'combat'
            ? '◆'
            : target.alertState === 'alert'
              ? '?'
              : '◇';
        item.diamond.style.color =
          target.alertState === 'combat'
            ? '#ef4444'
            : target.alertState === 'alert'
              ? '#fbbf24'
              : '#94a3b8';
        item.dist.textContent = `${Math.round(dist)}m`;
        item.hpFill.style.width = `${hpPct}%`;
      } else {
        if (!item.isOffscreen) {
          item.el.className = 'offscreen-threat';
          item.arrow.style.display = 'inline-block';
          item.diamond.style.display = 'none';
          item.hpBar.style.display = 'none';
          item.isOffscreen = true;
        }

        let dirX = proj.x;
        let dirY = -proj.y;
        if (proj.z <= 0) {
          dirX = -dirX;
          dirY = -dirY;
        }

        const angle = Math.atan2(dirY, dirX);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        const maxDx = cx - edgePadding;
        const maxDy = cy - edgePadding;
        const scale = Math.min(Math.abs(maxDx / (cos || 0.0001)), Math.abs(maxDy / (sin || 0.0001)));

        const edgeX = cx + cos * scale;
        const edgeY = cy + sin * scale;

        item.el.style.transform = `translate3d(${edgeX}px, ${edgeY}px, 0) translate(-50%, -50%)`;
        item.arrow.style.transform = `rotate(${angle}rad)`;
        item.dist.textContent = `${Math.round(dist)}m`;
      }
    }
  }

  private renderRadar(
    enemyMgr: EnemyManager,
    playerPos: THREE.Vector3,
    playerYaw: number,
    waveMgr: WaveManager,
    arena?: any
  ): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = 68;
    const radarRange = 45;

    ctx.clearRect(0, 0, w, h);

    // 扫描雷达底盘
    ctx.fillStyle = 'rgba(6, 9, 19, 0.82)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // 距离刻度环 (15m, 30m, 45m)
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.arc(cx, cy, radius * (30 / 45), 0, Math.PI * 2);
    ctx.arc(cx, cy, radius * (15 / 45), 0, Math.PI * 2);
    ctx.stroke();

    // 绘制随玩家视角逆向旋转的罗盘四向 (N, E, S, W)
    const cardinalDirections = [
      { label: 'N', angle: -playerYaw - Math.PI / 2, color: '#ef4444' },
      { label: 'E', angle: -playerYaw, color: '#94a3b8' },
      { label: 'S', angle: -playerYaw + Math.PI / 2, color: '#94a3b8' },
      { label: 'W', angle: -playerYaw + Math.PI, color: '#94a3b8' },
    ];
    ctx.font = 'bold 9px Orbitron, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    cardinalDirections.forEach((cd) => {
      const rx = cx + Math.cos(cd.angle) * (radius - 7);
      const ry = cy + Math.sin(cd.angle) * (radius - 7);
      ctx.fillStyle = cd.color;
      ctx.fillText(cd.label, rx, ry);
    });

    // 玩家朝向夹角视锥
    ctx.fillStyle = 'rgba(6, 182, 212, 0.16)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
    ctx.closePath();
    ctx.fill();

    const cos = Math.cos(playerYaw);
    const sin = Math.sin(playerYaw);

    const radarPos = { px: 0, py: 0 };
    const worldToRadar = (wx: number, wz: number) => {
      const dx = wx - playerPos.x;
      const dz = wz - playerPos.z;
      const rx = dx * cos - dz * sin;
      const rz = dx * sin + dz * cos;
      radarPos.px = cx + (rx / radarRange) * radius;
      radarPos.py = cy + (rz / radarRange) * radius;
      return radarPos;
    };

    // 缓存静态掩体坐标 (0 每帧内存分配)
    if (this.cachedRadarCovers === null && arena && arena.covers && arena.covers.length > 0) {
      this.cachedRadarCovers = [];
      const center = new THREE.Vector3();
      arena.covers.forEach((c: any) => {
        if (!c.box) return;
        c.box.getCenter(center);
        this.cachedRadarCovers!.push({ x: center.x, z: center.z });
      });
    }

    if (this.cachedRadarCovers) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      for (let i = 0; i < this.cachedRadarCovers.length; i++) {
        const c = this.cachedRadarCovers[i];
        const dx = c.x - playerPos.x;
        const dz = c.z - playerPos.z;
        const rx = dx * cos - dz * sin;
        const rz = dx * sin + dz * cos;
        const px = cx + (rx / radarRange) * radius;
        const py = cy + (rz / radarRange) * radius;
        const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (dSq <= radius * radius) {
          ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
        }
      }
    }

    // 绘制弹射跳跃台
    if (arena && arena.jumpPads) {
      ctx.fillStyle = '#f97316';
      arena.jumpPads.forEach((pos: THREE.Vector3) => {
        const dx = pos.x - playerPos.x;
        const dz = pos.z - playerPos.z;
        const rx = dx * cos - dz * sin;
        const rz = dx * sin + dz * cos;
        const px = cx + (rx / radarRange) * radius;
        const py = cy + (rz / radarRange) * radius;
        const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (dSq <= radius * radius) {
          ctx.beginPath();
          ctx.arc(px, py, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    }

    // 绘制已察觉或近距 15m 声呐感应的敌人（未发现的远距伏兵不在雷达上透视）
    enemyMgr.enemies.forEach((e) => {
      if (e.isDead || !e.mesh) return;
      const distSqWorld =
        (e.mesh.position.x - playerPos.x) * (e.mesh.position.x - playerPos.x) +
        (e.mesh.position.z - playerPos.z) * (e.mesh.position.z - playerPos.z);
      if (e.alertState === 'unaware' && distSqWorld > 15 * 15) return;

      const { px, py } = worldToRadar(e.mesh.position.x, e.mesh.position.z);
      const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (distSq <= radius * radius) {
        if (e.alertState === 'unaware') {
          ctx.fillStyle = '#64748b';
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.alertState === 'alert') {
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(px, py, 3.0, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.type === 'shield_mech') {
          ctx.fillStyle = '#f59e0b';
          ctx.fillRect(px - 3, py - 3, 6, 6);
        } else if (e.type === 'rusher') {
          ctx.fillStyle = '#fb7185';
          ctx.beginPath();
          ctx.moveTo(px, py - 3.5);
          ctx.lineTo(px + 3, py + 3);
          ctx.lineTo(px - 3, py + 3);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(px, py, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });

    // 绘制 Boss
    if (waveMgr.boss && waveMgr.boss.isAlive && waveMgr.boss.mesh) {
      const { px, py } = worldToRadar(waveMgr.boss.mesh.position.x, waveMgr.boss.mesh.position.z);
      ctx.fillStyle = '#a855f7';
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 玩家中央光标
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * 绘制全屏战术卫星俯瞰大地图 (按 M 键展开)
   */
  private renderBigMap(
    enemyMgr: EnemyManager,
    waveMgr: WaveManager,
    playerPos: THREE.Vector3,
    playerYaw: number,
    arena?: any
  ): void {
    if (!this.bigMapCanvas || !this.bigMapCtx) return;
    const ctx = this.bigMapCtx;
    const w = this.bigMapCanvas.width;
    const h = this.bigMapCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = w / 92;

    ctx.clearRect(0, 0, w, h);

    // 战术卫星底盘
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, w, h);

    // 战术网格
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.12)';
    ctx.lineWidth = 1;
    for (let x = -40; x <= 40; x += 10) {
      const sx = cx + x * scale;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    for (let z = -40; z <= 40; z += 10) {
      const sy = cy + z * scale;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.font = '9px Orbitron, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('N [-Z]', cx + 4, 18);
    ctx.fillText('S [+Z]', cx + 4, h - 8);
    ctx.fillText('W [-X]', 8, cy - 4);
    ctx.fillText('E [+X]', w - 48, cy - 4);

    const worldToMap = (wx: number, wz: number) => {
      return {
        mx: cx + wx * scale,
        my: cy + wz * scale,
      };
    };

    // 停机坪
    const { mx: hx, my: hy } = worldToMap(0, 0);
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(hx, hy, 13 * scale, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = 'bold 22px Orbitron, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', hx, hy);

    // 绘制基地建筑与集装箱
    if (arena && arena.covers) {
      arena.covers.forEach((c: any) => {
        if (!c.box) return;
        const min = c.box.min;
        const max = c.box.max;
        const { mx: x1, my: y1 } = worldToMap(min.x, min.z);
        const { mx: x2, my: y2 } = worldToMap(max.x, max.z);
        const bw = Math.abs(x2 - x1);
        const bh = Math.abs(y2 - y1);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
        ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.max(bw, 4), Math.max(bh, 4));
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.max(bw, 4), Math.max(bh, 4));
      });
    }

    // 绘制弹射踏板
    if (arena && arena.jumpPads) {
      arena.jumpPads.forEach((pos: THREE.Vector3) => {
        const { mx, my } = worldToMap(pos.x, pos.z);
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mx, my, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(mx, my, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 绘制高爆油桶
    if (arena && arena.barrels) {
      ctx.fillStyle = '#eab308';
      arena.barrels.forEach((b: any) => {
        if (b.isDead) return;
        const { mx, my } = worldToMap(b.pos.x, b.pos.z);
        ctx.beginPath();
        ctx.arc(mx, my, 3, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // 绘制已暴露或近距 15m 探测到的敌人
    let detectedCount = 0;
    enemyMgr.enemies.forEach((e) => {
      if (e.isDead || !e.mesh) return;
      const d = playerPos.distanceTo(e.mesh.position);
      if (e.alertState === 'unaware' && d > 15) return;
      detectedCount++;
      const { mx, my } = worldToMap(e.mesh.position.x, e.mesh.position.z);
      ctx.fillStyle = e.alertState === 'combat' ? '#ef4444' : e.alertState === 'alert' ? '#fbbf24' : '#64748b';
      ctx.beginPath();
      ctx.arc(mx, my, e.alertState === 'unaware' ? 3.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = e.alertState === 'combat' ? '#fca5a5' : '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#fca5a5';
      ctx.font = '8px monospace';
      ctx.fillText(`${Math.round(d)}m`, mx + 6, my + 3);
    });

    // 绘制领主 Boss
    if (waveMgr.boss && waveMgr.boss.isAlive && waveMgr.boss.mesh) {
      const { mx, my } = worldToMap(waveMgr.boss.mesh.position.x, waveMgr.boss.mesh.position.z);
      ctx.fillStyle = '#a855f7';
      ctx.beginPath();
      ctx.arc(mx, my, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px Orbitron';
      ctx.fillText('BOSS', mx + 12, my + 4);
    }

    // 绘制玩家
    const { mx: px, my: py } = worldToMap(playerPos.x, playerPos.z);
    ctx.fillStyle = 'rgba(6, 182, 212, 0.25)';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, 36, playerYaw + Math.PI / 2 - 0.5, playerYaw + Math.PI / 2 + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(playerYaw + Math.PI / 2);
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#38bdf8';
    ctx.font = '10px Orbitron, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`PLAYER POS: [${playerPos.x.toFixed(1)}, ${playerPos.z.toFixed(1)}]`, 12, h - 24);
    ctx.fillText(`HOSTILES DETECTED: ${detectedCount} / ${enemyMgr.enemies.length}`, 12, h - 10);
  }


  /**
   * 触发 MW / Far Cry 5 动态受击来袭方向红弧指示
   */
  public triggerDamageDirection(attackerPos: THREE.Vector3, playerPos: THREE.Vector3, playerYaw: number): void {
    if (!this.dmgRingEl || !this.dmgArcEl) return;
    const dx = attackerPos.x - playerPos.x;
    const dz = attackerPos.z - playerPos.z;
    // 世界角度相对玩家朝向 (-sin(yaw), -cos(yaw)) 计算相对偏角
    const attackAngle = Math.atan2(dx, dz);
    const lookWorldAngle = Math.atan2(-Math.sin(playerYaw), -Math.cos(playerYaw));
    let relRad = lookWorldAngle - attackAngle;
    while (relRad < -Math.PI) relRad += Math.PI * 2;
    while (relRad > Math.PI) relRad -= Math.PI * 2;
    const deg = THREE.MathUtils.radToDeg(relRad);

    this.dmgArcEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    this.dmgIndTimer = 0.78;
    this.dmgRingEl.style.opacity = '1';
  }

  /**
   * 绘制现代战争 / 孤岛惊魂 5 顶部实时航向战术罗盘条 (角度不变时不重绘)
   */
  private renderCompass(playerYaw: number): void {
    if (!this.compassCanvas || !this.compassCtx) return;
    if (Math.abs(playerYaw - this.lastCompassYaw) < 0.002) return;
    this.lastCompassYaw = playerYaw;

    const ctx = this.compassCtx;
    const w = this.compassCanvas.width;
    const h = this.compassCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // 换算航向角 (0°=正北N, 90°=正东E, 180°=正南S, 270°=正西W)
    let headingDeg = THREE.MathUtils.radToDeg(-playerYaw) % 360;
    if (headingDeg < 0) headingDeg += 360;

    const pxPerDeg = 3.0;
    const halfViewDeg = (w / 2) / pxPerDeg;
    const startDeg = Math.floor((headingDeg - halfViewDeg) / 15) * 15;
    const endDeg = Math.ceil((headingDeg + halfViewDeg) / 15) * 15;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cardinals: Record<number, string> = {
      0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW',
    };

    for (let deg = startDeg; deg <= endDeg; deg += 15) {
      let normDeg = deg % 360;
      if (normDeg < 0) normDeg += 360;
      const cx = w / 2 + (deg - headingDeg) * pxPerDeg;

      const label = cardinals[normDeg];
      if (label) {
        const isMajor = normDeg % 90 === 0;
        ctx.fillStyle = normDeg === 0 ? '#ef4444' : isMajor ? '#f8fafc' : '#cbd5e1';
        ctx.font = isMajor ? 'bold 12px Orbitron, sans-serif' : '600 10px Orbitron, sans-serif';
        ctx.fillText(label, cx, 14);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
        ctx.beginPath();
        ctx.moveTo(cx, h - 5);
        ctx.lineTo(cx, h);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
        ctx.font = '9px monospace';
        ctx.fillText(`${normDeg}`, cx, 13);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.beginPath();
        ctx.moveTo(cx, h - 3);
        ctx.lineTo(cx, h);
        ctx.stroke();
      }
    }
  }

  /**
   * PVP 模式轻量化 HUD 同步：血量/护甲、枪械弹药、罗盘与 5v5 战术雷达/大地图
   */
  public updatePvp(
    delta: number,
    snap: PvpMatchSnapshot,
    weaponMgr: WeaponManager,
    map: BombDefusalMap,
    playerPos: THREE.Vector3,
    playerYaw: number,
    stance: 'stand' | 'crouch' | 'prone',
    viewMode: 'tps' | 'fps'
  ): void {
    const local = snap.actors.find((a) => a.isLocalPlayer);
    const hp = local?.hp ?? 0;
    const armor = local?.armor ?? 0;

    this.hpFill.style.width = `${Math.max(0, Math.min(100, hp))}%`;
    this.hpText.textContent = `${Math.ceil(hp)} / 100`;
    this.shieldFill.style.width = `${Math.max(0, Math.min(100, armor))}%`;
    this.shieldText.textContent = `${Math.ceil(armor)} / 100`;

    const hurtOverlay = document.getElementById('hurt-overlay');
    if (hurtOverlay) {
      hurtOverlay.style.opacity = hp > 0 && hp <= 28 ? `${0.25 + Math.sin(Date.now() * 0.008) * 0.2}` : '0';
    }

    const cfg = weaponMgr.getConfig();
    const ammo = weaponMgr.getAmmo();
    this.weaponName.textContent = cfg.name;
    const s1 = document.getElementById('slot-1');
    const s2 = document.getElementById('slot-2');
    const isPistol = weaponMgr.currentWeapon === 'pistol';
    if (s1) s1.classList.toggle('active', !isPistol);
    if (s2) s2.classList.toggle('active', isPistol);

    const ammoKey = `${ammo.current}/${ammo.reserve}`;
    if (this.lastAmmoKey !== ammoKey) {
      this.lastAmmoKey = ammoKey;
      this.ammoCount.innerHTML = `<span class="current-ammo">${ammo.current}</span> / <span class="reserve-ammo">${ammo.reserve}</span>`;
    }

    if (weaponMgr.isReloading) {
      this.reloadIndicator.style.display = 'block';
      this.reloadIndicator.style.opacity = '1';
      this.reloadIndicator.textContent = `战术装填中 (${Math.floor(weaponMgr.reloadProgress * 100)}%)`;
      if (this.reloadRingSvg && this.reloadArcCircle) {
        this.reloadRingSvg.style.display = 'block';
        const circ = 2 * Math.PI * 20;
        this.reloadArcCircle.style.strokeDasharray = `${circ.toFixed(1)}`;
        this.reloadArcCircle.style.strokeDashoffset = `${(circ * (1 - weaponMgr.reloadProgress)).toFixed(1)}`;
      }
    } else {
      this.reloadIndicator.style.opacity = '0';
      this.reloadIndicator.style.display = 'none';
      if (this.reloadRingSvg) this.reloadRingSvg.style.display = 'none';
    }

    if (this.dmgIndTimer > 0 && this.dmgRingEl) {
      this.dmgIndTimer = Math.max(0, this.dmgIndTimer - delta);
      this.dmgRingEl.style.opacity = `${Math.min(1, this.dmgIndTimer * 1.6).toFixed(2)}`;
    }

    if (this.stancePillEl) {
      const stLabel = stance === 'prone' ? '卧倒' : stance === 'crouch' ? '蹲伏' : '站立';
      const viewLabel = viewMode === 'fps' ? '第一人称' : '第三人称';
      this.stancePillEl.textContent = `姿态: ${stLabel} · 视角: ${viewLabel} · PVP竞技`;
      this.stancePillEl.classList.remove('concealed');
    }

    this.renderCompass(playerYaw);
    this.renderPvpRadar(snap, map, playerPos, playerYaw);
    if (this.isBigMapOpen) {
      this.renderPvpBigMap(snap, map, playerPos, playerYaw);
    }
  }

  private renderPvpRadar(
    snap: PvpMatchSnapshot,
    map: BombDefusalMap,
    playerPos: THREE.Vector3,
    playerYaw: number
  ): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = w / 2 - 4;
    const radarRange = 46;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(6, 12, 24, 0.86)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1;
    [0.45, 0.85].forEach((r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * r, 0, Math.PI * 2);
      ctx.stroke();
    });

    const cos = Math.cos(playerYaw);
    const sin = Math.sin(playerYaw);
    const toRadar = (wx: number, wz: number) => {
      const dx = wx - playerPos.x;
      const dz = wz - playerPos.z;
      const rx = dx * cos - dz * sin;
      const rz = dx * sin + dz * cos;
      return { px: cx + (rx / radarRange) * radius, py: cy + (rz / radarRange) * radius };
    };

    if (this.cachedRadarCovers === null) {
      this.cachedRadarCovers = [];
      const center = new THREE.Vector3();
      map.covers.forEach((c) => {
        c.box.getCenter(center);
        this.cachedRadarCovers!.push({ x: center.x, z: center.z });
      });
    }
    ctx.fillStyle = 'rgba(148, 163, 184, 0.26)';
    for (const c of this.cachedRadarCovers) {
      const { px, py } = toRadar(c.x, c.z);
      if ((px - cx) * (px - cx) + (py - cy) * (py - cy) <= radius * radius) {
        ctx.fillRect(px - 2, py - 2, 4, 4);
      }
    }

    // 绘制 A/B 包点字母
    for (const site of [map.sites.A, map.sites.B]) {
      const { px, py } = toRadar(site.center.x, site.center.z);
      if ((px - cx) * (px - cx) + (py - cy) * (py - cy) <= radius * radius) {
        ctx.fillStyle = site.id === 'A' ? '#fbbf24' : '#38bdf8';
        ctx.font = 'bold 10px Orbitron, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(site.id, px, py);
      }
    }

    // 队友全图可见，敌方仅可见视野内目标
    const local = snap.actors.find((a) => a.isLocalPlayer);
    const myTeam = local?.team ?? snap.localPlayerTeam;
    this.tmpPlayerEye.set(playerPos.x, playerPos.y + 1.48, playerPos.z);

    for (const a of snap.actors) {
      if (!a.alive || a.isLocalPlayer) continue;
      if (a.team !== myTeam) {
        this.tmpEnemyEye.set(a.pos.x, a.pos.y + 1.45, a.pos.z);
        if (!map.hasLineOfSight(this.tmpPlayerEye, this.tmpEnemyEye)) continue;
      }
      const { px, py } = toRadar(a.pos.x, a.pos.z);
      if ((px - cx) * (px - cx) + (py - cy) * (py - cy) <= radius * radius) {
        ctx.fillStyle = a.team === myTeam ? '#38bdf8' : '#ef4444';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (snap.plantedPos) {
      const { px, py } = toRadar(snap.plantedPos.x, snap.plantedPos.z);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(px - 3, py - 3, 6, 6);
    }

    ctx.fillStyle = '#22d3ee';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  private renderPvpBigMap(
    snap: PvpMatchSnapshot,
    map: BombDefusalMap,
    playerPos: THREE.Vector3,
    playerYaw: number
  ): void {
    if (!this.bigMapCanvas || !this.bigMapCtx) return;
    const ctx = this.bigMapCtx;
    const w = this.bigMapCanvas.width;
    const h = this.bigMapCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = w / 96;
    const toMap = (wx: number, wz: number) => ({ mx: cx + wx * scale, my: cy + wz * scale });

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, w, h);

    for (const c of map.covers) {
      const p1 = toMap(c.box.min.x, c.box.min.z);
      const p2 = toMap(c.box.max.x, c.box.max.z);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.88)';
      ctx.fillRect(Math.min(p1.mx, p2.mx), Math.min(p1.my, p2.my), Math.max(4, Math.abs(p2.mx - p1.mx)), Math.max(4, Math.abs(p2.my - p1.my)));
    }

    for (const site of [map.sites.A, map.sites.B]) {
      const { mx, my } = toMap(site.center.x, site.center.z);
      ctx.strokeStyle = site.id === 'A' ? '#f59e0b' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, site.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(site.id, mx, my + 5);
    }

    const myTeam = snap.localPlayerTeam;
    for (const a of snap.actors) {
      if (!a.alive || a.team !== myTeam) continue;
      const { mx, my } = toMap(a.pos.x, a.pos.z);
      ctx.fillStyle = a.isLocalPlayer ? '#22d3ee' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(mx, my, a.isLocalPlayer ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (snap.plantedPos) {
      const { mx, my } = toMap(snap.plantedPos.x, snap.plantedPos.z);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(mx - 5, my - 5, 10, 10);
    }
    void playerPos;
    void playerYaw;
  }

  private hitmarkerEl: HTMLElement | null = null;
  private hitmarkerTimer: number | null = null;

  /**
   * 触发爽快十字命中标记 (Hitmarker Tick)
   */
  public showHitmarker(isCrit = false, isHeadshot = false): void {
    if (!this.hitmarkerEl) {
      this.hitmarkerEl = document.getElementById('hitmarker');
    }
    if (!this.hitmarkerEl) return;

    if (this.hitmarkerTimer) {
      window.clearTimeout(this.hitmarkerTimer);
    }

    this.hitmarkerEl.className = 'active';
    if (isHeadshot) {
      this.hitmarkerEl.classList.add('headshot');
    } else if (isCrit) {
      this.hitmarkerEl.classList.add('crit');
    }

    this.hitmarkerTimer = window.setTimeout(() => {
      if (this.hitmarkerEl) {
        this.hitmarkerEl.className = '';
      }
      this.hitmarkerTimer = null;
    }, 110);
  }
}
