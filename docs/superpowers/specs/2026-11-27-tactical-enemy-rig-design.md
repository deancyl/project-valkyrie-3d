# 战术人形敌人重构设计文档（Tactical Humanoid Enemy Rig）

- **日期**：2026-11-27
- **状态**：已批准并启动实施
- **前置基线**：[2026-11-27-tactical-foundation-design.md](2026-11-27-tactical-foundation-design.md)（模块 A 已完成，下一步衔接模块 B CS:GO PVP 与模块 C Far Cry 5）

---

## 1. 目标、非目标与红线

### 目标
1. 彻底清除早期赛博原型的科幻占位怪（悬浮球 `drone`、无腿浮空方块 `shield_mech`、悬空八面体 `BossMech` 及滑步方块兵 `soldier`），全面统一为 **100% 纯人类写实战术军武阵营**。
2. 构建一套高精多关节、程序化 PBR 材质、带完整骨骼动画的通用人形骨架工厂 `TacticalHumanoidRig`，通过预设表同时派生当前 4 类波次兵种，并为 **模块 B（CS:GO CT/T）** 与 **模块 C（Far Cry 5 邪教/雇佣兵）** 预留换装涂装接口。
3. 落地 **真网格分部位命中与弱点暴击**、**三态警戒视觉提示**（巡逻 / 警戒 / 交火）以及 **0.6s 物理倒地退场**，并堵死性能、射线穿透与碰撞寻路漏洞。

### 非目标
- 不在本轮引入外部第三方 `.glb`/`.vrm` 敌人资产。
- 不在本轮扩张新 AI 职责兵种（如狙击手、无人机遥控兵等，保留现有 4 个波次槽位做精做透）。
- 不在本轮提前实现模块 B 的多人网络同步或拆弹回合规则。

### 硬性红线
1. **视觉与受击分离**：全身精细装饰小件禁用射线检测（`raycast = no-op`），仅 6~7 个明确判定体（`enemy_head`、`enemy_torso`、`enemy_limb`、`front_shield`、`enemy_weakpoint`、`boss_eye`、`boss_weakpoint`）参与射线，保证同屏 20+ 敌兵 60fps 稳帧且不挡爆头线。
2. **绝不穿墙伤人 / 穿模**：冲锋兵（原 `drone` 槽位）与地面化 Boss 必须全量接入 `TacticalWorld` 的地面高度贴合、水平碰撞修正、`±50°` 绕障与 `hasLineOfSight` 射击/迫击炮遮挡校验。
3. **无材质串色与显存泄漏**：静态几何体与阵营贴图全局缓存复用；护目镜/指示灯使用 3 套共享状态材质按需切换赋值，严禁单兵修改共享材质颜色污染全场。
4. **死亡即脱离结算**：敌兵受致命一击瞬间置 `isDead = true` 并在 `enemies` 中失效、立即清除碰撞与射线命中资格，倒地动画由独立轻量列表托管 `0.6s` 后销毁。
5. **向后接口兼容**：保留现有 `WaveManager`、`SkillSystem`、`CyberHud`、`verify_systems.mjs` 依赖的关键外部签名与状态字段。

---

## 2. 技术路线选择

选定 **方案 1（推荐 / Dopamine 最优解）：单一参数化「通用战术人形骨架工厂 (`TacticalHumanoidRig`)」**。

- **方案 1（选定）**：新建 `src/game/entities/TacticalHumanoidRig.ts`，以单一层级骨骼树 + 全局共享几何体/PBR贴图集 + 数据驱动的 `HumanoidPreset` 派生全部 4 类兵种及未来 PVP/开放世界阵营皮肤。代码零重复、可测试性强、内存与 DrawCall 可控。
- **方案 2（4 套独立硬编码模型函数）**：`soldier` / `rusher` / `riot` / `boss` 各写一套四肢与动画函数，逻辑高度重复且后续做 CS:GO CT/T 需推翻重写，已淘汰。
- **方案 3（导入外部第三方 `.glb` 士兵）**：受限于外部资产命名不统一、难以精确切分 `front_shield` / `enemy_head` / `enemy_weakpoint`，且与零外部大资源原则冲突，已淘汰。

