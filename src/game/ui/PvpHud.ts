import * as THREE from 'three';
import type { BombDefusalMap } from '../pvp/BombDefusalMap';
import { PVP_BUY_ITEMS, PvpActorSnapshot, PvpBuyItemId, PvpMatchSnapshot, TeamSide } from '../pvp/PvpTypes';

const BUY_KEY_ORDER: PvpBuyItemId[] = ['smg', 'sg', 'ar', 'railgun', 'armor', 'defuse_kit', 'smoke', 'flash', 'he'];

export class PvpHud {
  private topBar = document.getElementById('pvp-scoreboard-top');
  private ctDotsEl = document.getElementById('pvp-ct-dots');
  private tDotsEl = document.getElementById('pvp-t-dots');
  private ctScoreEl = document.getElementById('pvp-ct-score');
  private tScoreEl = document.getElementById('pvp-t-score');
  private timerEl = document.getElementById('pvp-round-timer');
  private roundBadgeEl = document.getElementById('pvp-round-badge');

  private killFeedEl = document.getElementById('pvp-killfeed');
  private worldMarkersEl = document.getElementById('pvp-world-markers');
  private actionBarEl = document.getElementById('pvp-action-bar');
  private actionTextEl = document.getElementById('pvp-action-text');
  private actionFillEl = document.getElementById('pvp-action-fill');
  private spectateBadgeEl = document.getElementById('pvp-spectate-badge');

  private utilHudEl = document.getElementById('pvp-utility-hud');
  private moneyValEl = document.getElementById('pvp-money-val');
  private armorValEl = document.getElementById('pvp-armor-val');
  private kitBadgeEl = document.getElementById('pvp-kit-badge');
  private c4BadgeEl = document.getElementById('pvp-c4-badge');
  private smokeCountEl = document.getElementById('pvp-util-smoke');
  private flashCountEl = document.getElementById('pvp-util-flash');
  private heCountEl = document.getElementById('pvp-util-he');

  private buyModalEl = document.getElementById('pvp-buy-modal');
  private buyMoneyEl = document.getElementById('pvp-buy-money');
  private buyStatusEl = document.getElementById('pvp-buy-status');

  private tabBoardEl = document.getElementById('pvp-tab-scoreboard');
  private tabCtRowsEl = document.getElementById('pvp-tab-ct-rows');
  private tabTRowsEl = document.getElementById('pvp-tab-t-rows');
  private tabScoreCtEl = document.getElementById('pvp-tab-score-ct');
  private tabScoreTEl = document.getElementById('pvp-tab-score-t');
  private tabRoundEl = document.getElementById('pvp-tab-round');

  private flashOverlayEl = document.getElementById('flash-overlay');

  private matchEndEl = document.getElementById('pvp-match-end-modal');
  private matchTitleEl = document.getElementById('pvp-match-title');
  private matchSubEl = document.getElementById('pvp-match-sub');
  private matchScoreEl = document.getElementById('pvp-match-score');

  public isBuyMenuOpen = false;
  public isScoreboardOpen = false;

  private lastTopKey = '';
  private lastKillKey = '';
  private lastUtilKey = '';
  private lastTabKey = '';
  private onBuyCallback: ((itemId: PvpBuyItemId) => { ok: boolean; reason?: string }) | null = null;

  private markerPoolReady = false;
  private mateMarkers: Array<{ el: HTMLDivElement; nameEl: HTMLSpanElement; hpFill: HTMLSpanElement }> = [];
  private siteMarkerA: HTMLDivElement | null = null;
  private siteMarkerB: HTMLDivElement | null = null;
  private c4Marker: HTMLDivElement | null = null;
  private readonly tmpProj = new THREE.Vector3();

  private ensureMarkerPool(): void {
    if (this.markerPoolReady || !this.worldMarkersEl) return;
    this.markerPoolReady = true;

    for (let i = 0; i < 4; i++) {
      const el = document.createElement('div');
      el.className = 'pvp-wm-item pvp-wm-mate';
      const nameEl = document.createElement('span');
      const bar = document.createElement('div');
      bar.className = 'pvp-wm-bar';
      const hpFill = document.createElement('span');
      bar.appendChild(hpFill);
      el.append(nameEl, bar);
      this.worldMarkersEl.appendChild(el);
      this.mateMarkers.push({ el, nameEl, hpFill });
    }

    const mkSite = (cls: string, label: string) => {
      const d = document.createElement('div');
      d.className = `pvp-wm-item pvp-wm-site ${cls}`;
      d.textContent = label;
      this.worldMarkersEl!.appendChild(d);
      return d;
    };
    this.siteMarkerA = mkSite('site-a', 'A');
    this.siteMarkerB = mkSite('site-b', 'B');

    this.c4Marker = document.createElement('div');
    this.c4Marker.className = 'pvp-wm-item pvp-wm-c4';
    this.worldMarkersEl.appendChild(this.c4Marker);
  }

