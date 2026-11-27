# 模块 B1 设计文档：CS:GO 风格 5v5 战术爆破竞技（PVP）

- **日期**：2026-11-27
- **状态**：已确认并启动实施
- **前置基线**：模块 A（`TacticalWorld` 底座）与纯人类战术人形骨架（[TacticalHumanoidRig.ts](../../../src/game/entities/TacticalHumanoidRig.ts)）

---

## 1. 目标、非目标与红线

### 目标
1. 在不破坏现有 PVE 波次生存模式的基础上，通过启动菜单入口提供独立 **CS:GO 5v5 爆破竞技（B1 离线战术 Bot 版）**，状态与指令解耦以便后续无缝拓展 B2 WebSocket 真人联机。
2. 搭建独立对称的 **三线 A/B 双包点爆破专图（`BombDefusalMap`）**（CT 北出生点、T 南出生点、A 大、中路双开门、B 洞、A/B 爆破区及 22+ 寻路路点图），复用黄金时刻光照与 `TacticalWorld` OBB 物理。
3. 实现完整 CS:GO 短赛制爆破规则：BO13 先赢 7 局、第 6 局半场换边重置 `$800` 手枪局、冻结期（6s）/出生区买枪窗（15s）、完整经济连败补偿与击杀赏金、C4 下包（3.2s）/倒计时引爆（40s）/拆包（无钳 7.0s，有钳 3.5s）、烟雾弹（真遮挡 AI 视线）/闪光弹（视线+朝向致盲）/高爆手雷（OBB 遮挡衰减）、阵亡队友观战跟随，以及默认锁定第一人称（支持菜单放开 `V` 键切换）。

### 非目标（留给 B2 / 模块 C）
- WebSocket 局域网/服务端权威多人联机房间同步（B2）。
- 开放世界大地图与载具/据点解放（模块 C）。

### 硬性红线
1. PVE 波次生存模式（武器 1-4、Q/G/E/T 技能、商城、大地图、契约检查 1-10）必须 100% 保持正常。
2. `BombDefusalMap` 所有出生点、包点中心与寻路路点禁止与任何障碍物 OBB 重叠；烟雾弹必须真正阻断 Bot 视距枪线。
3. 回合切换与半场换边时严格清理残留手雷、烟雾、C4 与阵亡尸体，不跨局泄漏网格或幽灵命中。

---

## 2. 架构与接口摘要

- `src/game/world/TacticalWorld.ts`：导出 `TacticalArenaLike` 接口，供 `PlayerController`、`CameraController`、`CyberArena`、`BombDefusalMap` 共享。
- `src/game/world/CyberArena.ts`：抽取 `mapGroup` 承载波次战区地形与建筑，保留全局太阳光/环境光/天空穹顶/尘埃在 `scene` 根上，新增 `setVisible(visible)`。
- `src/game/combat/Weapons.ts` & `SoundEngine.ts`：新增 `'pistol'` 与 `'smg'` 武器（保持波次 `WEAPON_ORDER` 为 `['ar','sg','railgun','plasma']` 不变），新增 `allowedWeapons` 限购过滤与 `configurePvpLoadout` / `resetWaveMode`，新增 C4 蜂鸣、闪光弹、烟雾嘶鸣、回合号角音效。
- `src/game/pvp/PvpTypes.ts`：PVP 常量、经济表、购买目录、快照类型（`PvpMatchSnapshot`）。
- `src/game/pvp/BombDefusalMap.ts`：实现 `TacticalArenaLike`，构建三线双包点对称地图及路点 Dijkstra 寻路。
- `src/game/pvp/GrenadeSystem.ts`：抛物线碰撞反弹、15s 体积烟雾球群与 `isRayBlockedBySmoke`、闪光致盲与 HE 爆伤回调。
- `src/game/pvp/PvpMatchManager.ts`：5v5 10 人状态机、经济/半场/胜负/C4 状态流转、Bot 购买与攻防/下包/拆包 AI、观战目标管理。
- `src/game/ui/PvpHud.ts` & `CyberHud.ts` & `index.html` & `src/style.css` & `src/game/main.ts`：双模式启动入口、顶部比分/C4、击杀播报、买枪弹窗 `[B]`、`[TAB]` 计分板、闪光白屏、观战条及模式雷达切换。
