import * as THREE from 'three';
import { sound } from '../audio/SoundEngine';

export interface NanoOrb {
  mesh: THREE.Mesh;
    pos: THREE.Vector3;
  vel: THREE.Vector3;
  expValue: number;
  creditsValue: number;
  lifetime: number;
  isMagnetizing: boolean;
}

export interface OverclockCard {
  id: string;
  name: string;
  nameEn: string;
  desc: string;
  icon: string;
  tier: 'rare' | 'epic' | 'legendary';
}

export const OVERCLOCK_POOLS: OverclockCard[] = [
  {
    id: 'CHAIN_LIGHTNING',
    name: '超导连锁闪电',
    nameEn: 'Superconducting Arc',
    desc: '暴击或爆头时，向周围 3 名敌人释放高压电弧链接，造成 120 点贯穿电击！',
    icon: '⚡',
    tier: 'rare',
  },
  {
    id: 'PIERCE_BEAM',
    name: '高能粒子贯穿',
    nameEn: 'Particle Piercing',
    desc: '所有武器子弹获得穿透能力，可连续穿透 3 名敌人且穿透伤害不衰减。',
    icon: '🎯',
    tier: 'rare',
  },
  {
    id: 'NANO_LEECH',
    name: '纳米共生吸血',
    nameEn: 'Nanite Symbiosis',
    desc: '击杀敌人立即恢复 20 点生命与 15 点护盾，并在 3 秒内提升移速 25%。',
    icon: '🩸',
    tier: 'rare',
  },
  {
    id: 'SINGULARITY_GRAVITY',
    name: '等离子微型黑洞',
    nameEn: 'Plasma Singularity',
    desc: '星核等离子重炮击中时形成引力奇点，强行将 14 米内所有敌人吸聚并绞杀！',
    icon: '🌀',
    tier: 'epic',
  },
  {
    id: 'HOLOGRAM_DECOY',
    name: '全息诱饵投影',
    nameEn: 'Holo Decoy Protocol',
    desc: '战术滑铲时在原地留下高拟真美少女全息残影，嘲讽敌人并在 3 秒后超导自爆！',
    icon: '✨',
    tier: 'epic',
  },
  {
    id: 'OVERCLOCK_TRIGGER',
    name: '超频战术扳机',
    nameEn: 'Overclock Trigger',
    desc: '所有武器射速提升 35%，弹匣容量提升 50%，换弹速度加快 45%！',
    icon: '🔥',
    tier: 'epic',
  },
  {
    id: 'ABSOLUTE_AEGIS',
    name: '绝对领域护壁',
    nameEn: 'Absolute Territory Aegis',
    desc: '护盾破碎时触发 2.5 秒无敌金身，并向全场释放大范围击退冲击波！',
    icon: '🛡️',
    tier: 'legendary',
  },
  {
    id: 'CRYO_ICE_ORB',
    name: '极低温急冻冰球',
    nameEn: 'Absolute Cryo Orb',
    desc: '按 [G] 键发射极光冰球，暴风雪急冻大范围敌人 3.5 秒！命中冰冻敌人触发 3 倍脆化暴击！',
    icon: '❄️',
    tier: 'epic',
  },
  {
    id: 'SLIDE_JUMP_JET',
    name: '喷气滑铲大跳跃',
    nameEn: 'Jet Slide-Jump',
    desc: '滑铲中按 [SPACE] 触发推进器爆发超远 14 米喷气滑翔大跳，空中暴击率提升 50%！',
    icon: '🚀',
    tier: 'rare',
  },
  {
    id: 'FROST_NOVA',
    name: '绝对零度新星',
    nameEn: 'Frost Nova Pulse',
    desc: '战术滑铲起步时向四周释放冰霜新星冲击波，瞬间急冻 8 米内所有敌人！',
    icon: '🧊',
    tier: 'epic',
  },
  {
    id: 'FRENZY_HUNTER',
    name: '女武神弑神狂暴',
    nameEn: 'Valkyrie God Slayer',
    desc: '连击数越高全伤害成倍剧增，连击达到 SSS 级时攻击必定触发 3.5 倍致命暴击！',
    icon: '👑',
    tier: 'legendary',
  },
];

export class DropSystem {
  public scene: THREE.Scene;
  public orbs: NanoOrb[] = [];
  private orbGeo: THREE.SphereGeometry;
  private orbMat: THREE.MeshBasicMaterial;

  private getGroundHeight: (x: number, z: number) => number = () => 0;
  private readonly tmpToPlayer = new THREE.Vector3();

  // 经验与等级
  public level = 1;
  public currentExp = 0;
  public maxExp = 100;

