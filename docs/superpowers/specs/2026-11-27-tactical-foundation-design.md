# 模块 A 设计文档：公共战术底座（Tactical Foundation）

- **日期**：2026-11-27
- **状态**：已确认并实施
- **全局路线顺序**：模块 A（公共战术底座） → 模块 B（CS:GO 式 PVP 竞技） → 模块 C（Far Cry 5 式开放世界）

---

## 1. 目标、非目标与红线

### 目标
1. 让场景中的每一处障碍物、建筑和野战草丛真正参与攻防博弈：敌我子弹遮挡、视线遮挡（LOS）、翻越矮障（Vault）、抓边攀爬（Mantle）、站/蹲/卧三态身位、藏身后敌人搜寻与脱战。
2. 建立一套纯数学、可复用的底层接口（`TacticalWorld`），同时支撑下一步 CS:GO PVP 服务端规则校验与后续 Far Cry 5 开放世界分块加载。
3. 支持一/三人称随时切换（含第三人称防穿模与 PVP 锁定第一人称接口）。

### 非目标（留给模块 B / C）
- 多人联机服务端同步、经济系统与拆弹回合逻辑（模块 B）。
- 大地形流式分块、多据点解放、消音器/背后处决/投掷诱饵、载具驾驶与建筑破坏（模块 C）。

### 红线
1. 敌人严禁穿墙扣血或全图实时透视玩家坐标。
2. 翻越/攀爬严禁将玩家卡入障碍物内部或推穿地图地面。
3. 第三人称靠墙镜头严禁穿模黑屏；第一人称严禁出现角色头部或头发遮挡准星。
4. 现有作战区建筑位置与核心玩法入口保持可用。

---

## 2. 技术路线选择

对比了三种方案后选定 **方案 1（轻量化战术物理 + 独立感知模块）**：
- **方案 1（选定）**：在 `CyberArena` 之上抽出独立纯数学模块 `TacticalWorld`（带 Y 轴旋转的 OBB 碰撞盒 + Slab 射线相交 + 地形步进采样 + 3m 草丛空间哈希格），零新增重型依赖，帧率稳、无卡角抖动，且纯数学逻辑可直接复用于 PVP 服务端与开放世界。
- **方案 2（`three-mesh-bvh`）**：三角面精确碰撞在斜坡/接缝处调试成本高，且难以在轻量 PVP 服务端复刻。
- **方案 3（`Rapier3D` WASM）**：引入 WASM 包体和双份状态同步复杂度，前期过重。

---

## 3. 子系统设计规格

### A1. 战术世界与精准碰撞层（`src/game/world/TacticalWorld.ts` + `CyberArena.ts`）
- 定义 `Stance`（`'stand' | 'crouch' | 'prone'`）、`ObstacleTags`、`OrientedBox`、`TacticalObstacle`、`TraversalCandidate`、`WorldRayHit`。
- 障碍物语义分级：
  - 矮掩体（水泥防撞墩、沙袋、弹药箱）：`canVault = true, canMantle = false, walkableTop = true, blocksLos = true, blocksBullets = true`
  - 中高台（HESCO 防爆墙、发电机、装甲越野车）：`canMantle = true, walkableTop = true, blocksLos = true, blocksBullets = true`
  - 单/双层集装箱：`canVault = false, canMantle = true, walkableTop = true, blocksLos = true, blocksBullets = true`
  - 树干/岩石/雷达底座：不可翻越不可攀爬但挡路挡子弹挡视线；铁丝网仅挡路但可穿透视线与子弹。
- `GrassConcealmentGrid`：为野外 960 株草丛建立 3m 空间格，输出隐蔽系数（站 `0`、蹲 `0.45`、卧 `0.80`；贴近掩体卧倒至少 `0.25`，上限 `0.85`）。

### A2. 写实战术机动与三态身位（`PlayerController.ts` + `AnimeGirlModel.ts` + `Weapons.ts`）
- 取消无敌翻滚与二段跳，单段写实跳 `vel.y = 8.4`（约 1.1m）。
- 三态身位：站立（高 `1.65m` / 眼高 `1.48m` / 移速 `6.8`，疾跑 `10.5`）、`C` 蹲伏（`1.12m` / `0.98m` / `4.0`，后坐与散布 `0.78x`；疾跑按 `C` 触发 `0.55s` 短距战术滑铲）、`Z` 卧倒（`0.48m` / `0.38m` / `1.85`，后坐与散布 `0.55x`；起身校验 `hasHeadroomAt`）。
- 按 `Space` 智能探测并执行 `Vault`（`0.36s` 跨过矮掩体，对面受阻则降级上顶面）或 `Mantle`（`0.52s` 抓边拉上高台/集装箱），并在 `AnimeGirlModel` 驱动卧倒匍匐、翻越跨障、攀爬拉升骨骼动作。

### A3. 一/三人称切换与防穿模摄像机（`CameraController.ts` + `main.ts`）
- `V` 键切换 `tps` / `fps`（保留 `lockedViewMode` 给模块 B PVP 锁定第一人称）；原“切换外观”改绑 `U` 键。
- TPS 使用 `raycastWorld(..., 'camera')` 弹簧臂碰墙前拉（留 `0.22m` 缓冲），并随站/蹲/卧平滑压低机位。
- FPS 隐藏 `heroineRoot` 防穿帮，将 `weaponMgr.weaponMeshGroup` 重挂到相机下 `fpsWeaponMount` 右下角第一人称持枪位。

### A4. 敌人三态感知、真弹道遮挡与 HUD 反馈（`Enemies.ts` + `CyberHud.ts` + `index.html` + `style.css`）
- 敌人感知状态：`unaware`（巡逻） → `alert`（搜寻 `lastKnownPos`，`5~6s` 无果后脱战退回 `unaware`） → `combat`（视锥/视距+`hasLineOfSight` 确认后才开火）。
- 玩家开枪（`36m`）与疾跑（`10m`）触发 `notifySound` 引向发声点。
- 开火前严格检测视线与障碍物遮挡，被掩体挡住时停火并左右 `±50°` 绕障寻找射界。
- 新增顶部 `#stealth-status`、准星下方 `#traversal-prompt`、左下角姿态徽章 `#stance-pill` 及 3D 敌人状态标记。

---

## 4. 验收标准
1. `npm run build` 零错误通过；
2. 自动化契约测试覆盖 `TacticalWorld`、`PlayerController`、`CameraController`、`EnemyManager` 核心不变量并全部 `PASS`；
3. 无头浏览器实机交互截图核对站/蹲/卧姿态、贴近掩体翻越提示、第一人称持枪与准星、靠墙防穿模及零控制台报错。
