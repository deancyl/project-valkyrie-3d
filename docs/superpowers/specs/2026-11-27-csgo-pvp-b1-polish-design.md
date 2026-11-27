# 模块 B1：CS:GO 5v5 爆破漏洞清零与画面重塑设计（方案 B）

> 日期：2026-11-27
> 目标：在不影响 Wave PVE 玩法的前提下，彻底清除模块 B1 对局漏洞、提升 Bot 对抗与交互手感，并将爆破地图地面/墙体/中路钢门/体积烟雾/3D 世界标重塑至现代战术水准。

## 1. P0 漏洞修复清单
- **全自动武器连射**：PVP 主循环补齐 `isFiring && weaponMgr.getConfig().isAutomatic` 持续射击驱动。
- **物理碰撞基准统一**：`Space` 跳/翻越、`C` 蹲/滑铲、`Z` 卧倒统一传入 `this.activeMap`。
- **HE 手雷归属与无友伤**：`GrenadeSystem` 追踪 `throwerId` / `throwerTeam`，HE 跳过友军伤害并将击杀/赏金精准计入真实投掷者。
- **装/拆包独占锁与位移/阵亡重置**：`activePlanterId` / `activeDefuserId` 同一时间仅允许 1 人推进进度；移动超出 `0.65m`、离开交互范围或交互者阵亡立即归零重置。
- **观战防穿模与结算解锁鼠**：FPS 观战隐藏被观战队友 `rig.root`，切换/新回合自动恢复；进入 `match_end` 立即释放鼠标锁定并阻止画布误锁。
- **PVP 输入严格隔离与快速买枪**：屏蔽 PVP 下数字键/滚轮穿透至 Wave 分支；买枪弹窗支持 `1~9` 快捷键直购；买枪/观战/结算阶段禁止开镜与滚轮切枪。

## 2. P1 实战手感与 Bot 协同
- **Bot 防重叠分离力**：`moveBotStep` 叠加 `1.15m` 同伴分离推力与包点分散目标偏移。
- **Bot 距离衰减枪声**：`SoundEngine.playGunshot(type, volumeScale)` 支持按距离衰减的 Bot 枪声回放。
- **击杀反馈与冻结快跳**：PVP 击杀接通 `gameFeel.triggerKillConfirm`，按 `F4` 可立即结束准备冻结期。

## 3. P2 画面与战场态势重塑
- **爆破地面与墙体材质**：程序化沙漠混凝土石板贴图 + Sobel 法线替换麻袋布；墙体按米数动态 World-Space UV 缩放并加混凝土压顶；中路双门配工业钢板铆钉、黄黑警戒条与门梁门框；补足 `A →` / `← B` 喷漆标、包点遮阳桁架与外围建筑剪影。
- **羽化体积烟雾云团**：`GrenadeSystem.spawnSmokeCloud` 改用软边灰白羽化 `THREE.Sprite` 集群 + 柔和中心核，保留 `15s` 持续时间与 `isRayBlockedBySmoke` AI 视线封锁。
- **3D 世界空间标**：`PvpHud` 池化投影存活队友头顶柔和蓝标、A/B 包点定位标与 C4 告警标。
