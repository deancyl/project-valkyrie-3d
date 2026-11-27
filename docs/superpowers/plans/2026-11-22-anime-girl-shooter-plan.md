# 3D 美少女枪战游戏 (Project Valkyrie) 实现方案与工序

> **For agentic workers:** REQUIRED SUB-SKILL: Use native execution on Windows with dopamine token efficiency and verification-before-completion. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个在 HTML 浏览器中流畅运行（Three.js/WebGL）、具备精细二次元美少女建模、顶尖射击手感、智能敌人波次与完整 Web Audio 音效的 3D 第三人称枪战游戏（TPS）。

**Architecture:** 采用高内聚、低耦合的模块化设计：
- `render/`: 二次元 Cel-Shading 卡通着色器管线与轮廓线渲染；
- `character/`: 高精细程序化二次元美少女网格构建、骨骼姿态、发丝弹簧物理与枪械联动动画；
- `combat/`: 4 大特色枪械、弹道光束、后坐力恢复、枪口火光与抛壳；
- `entities/`: 敌人 AI 状态机（巡航蜂、能量突击兵、重盾战甲、多阶段 BOSS）；
- `audio/`: 纯 Web Audio 声音合成引擎（射击、命中 Ding、爆炸、换弹、背景音轨）；
- `feedback/`: 击中停顿、3D 伤害跳字、多轴震屏、动态准星；
- `ui/`: 赛博科技感二次元 HUD、雷达小地图、连击评级（SSS）、波次升级商店。

**Tech Stack:** Three.js (r183+), TypeScript, Vite, Web Audio API, Canvas 2D / WebGL 2.0.

**Spec:** `docs/superpowers/specs/2026-11-22-anime-girl-shooter-design.md`

## Global Constraints
- 必须基于现有 Vite + TypeScript + Three.js 体系，确保 100% 离线自闭环运行（无外部 CDN 丢失风险）。
- 代码必须通过严格的 `npm run build` TypeScript 类型检查，0 错误，0 警告阻断。
- 保证 60 FPS 顺滑运行，手感顺滑灵敏，支持鼠标瞄准锁定（Pointer Lock）。
- 遵从 Windows 命令行与脚本规范，严禁未经验证的 Bash 指令。

## Review Focus
1. Pointer Lock 鼠标锁定与越肩视角旋转平滑度，避免翻转畸变（Pitch 限制在 -80° 至 +80°）；
2. 射线检测（Raycast）在开镜 ADS 和后坐力扩散下的准确度；
3. 二次元美少女网格几何体合并与材质优化，保证多重光源与阴影下不掉帧；
4. Web Audio 自动播放策略限制防御（用户首次点击时平滑 `audioCtx.resume()`）；
5. 敌人出生、寻路、受击碰撞判定与波次结算的死锁防御。

---

### Task 1: 纯 Web Audio 音效合成引擎与环境氛围 (SoundEngine)
**Files:**
- Create: `src/game/audio/SoundEngine.ts`
- Test: `src/game/audio/SoundEngine.test.ts` (独立验证脚本/测试)

- [x] **Step 1: 实现 SoundEngine 类**
  包含：`playGunshot(type)`, `playHitmarker(isCrit)`, `playEmptyMag()`, `playReload()`, `playExplosion()`, `playDash()`, `playPickup()`, `playBossAlert()`, 以及轻量合成背景赛博音乐 BGM 生成器。
- [x] **Step 2: 验证音频上下文在交互后自动启动，无未捕获异常**

---

### Task 2: 二次元卡通着色器管线与材质库 (Toon Cel-Shading Pipeline)
**Files:**
- Create: `src/game/render/CelShader.ts`
- Create: `src/game/render/AnimeTextures.ts`

- [x] **Step 1: 实现动态二次元眼睛、高光与战术面料纹理生成器 (Canvas 2D 过程化纹理)**
- [x] **Step 2: 实现 Cel-Shading 材质增强 (三阶漫反射渐变、动漫高光带、边缘发光 Rim Light、反向法线外扩轮廓线 MeshOutline)**