  // 激活的升级属性集合
  public activeUpgrades: Set<string> = new Set();

  public setGroundHeightFn(fn: (x: number, z: number) => number): void {
    this.getGroundHeight = fn;
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.orbGeo = new THREE.SphereGeometry(0.16, 12, 12);
    this.orbMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: false,
    });
  }

  /**
   * 在指定位置爆射生成纳米能量晶核
   */
  public spawnDrop(pos: THREE.Vector3, count = 2, expPerOrb = 35, creditsPerOrb = 25): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.orbGeo, this.orbMat);
      mesh.position.copy(pos).add(new THREE.Vector3(0, 0.5, 0));

      // 使用纯自发光外环替代动态 PointLight，避免地上 10 颗晶核产生 10 盏全局实时灯光压垮帧率

      this.scene.add(mesh);

      // 散开抛物线初速度
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 2.5;
      const vel = new THREE.Vector3(
        Math.cos(angle) * speed,
        3.5 + Math.random() * 2.5,
        Math.sin(angle) * speed
      );

      this.orbs.push({
        mesh,
        pos: mesh.position,
        vel,
        expValue: expPerOrb,
        creditsValue: creditsPerOrb,
        lifetime: 0,
        isMagnetizing: false,
      });
    }
  }

  /**
   * 物理更新与磁吸飞向玩家
   */
  public update(
    delta: number,
    playerPos: THREE.Vector3,
    onCollect: (exp: number, credits: number) => void,
    onLevelUp: (newLevel: number, cards: OverclockCard[]) => void
  ): void {
    const gravity = -18.0;

    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const orb = this.orbs[i];
      orb.lifetime += delta;

      this.tmpToPlayer.set(playerPos.x, playerPos.y + 1.0, playerPos.z).sub(orb.pos);
      const dist = this.tmpToPlayer.length();

      // 1.0秒后或距离玩家小于 9 米时开启磁吸
      if (orb.lifetime > 0.8 || dist < 9.0) {
        orb.isMagnetizing = true;
      }

      if (orb.isMagnetizing) {
        // 磁吸加速飞向玩家
        const magnetSpeed = Math.min(32.0, 10.0 + orb.lifetime * 16.0);
        this.tmpToPlayer.normalize();
        orb.pos.addScaledVector(this.tmpToPlayer, magnetSpeed * delta);

        // 触碰玩家触发拾取
        if (dist < 1.1) {
          this.scene.remove(orb.mesh);
          this.orbs.splice(i, 1);

          sound.playUpgrade();
          this.addExp(orb.expValue, onLevelUp);
          onCollect(orb.expValue, orb.creditsValue);
          continue;
        }
      } else {
        // 常规抛物线物理与地面反弹
        orb.vel.y += gravity * delta;
        orb.pos.addScaledVector(orb.vel, delta);

        const floorY = this.getGroundHeight(orb.pos.x, orb.pos.z) + 0.18;
        if (orb.pos.y <= floorY) {
          orb.pos.y = floorY;
          orb.vel.y = -orb.vel.y * 0.45; // 弹跳阻尼
          orb.vel.x *= 0.7;
          orb.vel.z *= 0.7;
        }
      }
    }
  }

  /**
   * 增加经验值并检测升级
   */
  public addExp(amount: number, onLevelUp: (newLevel: number, cards: OverclockCard[]) => void): void {
    this.currentExp += amount;
    if (this.currentExp >= this.maxExp) {
      this.currentExp -= this.maxExp;
      this.level++;
      this.maxExp = Math.floor(this.maxExp * 1.35);

      // 抽取三选一卡牌
      const options = this.drawRandomCards(3);
      onLevelUp(this.level, options);
    }
  }

  /**
   * 随机抽取 3 张不重复超频卡牌
   */
  public drawRandomCards(count = 3): OverclockCard[] {
    const available = OVERCLOCK_POOLS.filter((c) => !this.activeUpgrades.has(c.id));
    const pool = available.length >= count ? available : OVERCLOCK_POOLS;
    const shuffled = [...pool].sort(() => 0.5 - Math.random());
    return shuffled.slice(0, count);
  }

  /**
   * 装备超频卡牌
   */
  public applyUpgrade(cardId: string): void {
    this.activeUpgrades.add(cardId);
  }

  public reset(): void {
    for (const o of this.orbs) {
      this.scene.remove(o.mesh);
    }
    this.orbs.length = 0;
    this.level = 1;
    this.currentExp = 0;
    this.maxExp = 100;
    this.activeUpgrades.clear();
  }
}