  public setVisible(visible: boolean): void {
    if (visible) this.ensureMarkerPool();
    if (this.topBar) this.topBar.style.display = visible ? 'flex' : 'none';
    if (this.killFeedEl) this.killFeedEl.style.display = visible ? 'flex' : 'none';
    if (this.utilHudEl) this.utilHudEl.style.display = visible ? 'flex' : 'none';
    if (this.worldMarkersEl) this.worldMarkersEl.style.display = visible ? 'block' : 'none';
    if (!visible) {
      if (this.actionBarEl) this.actionBarEl.style.display = 'none';
      if (this.spectateBadgeEl) this.spectateBadgeEl.style.display = 'none';
      if (this.buyModalEl) this.buyModalEl.style.display = 'none';
      if (this.tabBoardEl) this.tabBoardEl.style.display = 'none';
      if (this.matchEndEl) this.matchEndEl.style.display = 'none';
      if (this.flashOverlayEl) this.flashOverlayEl.style.opacity = '0';
      this.isBuyMenuOpen = false;
      this.isScoreboardOpen = false;
    }
  }

  public bindBuyHandlers(
    onBuy: (itemId: PvpBuyItemId) => { ok: boolean; reason?: string },
    onClose: () => void,
    onRematch: () => void,
    onBackToMenu: () => void
  ): void {
    this.onBuyCallback = onBuy;
    document.querySelectorAll('.pvp-buy-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).dataset.buy as PvpBuyItemId | undefined;
        if (!id) return;
        this.executeBuy(id);
      });
    });

    document.getElementById('pvp-buy-close-btn')?.addEventListener('click', onClose);
    document.getElementById('pvp-rematch-btn')?.addEventListener('click', onRematch);
    document.getElementById('pvp-back-menu-btn')?.addEventListener('click', onBackToMenu);
  }

  private executeBuy(id: PvpBuyItemId): void {
    if (!this.onBuyCallback) return;
    const res = this.onBuyCallback(id);
    if (this.buyStatusEl) {
      this.buyStatusEl.textContent = res.ok ? `已购买 ${PVP_BUY_ITEMS[id].name}` : res.reason || '无法购买';
      this.buyStatusEl.style.color = res.ok ? '#4ade80' : '#f87171';
    }
  }

  public tryQuickBuyByIndex(idx: number): boolean {
    const itemId = BUY_KEY_ORDER[idx];
    if (!itemId) return false;
    this.executeBuy(itemId);
    return true;
  }

  public setBuyMenuOpen(open: boolean, snapshot?: PvpMatchSnapshot, canBuy = true): void {
    this.isBuyMenuOpen = open;
    if (this.buyModalEl) {
      this.buyModalEl.style.display = open ? 'flex' : 'none';
    }
    if (open && snapshot) {
      this.refreshBuyModal(snapshot, canBuy);
    }
  }

  public setScoreboardOpen(open: boolean): void {
    this.isScoreboardOpen = open;
    if (this.tabBoardEl) {
      this.tabBoardEl.style.display = open ? 'flex' : 'none';
    }
  }

  private refreshBuyModal(snap: PvpMatchSnapshot, canBuy: boolean): void {
    const local = snap.actors.find((a) => a.isLocalPlayer);
    if (!local) return;
    if (this.buyMoneyEl) this.buyMoneyEl.textContent = `$${local.money}`;
    if (this.buyStatusEl && !canBuy) {
      this.buyStatusEl.textContent = '仅可在回合冻结期或开局 21s 内出生补给区购买';
      this.buyStatusEl.style.color = '#fbbf24';
    } else if (this.buyStatusEl && !this.buyStatusEl.textContent) {
      this.buyStatusEl.textContent = '点击或按数字 [1-9] 快速购买 · [B / ESC] 返回战场';
      this.buyStatusEl.style.color = '#94a3b8';
    }

    document.querySelectorAll('.pvp-buy-btn').forEach((btn) => {
      const el = btn as HTMLButtonElement;
      const id = el.dataset.buy as PvpBuyItemId | undefined;
      if (!id) return;
      const cfg = PVP_BUY_ITEMS[id];
      const wrongTeam = Boolean(cfg.teamOnly && cfg.teamOnly !== local.team);
      const owned =
        (cfg.weaponType && local.primaryWeapon === cfg.weaponType) ||
        (id === 'armor' && local.armor >= 100 && local.hasHelmet) ||
        (id === 'defuse_kit' && local.hasDefuseKit) ||
        (cfg.grenadeType && local.grenades[cfg.grenadeType] >= 1);

      el.style.display = wrongTeam ? 'none' : 'flex';
      el.disabled = !canBuy || owned || local.money < cfg.cost;
      el.classList.toggle('owned', Boolean(owned));
    });
  }

  private placeProjectedMarker(
    el: HTMLElement | null,
    worldX: number,
    worldY: number,
    worldZ: number,
    camera: THREE.Camera
  ): boolean {
    if (!el) return false;
    this.tmpProj.set(worldX, worldY, worldZ).project(camera);
    if (this.tmpProj.z > 1 || this.tmpProj.z < -1) {
      el.style.transform = 'translate3d(-999px, -999px, 0)';
      return false;
    }
    const sx = (this.tmpProj.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-this.tmpProj.y * 0.5 + 0.5) * window.innerHeight;
    if (sx < -40 || sx > window.innerWidth + 40 || sy < -40 || sy > window.innerHeight + 40) {
      el.style.transform = 'translate3d(-999px, -999px, 0)';
      return false;
    }
    el.style.transform = `translate3d(${(sx - el.offsetWidth * 0.5).toFixed(1)}px, ${(sy - el.offsetHeight).toFixed(1)}px, 0)`;
    return true;
  }

  public updateWorldMarkers(
    snap: PvpMatchSnapshot,
    camera: THREE.Camera,
    map: BombDefusalMap,
    spectateTargetId?: string | null
  ): void {
    this.ensureMarkerPool();
    if (!this.worldMarkersEl) return;

    const mates = snap.actors.filter(
      (a) => !a.isLocalPlayer && a.team === snap.localPlayerTeam && a.alive && a.id !== spectateTargetId
    );
    for (let i = 0; i < this.mateMarkers.length; i++) {
      const m = this.mateMarkers[i];
      const actor = mates[i];
      if (!actor) {
        m.el.style.transform = 'translate3d(-999px, -999px, 0)';
        continue;
      }
      if (m.nameEl.textContent !== actor.name) m.nameEl.textContent = actor.name;
      m.hpFill.style.width = `${Math.max(0, Math.min(100, actor.hp))}%`;
      this.placeProjectedMarker(m.el, actor.pos.x, actor.pos.y + 2.15, actor.pos.z, camera);
    }

    const camPos = camera.position;
    if (this.siteMarkerA) {
      const dA = Math.round(camPos.distanceTo(map.sites.A.center));
      this.siteMarkerA.textContent = `A · ${dA}m`;
      this.placeProjectedMarker(this.siteMarkerA, map.sites.A.center.x, 3.6, map.sites.A.center.z, camera);
    }
    if (this.siteMarkerB) {
      const dB = Math.round(camPos.distanceTo(map.sites.B.center));
      this.siteMarkerB.textContent = `B · ${dB}m`;
      this.placeProjectedMarker(this.siteMarkerB, map.sites.B.center.x, 3.6, map.sites.B.center.z, camera);
    }

    if (this.c4Marker) {
      if (snap.plantedPos) {
        const dC4 = Math.round(camPos.distanceTo(snap.plantedPos));
        this.c4Marker.textContent = `C4 [${snap.plantedSite}] ${dC4}m`;
        this.placeProjectedMarker(this.c4Marker, snap.plantedPos.x, 1.35, snap.plantedPos.z, camera);
      } else if (snap.droppedC4Pos && snap.localPlayerTeam === 't') {
        const dDrop = Math.round(camPos.distanceTo(snap.droppedC4Pos));
        this.c4Marker.textContent = `C4 掉落 ${dDrop}m`;
        this.placeProjectedMarker(this.c4Marker, snap.droppedC4Pos.x, 1.15, snap.droppedC4Pos.z, camera);
      } else {
        this.c4Marker.style.transform = 'translate3d(-999px, -999px, 0)';
      }
    }
  }

  public update(snap: PvpMatchSnapshot, canBuy: boolean): void {
    const local = snap.actors.find((a) => a.isLocalPlayer);

    // 1. 闪光弹白屏透明层
    if (this.flashOverlayEl) {
      this.flashOverlayEl.style.opacity = snap.flashBlindAlpha.toFixed(2);
    }

    // 2. 顶部 5v5 比分与回合倒计时
    const ctAlive = snap.actors.filter((a) => a.team === 'ct' && a.alive).length;
    const tAlive = snap.actors.filter((a) => a.team === 't' && a.alive).length;
    const secLeft = Math.ceil(snap.phaseTimer);
    const topKey = `${snap.ctScore}_${snap.tScore}_${ctAlive}_${tAlive}_${snap.phase}_${secLeft}_${snap.roundNumber}`;

    if (this.lastTopKey !== topKey) {
      this.lastTopKey = topKey;
      if (this.ctScoreEl) this.ctScoreEl.textContent = `${snap.ctScore}`;
      if (this.tScoreEl) this.tScoreEl.textContent = `${snap.tScore}`;
      if (this.roundBadgeEl) this.roundBadgeEl.textContent = `R${snap.roundNumber} / BO13`;
      if (this.ctDotsEl) this.ctDotsEl.innerHTML = this.buildAliveDots(ctAlive, '#38bdf8');
      if (this.tDotsEl) this.tDotsEl.innerHTML = this.buildAliveDots(tAlive, '#f59e0b');
      if (this.timerEl) {
        if (snap.phase === 'bomb_planted') {
          this.timerEl.textContent = `C4 ${secLeft}s`;
          this.timerEl.classList.add('c4-urgent');
        } else {
          this.timerEl.classList.remove('c4-urgent');
          const m = Math.floor(secLeft / 60);
          const s = `${secLeft % 60}`.padStart(2, '0');
          this.timerEl.textContent = snap.phase === 'freeze' ? `冻结 ${secLeft}s · [F4]开战` : `${m}:${s}`;
        }
      }
    }

    // 3. 右上角击杀播报
    const killKey = snap.killFeed.map((k) => k.id).join(',');
    if (this.lastKillKey !== killKey && this.killFeedEl) {
      this.lastKillKey = killKey;
      this.killFeedEl.innerHTML = snap.killFeed
        .map((k) => {
          const kc = k.killerTeam === 'ct' ? 'kf-ct' : 'kf-t';
          const vc = k.victimTeam === 'ct' ? 'kf-ct' : 'kf-t';
          const hs = k.isHeadshot ? ' <span class="kf-hs">⌖爆头</span>' : '';
          return `<div class="kf-row"><span class="${kc}">${k.killerName}</span> <span class="kf-wep">[${k.weapon}${hs}]</span> <span class="${vc}">${k.victimName}</span></div>`;
        })
        .join('');
    }

    // 4. 下包/拆包提示条与阵亡观战横幅
    if (this.actionBarEl && this.actionTextEl && this.actionFillEl) {
      if (snap.plantProgress > 0.01) {
        this.actionBarEl.style.display = 'flex';
        this.actionTextEl.textContent = `正在安装 C4 炸弹... ${Math.floor(snap.plantProgress * 100)}%`;
        this.actionFillEl.style.width = `${Math.min(100, snap.plantProgress * 100)}%`;
      } else if (snap.defuseProgress > 0.01) {
        this.actionBarEl.style.display = 'flex';
        this.actionTextEl.textContent = `正在拆除 C4 炸弹... ${Math.floor(snap.defuseProgress * 100)}%`;
        this.actionFillEl.style.width = `${Math.min(100, snap.defuseProgress * 100)}%`;
      } else if (snap.canLocalPlant) {
        this.actionBarEl.style.display = 'flex';
        this.actionTextEl.textContent = '长按 [E] 键原地安装 C4 炸弹';
        this.actionFillEl.style.width = '0%';
      } else if (snap.canLocalDefuse) {
        this.actionBarEl.style.display = 'flex';
        const sec = local?.hasDefuseKit ? '3.5s (有钳)' : '7.0s';
        this.actionTextEl.textContent = `长按 [E] 键原地拆除 C4 (${sec})`;
        this.actionFillEl.style.width = '0%';
      } else {
        this.actionBarEl.style.display = 'none';
      }
    }

    if (this.spectateBadgeEl) {
      if (local && !local.alive && snap.spectateTargetName) {
        this.spectateBadgeEl.style.display = 'block';
        this.spectateBadgeEl.textContent = `观战视角：${snap.spectateTargetName}（左键切换队友）`;
      } else if (local && !local.alive) {
        this.spectateBadgeEl.style.display = 'block';
        this.spectateBadgeEl.textContent = '已阵亡 · 等待本回合结算';
      } else {
        this.spectateBadgeEl.style.display = 'none';
      }
    }

    // 5. 经济与战术投掷物槽
    if (local) {
      const utilKey = `${local.money}_${local.armor}_${local.hasHelmet}_${local.hasDefuseKit}_${local.hasC4}_${local.grenades.smoke}_${local.grenades.flash}_${local.grenades.he}`;
      if (this.lastUtilKey !== utilKey) {
        this.lastUtilKey = utilKey;
        if (this.moneyValEl) this.moneyValEl.textContent = `$${local.money}`;
        if (this.armorValEl) this.armorValEl.textContent = `${local.armor}${local.hasHelmet ? '+盔' : ''}`;
        if (this.kitBadgeEl) this.kitBadgeEl.style.display = local.hasDefuseKit ? 'inline-block' : 'none';
        if (this.c4BadgeEl) this.c4BadgeEl.style.display = local.hasC4 ? 'inline-block' : 'none';
        if (this.smokeCountEl) this.smokeCountEl.textContent = `${local.grenades.smoke}`;
        if (this.flashCountEl) this.flashCountEl.textContent = `${local.grenades.flash}`;
        if (this.heCountEl) this.heCountEl.textContent = `${local.grenades.he}`;
      }
    }

    if (this.isBuyMenuOpen) {
      this.refreshBuyModal(snap, canBuy);
    }

    // 6. [TAB] 计分板刷新
    if (this.isScoreboardOpen) {
      const tabKey = snap.actors.map((a) => `${a.id}:${a.alive}:${a.kills}:${a.deaths}:${a.money}`).join('|');
      if (this.lastTabKey !== tabKey) {
        this.lastTabKey = tabKey;
        if (this.tabScoreCtEl) this.tabScoreCtEl.textContent = `${snap.ctScore}`;
        if (this.tabScoreTEl) this.tabScoreTEl.textContent = `${snap.tScore}`;
        if (this.tabRoundEl) this.tabRoundEl.textContent = `第 ${snap.roundNumber} 回合 · 先赢 7 局获胜`;
        if (this.tabCtRowsEl) {
          this.tabCtRowsEl.innerHTML = this.renderScoreRows(snap.actors.filter((a) => a.team === 'ct'), 'ct');
        }
        if (this.tabTRowsEl) {
          this.tabTRowsEl.innerHTML = this.renderScoreRows(snap.actors.filter((a) => a.team === 't'), 't');
        }
      }
    }

    // 7. 整场胜负结算弹窗
    if (this.matchEndEl) {
      if (snap.phase === 'match_end') {
        this.matchEndEl.style.display = 'flex';
        const playerWon = (snap.localPlayerTeam === 'ct' && snap.ctScore > snap.tScore) ||
          (snap.localPlayerTeam === 't' && snap.tScore > snap.ctScore);
        if (this.matchTitleEl) {
          this.matchTitleEl.textContent = playerWon ? 'VICTORY · 竞技胜利' : 'DEFEAT · 遗憾落败';
          this.matchTitleEl.style.color = playerWon ? '#38bdf8' : '#ef4444';
        }
        if (this.matchSubEl) {
          this.matchSubEl.textContent = `${snap.winnerSide === 'ct' ? '反恐特警 (CT)' : '突击匪徒 (T)'} 率先夺得 7 分拿下比赛`;
        }
        if (this.matchScoreEl) {
          this.matchScoreEl.textContent = `CT ${snap.ctScore} : ${snap.tScore} T`;
        }
      } else {
        this.matchEndEl.style.display = 'none';
      }
    }
  }

  private buildAliveDots(alive: number, color: string): string {
    let html = '';
    for (let i = 0; i < 5; i++) {
      const active = i < alive;
      html += `<span class="alive-dot" style="background:${active ? color : 'rgba(148,163,184,0.22)'};opacity:${active ? 1 : 0.4}"></span>`;
    }
    return html;
  }

  private renderScoreRows(list: PvpActorSnapshot[], _side: TeamSide): string {
    return list
      .slice()
      .sort((a, b) => b.kills - a.kills)
      .map((a) => {
        const cls = a.isLocalPlayer ? 'sb-row self' : !a.alive ? 'sb-row dead' : 'sb-row';
        const status = a.alive ? '存活' : '阵亡';
        return `<div class="${cls}"><span>${a.name}${a.isLocalPlayer ? ' (你)' : ''}</span><span>${status}</span><span>${a.kills} / ${a.deaths}</span><span>$${a.money}</span></div>`;
      })
      .join('');
  }
}