---

## 3. 核心漏洞预防与专项优化清单

针对现代码库深度审计后，本次设计同步堵死以下 **10 处架构漏洞**：

1. **视觉件与 Hitbox 隔离（防 560+ Mesh 逐三角面掉帧）**：头盔夜视镜、腰包、护膝扣、防毒面具滤毒罐、枪械导轨/弹匣等次级细节件统一设 `mesh.raycast = () => {}`，每名敌人仅暴露 6~7 个主判定体参与子弹求交。
2. **穿透武器穿盾穿透链与观察口机制 (`main.ts` + `Weapons.ts`)**：`ShootRaycastResult` 新增可选 `hitZone?: 'head' | 'torso' | 'limb' | 'shield' | 'weakpoint'`。去重键由单一 `rootObj` 升级为 `${rootObj.uuid}:${hitZone === 'shield' ? 'shield' : 'body'}`，同时根查找优先读取 `hit.object.userData.enemyRoot`：
   - 同一士兵打中手臂与胸口只算 `:body` 一次（防双倍结算）；
   - 防爆盾 `front_shield` 实体仅遮挡胸腹主干，顶部微留头盔露出沿且下方露出小腿战靴，非穿透武器精准瞄头缝或修脚亦可直击；
   - 普通武器打中 `front_shield` 被钢盾阻挡（`0.12x` 刮痧 + 金属火花）；
   - 穿透武器（`AX-50` 或 `PIERCE_BEAM`）穿盾时消耗 1 次穿透，**跳过盾面 `0.12x` 扣血**，直接向盾后 `:body` 结算穿透伤害（`0.78x` × 部位倍率）；`M32A1` 榴弹爆炸依然直接破盾造成溅射伤害。
3. **暴击倍率封顶合并 & 取消 Boss 随机暴击**：
   - 修复冲锋兵原受限于 `enemy.type === 'soldier'` 无法爆头的漏洞，全人形兵种统一按 `hitZone === 'head'` 判定。
   - 规范部位倍率：`head = 2.6x`、`weakpoint = 1.8x`、`torso = 1.0x`、`limb = 0.75x`、`front_shield = 0.12x`（击中盾牌禁止触发随机暴击与流血粒子）。
   - 普通敌兵保留强化卡/30连击/子弹时间暴击机制，但与部位倍率同时触发时取 `Math.max(部位倍率, 卡牌暴击倍率)` 封顶，杜绝连乘溢出（不再出现 `6.24x` 一枪秒盾卫）。
   - **移除 `BossMech` 的 `28%` 纯随机暴击**：普通子弹打 Boss 同样按部位结算（`boss_eye` / `boss_weakpoint` 为 `1.8x` 真暴击，`torso = 1.0x`，`limb = 0.75x`；若触发 `FRENZY_HUNTER` 等强化卡暴击打中非弱点躯体，最高封顶 `1.35x`）；技能（EMP/Cryo）直伤沿用 `SkillSystem` 传参口径。