---

### Task 3: 高精细 3D 二次元美少女主角建模与动作系统 (AnimeGirlModel)
**Files:**
- Create: `src/game/character/AnimeGirlModel.ts`

- [x] **Step 1: 构建二次元美少女高精度网格体系**
  - 头部：二次元动漫脸型、发光大眼、睫毛、脸颊红晕；
  - 发型：层次感前刘海、侧发束与动态双马尾，挂载惯性物理摆动（Spring Physics）；
  - 服饰：女武神赛博战甲（修身战术服、护肩、能量核心、百褶战术裙、武装腰带、合金战靴）；
  - 姿态骨骼：支持脊柱俯仰、头部朝向、手臂握枪据枪姿态。
- [x] **Step 2: 实现完整动作状态机**
  Idle 呼吸摆动、Run 顺滑奔跑踏步、Aim 瞄准偏转、Shoot 后坐力回冲、Tactical Roll 360° 翻滚。

---

### Task 4: 枪战系统、4 种武器与物理弹道 (Weapons & Ballistics)
**Files:**
- Create: `src/game/combat/Weapons.ts`
- Create: `src/game/combat/Projectiles.ts`

- [x] **Step 1: 实现 4 种武器数据与模型**
  - AR 突击步枪、SG 霰弹枪、Railgun 狙击炮、Plasma 等离子轰炸炮。
- [x] **Step 2: 实现弹道轨迹、枪口火光、动态点光源与抛壳粒子**
- [x] **Step 3: 实现瞄准缩放 (ADS)、后坐力抬升与自适应回中算法**

---

### Task 5: 敌人 AI、波次生成与 BOSS 战斗 (Enemies & Boss)
**Files:**
- Create: `src/game/entities/Enemies.ts`
- Create: `src/game/entities/BossMech.ts`
- Create: `src/game/combat/WaveManager.ts`

- [x] **Step 1: 实现 3 种常规敌人：自爆飞行蜂、战术突击步兵、重装持盾机兵**
- [x] **Step 2: 实现第 5/10 波领主级空中机甲 Boss，包含激光扫射与能量弹幕**
- [x] **Step 3: 实现波次管理、战场掉落物（医疗包、弹药箱、超载芯片）**

---

### Task 6: 打击感手感引擎与 3D 战斗反馈 (GameFeel & Combat Feedback)
**Files:**
- Create: `src/game/feedback/GameFeel.ts`

- [x] **Step 1: 实现 3D 空间伤害飘字（Crit 暴击金色特效）**
- [x] **Step 2: 实现微冻结 (Hit-Stop)、准星动态扩散、击中标记 (Hitmarker)**
- [x] **Step 3: 实现多频震屏系统 (Trauma-based screen shake)**

---

### Task 7: 赛博科幻竞技场与全息环境 (Arena Environment)
**Files:**
- Create: `src/game/world/CyberArena.ts`

- [x] **Step 1: 构建未来风竞技场地表、能量护栏、战术掩体箱与跳跃平台**
- [x] **Step 2: 配置柔和阴影、霓虹光晕条、全息光柱与环境光照**

---

### Task 8: 顶尖二次元科幻 HUD、雷达小地图与主入口装配 (UI & Main Entry)
**Files:**
- Modify: `index.html`
- Create: `src/game/ui/CyberHud.ts`
- Create: `src/game/main.ts`
- Modify: `src/style.css`

- [x] **Step 1: 编写未来科技感 UI，包含血量/护盾条、动态武器轮盘、雷达小地图、连击数 SSS 评级、波次横幅、升级技能商店**
- [x] **Step 2: 组装整个游戏主循环，整合键鼠输入控制、相机插值、技能触发（E 键子弹时间、Space 翻滚、Shift 冲刺）**
- [x] **Step 3: 运行 `npm run build` 进行全栈类型与打包构建验证**
- [x] **Step 4: 启动本地游戏服务并验证 60FPS 顺滑运行**