4. **取消 `drone` 豁免分支并统一 `'rusher'`** ：运行时 `EnemyType` 改为 `'rusher' | 'soldier' | 'shield_mech'`（保留 `spawnDrone()` 向后兼容别名转发至 `spawnRusher()`）。全面删除悬浮 `gy + 1.45`、`drone_ring` 与近身瞬间消失自爆逻辑，转为地面高机动突袭兵（`110 HP`、`6.2 m/s`）并全量受地形/掩体碰撞与视距限制；人类全员统一吃 `220` EMP 伤害。
5. **地面化 `BossMech` 寻路、抗控制、HUD 标高与榴弹轨迹**：
   - 为 `BossMech` 补齐 `setResolveCollisionFn`、`setBlockedCheckFn`、`setOnEnemyFireFn`：地面移速 `2.4 m/s`，交战停步距离 `16~24m`，转轮机枪每 `1.4s` 进行 5 连发压制（单发 `9` 伤、严格受 `hasLineOfSight` 掩体遮挡），同时肩部抬起抛射 4 条高弧线榴弹尾迹飞向地面红圈（完整保留墙体/屋顶掩体保护）。
   - **抗控制平衡**：地面 Boss 吃 `Cryo` 冰弹或 `FROST_NOVA` 时施加 **50% 强减速 + 附着寒冰脆弱（下一次碎冰攻击触发 1.5x 加伤并破冰）**，不被完全定身成木桩；吃 `EMP` 仅触发 `0.8s` 短暂失衡震荡而非 `3s` 完全瘫痪。
   - 修复 [CyberHud.ts](file:///d:/Google/Workspace/test/src/game/ui/CyberHud.ts#L716) 中 Boss 头顶标高从 `+4.2` 调整为 `+2.85`（贴合 ~2.35m 高重甲体型），并在 `main.ts` / `SkillSystem` 使用 Boss 地面胸心高度计算爆炸/冰弹距离。
   - 阵亡瞬间置 `isAlive = false` 立即允许波次结算，同时由内部队列驱动 `0.8s` 重甲轰然跪倒动画后再移出场景。
6. **枪口世界坐标真实发射点**：`TacticalHumanoidRig` 暴露 `muzzleSocket`，`Enemies` 与 `BossMech` 通过 `muzzleSocket.getWorldPosition()` 发射曳光弹，不再从躯干中心 `(x, y+1.05, z)` 喷火。
7. **坐标系左右手严格契约**：延续 Three.js `lookAt` 约定：**当地 `+Z` 为面朝前方、`+Y` 为正上方**，因此**角色右侧/右臂固定在 `-X`、左侧/左臂固定在 `+X`**，杜绝枪械与左手防爆盾镜像反转。
8. **单兵状态三态材质零串色与零泄漏**：预建 `PATROL`（暗青绿）、`ALERT`（琥珀橙）、`COMBAT`（猩红）、`BOSS_OVERDRIVE`（炙白橙红）四套共享发光材质，按兵切换 `visorMesh.material` 引用；全身其它迷彩/钢板 PBR 纹理在 [PbrTextures.ts](file:///d:/Google/Workspace/test/src/game/world/PbrTextures.ts) 缓存并在无真实 Canvas 的 Node 环境安全回退。
9. **死亡过渡隔离 (`dyingCorpses`)**：阵亡立即触发 `isDead = true`，移除 `targetMeshesBuffer` 与碰撞，仅由渲染辅助队列驱动 `0.6s` 膝盖跪倒/仰倒落地并在结束后 `scene.remove`。
10. **无头契约检查兼容**：所有含 `normalMap` / `roughnessMap` 的材质仅赋给带完整 `uv` 的标准几何体，确保 `verify_systems.mjs` 零材质/NaN 告警通过。

---

## 4. 4 大兵种与预留阵营规格表

所有单位均由 `TacticalHumanoidRig` 派生：

| 槽位 / 内部 `type` | 新写实定位 | 体格缩放 | 装具与剪影区分 | 主/副装备与弱点 | 战术行为 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`rusher`（兼容 `spawnDrone` 别名）** | 高速轻甲突击兵（`110 HP`） | `0.94×` 精干敏捷 | 战术鸭舌帽/巴拉克拉法面罩、轻型 chest-rig 胸挂、护膝短靴 | 紧凑型 MP5/UMP 式短冲锋枪；全人形统一 `enemy_head` (2.6×) | 高移速 (`6.2 m/s`) 绕掩体侧翼突进，`12m` 内快速短点射（`8` 伤/发，受 `canSee` 门控） |
| **`soldier`** | 常规战术步枪兵（`180 HP`） | `1.00×` 标准 | FAST 战术头盔 + 可翻下双筒 NVG + 插板背心 + 无线电背包 + 护膝军靴 | M4/SCAR 风格全尺寸突击步枪；`enemy_head` (2.6×) / `enemy_torso` (1.0×) / `enemy_limb` (0.75×) | 巡逻 → 听声/目击警戒扫视 → 交火侧移与掩体对射 |
| **`shield_mech`** | 防爆特勤盾兵（`520 HP`） | `1.12×` 敦实 | 重型全覆面防爆盔 + 加厚护肩护胫 | **左手 (`+X`)** 实体合金防爆钢盾 `front_shield`（顶部微留头盔沿与下缘护胫空隙）；右手持战术冲锋手枪；**背部散热供弹罐** `enemy_weakpoint` (1.8×) | 稳步举盾正面对推，`14m` 内低频侧翼探枪点射（`10` 伤/发）+ `3m` 近战盾击重砸（`38` 伤）；弱点在露出的脚/头缝、穿透狙击或绕背 |
| **`BossMech`（第 5/10 波）** | 重装防爆机枪头目（Juggernaut，`2600 HP`） | `1.32×` 高大魁梧（~2.35m） | EOD 全覆爆破重盔（红色全景光学镜 `boss_eye`）+ 高领护颈 + 厚重层叠肩甲 + 重型背部弹链背包（核心 `boss_weakpoint` + 双天线） | 双手端持六管 M134 式重型转轮机枪 + 右肩三联装 40mm 迫击炮发射巢 | 地面避障稳步逼近（`2.4 m/s`，交战距 `16~24m`），转轮机枪每 `1.4s` 进行 5 连发压制（单发 `9` 伤、受 `hasLineOfSight` 阻挡），定期抬肩发射 4 发高抛迫击榴弹落向红圈；`hp < 65%` / `< 30%` 护目镜与背包核心过载发亮并开启散热鳍片外翻 |

### 模块 B / C 预留配置接口 (`FactionPalette`)
- `tactical_camo`（默认林地/FOB 雇佣兵涂装）
- `pmc_dark`（重装盾兵 / 夜间精英）
- `cs_ct`（深藏青战术防弹服 + 蓝灰头盔，留给模块 B）
- `cs_t`（沙褐/土黄夹克 + 战术胸挂 + 头套/无盔，留给模块 B）
- `farcry_cult`（暗红拼接/做旧猎装工装，留给模块 C）

---

## 5. 程序骨骼层级与状态动作机

### 骨骼树结构（局部坐标系：`+Z` 前，`-X` 右，`+X` 左）
```text
root (enemy.mesh, 地面基准 y=0)
 └─ hipsPivot (y = 0.92)
     ├─ leftLeg (x = +0.11): thighPivot → shinPivot → boot
     ├─ rightLeg (x = -0.11): thighPivot → shinPivot → boot
     └─ torsoPivot (防弹胸甲、弹匣袋、后背背包/弱点罐)
         ├─ neckPivot → headPivot (enemy_head / 头盔 / visorMesh 三态灯条)
         ├─ rightShoulder (x = -0.22) → upperArm → forearm → weaponSocket (主武器 + muzzleSocket)
         └─ leftShoulder (x = +0.22) → upperArm → forearm → offhandSocket (双手托枪握点 / 防爆钢盾 front_shield)
```
*(Boss 额外包含 `shoulderMortarPivot` 用于发射高抛榴弹时的仰起动作。)*

### 状态机驱动（`TacticalHumanoidRig.updateAnimation(delta, state)`）
1. **移动步态**：`hipsPivot` 随 `moveSpeed` 做垂直双倍频起伏；左右腿髋与膝关节做自然弯曲迈步相位差（前跨屈膝、后蹬展膝）。
2. **三态感知联动**：
   - `unaware`：巡逻松弛低枪姿（枪口斜向地面 `~25°`），`visorMat = VISOR_PATROL`（暗绿微光）。
   - `alert`：戒备抬枪搜寻（枪口抬平，`headPivot` 与 `torsoPivot` 左右平滑摆头搜视），`visorMat = VISOR_ALERT`（琥珀橙警光）。
   - `combat`：标准作战举枪锁敌（双肩前探、枪口水平指敌，`shootRecoil` 击发后坐回弹），`visorMat = VISOR_COMBAT`（猩红传感光）。
   - `shield_mech` 在 `combat` 时左臂将钢盾收正护胸前、右臂从右侧 (`-X`) 侧翼探枪点射。
3. **受击顿挫与阵亡倒地**：
   - 受击不再让整个人绕脚底斜倒，而是驱动 `torsoPivot.rotation.x` 与 `headPivot.rotation.x` 局部瞬间后仰顿挫并在 `0.16s` 内回正。
   - 阵亡后由 `updateDying(delta)` 在 `0.6s` 内先跪膝再向后倾覆倒地并顺带抛落/倾倒盾牌与武器。

---

## 6. 影响文件规划（精简收口）

| 文件 | 改动职责 |
| :--- | :--- |
| [src/game/world/PbrTextures.ts](file:///d:/Google/Workspace/test/src/game/world/PbrTextures.ts) | 新增战术迷彩织物与哑光防弹装甲两套程序 PBR 纹理集（带缓存） |
| `src/game/entities/TacticalHumanoidRig.ts` (**新建**) | 通用人形骨架工厂、`UnitPreset` 阵营预设表、三态动画驱动、枪械/钢盾/背包模型拼装、射线命中体代理隔离 |
| [src/game/entities/Enemies.ts](file:///d:/Google/Workspace/test/src/game/entities/Enemies.ts) | 移除旧方块/球体怪建模与浮空自爆；接入 `TacticalHumanoidRig`；`drone` 槽位升级为 `rusher`（保留 `spawnDrone` 向后别名兼容或同步替换）；接入真枪口位置、`hitZone` 伤害结算与 `0.6s` `dyingCorpses` 过渡 |
| [src/game/entities/BossMech.ts](file:///d:/Google/Workspace/test/src/game/entities/BossMech.ts) | 改为地面重装 Juggernaut Boss：接入 `TacticalHumanoidRig` (`1.32×` 重甲 + 加特林 + 肩炮)、地面绕障碰撞、机枪扫射、高抛榴弹飞道可视化及 2/3 阶段过载变形发光 |
| [src/game/combat/Weapons.ts](file:///d:/Google/Workspace/test/src/game/combat/Weapons.ts) | `ShootRaycastResult` 扩展可选 `hitZone` |
| [src/game/combat/WaveManager.ts](file:///d:/Google/Workspace/test/src/game/combat/WaveManager.ts) | 为 `BossMech` 接线碰撞/阻挡/开火回调，按当前波次调用冲锋兵/步枪兵/盾兵 |
| [src/game/combat/SkillSystem.ts](file:///d:/Google/Workspace/test/src/game/combat/SkillSystem.ts) | 同步 `rusher`/`drone` 类型 EMP 伤害口径与地面 Boss 距离判定 |
| [src/game/ui/CyberHud.ts](file:///d:/Google/Workspace/test/src/game/ui/CyberHud.ts) | 雷达/图例适配冲锋兵与防爆盾兵样式，修正地面 Boss 血条高度（`+2.85`） |
| [src/game/main.ts](file:///d:/Google/Workspace/test/src/game/main.ts) | 升级射线 `hitZone` 提取与盾牌穿透规则、`userData.enemyRoot` 定位、移除 Boss `28%` 纯随机暴击、接线地面 Boss 开火回调与高度调整 |

---

## 7. 验收标准

1. `npm run build` 零错误通过；
2. 更新并运行会话契约测试脚本（`scratch/verify_systems.mjs`），全量通过，新增检查覆盖：
   - 4 类人形单位均含完整关节层级、合法 UV/材质与非零 `NaN` 几何体；
   - 装饰性网格已禁用 `raycast`，核心 `hitZone` 命名准确；
   - `rusher` 不再漂浮或穿墙，真枪口位置有效，受击部位倍率（`head 2.6×` / `torso 1.0×` / `limb 0.75×` / `shield 0.12×` / `weakpoint 1.8×`）及穿透盾牌跳过盾面直接打身躯的伤害结算精确；
   - 地面 `BossMech` 接入障碍物避让与迫击炮掩体格挡、50% 冰冻抗性减速、2/3 阶段切换过载发光与鳍片；
   - `isDead` 瞬间脱离 `enemies` 不卡波次，阵亡尸体动画结束后完整移出 `scene`。
3. 沿用既有无头 Chrome CDP 链路实机运行与截图核检：4 种兵种同屏外观（冲锋兵、步枪兵、防爆盾兵、地面 Juggernaut Boss）、三态护目镜色彩区分、倒地阵亡动作，以及控制台零报错。
