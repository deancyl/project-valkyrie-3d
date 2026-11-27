# 战术人形敌人重构实施计划（Tactical Humanoid Enemy Rig）

> **For agentic workers:** Native execution in active Antigravity Windows workspace using `dopamine` + `verification-before-completion` discipline. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace all 4 placeholder enemy models (`drone`, `soldier`, `shield_mech`, aerial `BossMech`) with grounded, multi-jointed PBR tactical humanoid rigs (`TacticalHumanoidRig`) featuring part-based hit zones, 3-state visor/pose visual tells, physical dying collapse, and zero-GC/raycast optimization.

**Architecture:** Extract a single shared parametric skeletal rig & animation factory (`src/game/entities/TacticalHumanoidRig.ts`) backed by two cached procedural PBR material sets in `src/game/world/PbrTextures.ts` (`tactical_camo`, `armor_plate`) and faction presets (`tactical_camo`, `pmc_dark`, `cs_ct`, `cs_t`, `farcry_cult`). Refactor `Enemies.ts` and `BossMech.ts` onto ground collision/LOS-gated AI driving joint animations, wire hit-zone/pierce/crit-cap rules across `Weapons.ts` + `main.ts`, and update `WaveManager.ts`, `SkillSystem.ts`, and `CyberHud.ts`.

**Tech Stack:** TypeScript, Three.js (`MeshStandardMaterial`, `CanvasTexture`, Raycaster proxy isolation), Vite, Node contract harness (`esbuild` + `assert`), Headless Chrome CDP.

**Spec:** [docs/superpowers/specs/2026-11-27-tactical-enemy-rig-design.md](../specs/2026-11-27-tactical-enemy-rig-design.md)

## Global Constraints

- **100% Pure Humanoid Roster:** Eliminate hovering orb `drone`, legless box `shield_mech`, and floating octahedron `BossMech`; unify around `rusher` (`110 HP`, `6.2 m/s`, `12m` SMG burst, alias `spawnDrone`), `soldier` (`180 HP`), `shield_mech` (`520 HP`, `14m` pistol + `3m` bash), and grounded Juggernaut `BossMech` (`2600 HP`, `1.32x` scale, `2.4 m/s`, `16~24m` standoff, 5-round M134 burst + 4 arcing mortar salvos).
- **Local Coordinate Convention:** Three.js `lookAt` faces `+Z`, `+Y` up -> **Right arm/gun = `-X`**, **Left arm/riot shield = `+X`**.
- **Raycast Visual/Hitbox Isolation:** All small decorative meshes (`nvg`, pouches, straps, antennae, gun rails) MUST set `mesh.raycast = () => {}`; only `enemy_head`, `enemy_torso`, `enemy_limb`, `front_shield`, `enemy_weakpoint`, `boss_eye`, `boss_weakpoint` intersect rays.
- **Part Multipliers & Crit Cap:** `head = 2.6x`, `weakpoint = 1.8x`, `torso = 1.0x`, `limb = 0.75x`, `front_shield = 0.12x` (no blood, no random crits). Non-boss card crits combine via `Math.max(partMult, critMult)`. Boss disables random `28%` crits (`1.8x` real weakpoints only; card crits on body capped at `1.35x`).
- **Piercing Rule:** Dedupe key `${rootObj.uuid}:${hitZone === 'shield' ? 'shield' : 'body'}` with `userData.enemyRoot`; piercing weapons (`AX-50` / `PIERCE_BEAM`) passing through `front_shield` skip `0.12x` shield chip damage and deal `0.78x * partMult` behind the shield.
- **Resource & State Safety:** Shared static geometries & cached PBR textures with safe Node DOM guard; 4 shared visor emissive materials swapped by reference (`patrol`, `alert`, `combat`, `boss_overdrive`); lethal hits set `isDead = true` / `isAlive = false` immediately and animate corpse collapse (`0.6s` troops / `0.8s` boss) in a detached queue.

## Review Focus

1. Decorative details blocking headshots or causing per-shot CPU spikes (`mesh.raycast = () => {}` tested explicitly on every rig).
2. Piercing bullet hitting `front_shield` + body behind it vs arm + torso double-counting (tested with `seenKeys` + shield pierce contract).
3. Grounded `BossMech` passing through obstacles, firing M134 through barriers, or HUD marker floating at `+4.2` instead of `+2.85`.
4. Left/right arm mirroring (`-X` weapon / `+X` shield) and enemy tracers emitting from torso center instead of `muzzleSocket.getWorldPosition()`.
5. Corpse queue resurrecting on Cryo/EMP, eating splash damage, stalling `WaveManager`, or shared visor material tinting the whole battlefield red when one guard spots the player.

---

### Task 1: Tactical Camo & Armor Plate PBR Textures

**Files:**
- Modify: `src/game/world/PbrTextures.ts`
- Test: `scratch/verify_systems.mjs`

**Interfaces:**
- Produces: `PbrTextureLibrary.prototype.getTacticalFabricMaps(variant?: 'camo' | 'dark' | 'ct' | 't' | 'cult'): PbrMapSet | null`
- Produces: `PbrTextureLibrary.prototype.getArmorPlateMaps(): PbrMapSet | null`

- [ ] **Step 1: Add contract test expectations in `scratch/verify_systems.mjs` (deferred run until bundle update) or define assertions**
  - Verify `getTacticalFabricMaps('camo')` and `getArmorPlateMaps()` return valid objects when Canvas mock exists and do not throw when `document` is temporarily undefined.
- [ ] **Step 2: Implement cached `getTacticalFabricMaps(variant)` and `getArmorPlateMaps()` in `src/game/world/PbrTextures.ts`**
  - Add `if (typeof document === 'undefined') return null;` guard.
  - Generate lightweight `256x256` ripstop weave/camo fabric (`camo` woodland olive-tan, `dark` obsidian PMC, `ct` navy slate, `t` desert khaki-olive, `cult` oxblood-charcoal) + `normalMap` + `roughnessMap`, cached in `mapSetCache`.
  - Generate matte painted ballistic armor texture with subtle micro-scratches, panel seam borders, `normalMap`, and `roughnessMap`.

---

### Task 2: Parametric `TacticalHumanoidRig` Factory & State Animation Driver

**Files:**
- Create: `src/game/entities/TacticalHumanoidRig.ts`
- Test: `scratch/verify_systems.mjs`

**Interfaces:**
- Consumes: `PbrTextureLibrary` from `../world/PbrTextures`
- Produces:
  - `export type HitZone = 'head' | 'torso' | 'limb' | 'shield' | 'weakpoint'`
  - `export type FactionId = 'tactical_camo' | 'pmc_dark' | 'cs_ct' | 'cs_t' | 'farcry_cult'`
  - `export type RigRole = 'rusher' | 'soldier' | 'shield_mech' | 'boss'`
  - `export interface HumanoidPreset { role: RigRole; faction: FactionId; scale: number; helmetStyle: 'cap_mask' | 'fast_nvg' | 'riot_heavy' | 'eod_boss'; weaponStyle: 'smg' | 'rifle' | 'pistol_smg' | 'minigun'; hasShield: boolean; hasWeakpointPack: boolean; hasMortarPod: boolean; }`
  - `export class TacticalHumanoidRig` with properties `root: THREE.Group`, `muzzleSocket: THREE.Object3D`, `mortarSocket: THREE.Object3D`, `visorMeshes: THREE.Mesh[]`, `overdriveMeshes: THREE.Mesh[]`, `phaseFins: THREE.Object3D[]`, and methods `updateAnimation(delta: number, state: RigAnimState): void`, `updateDying(progress: number): void`, `setAlertVisual(state: 'unaware' | 'alert' | 'combat' | 'overdrive'): void`

- [ ] **Step 1: Define shared static geometry pools, 4 shared visor emissive materials (`VISOR_PATROL`, `VISOR_ALERT`, `VISOR_COMBAT`, `VISOR_OVERDRIVE`), and cached PBR faction material sets in `src/game/entities/TacticalHumanoidRig.ts`**
- [ ] **Step 2: Build strict coordinate-aligned skeletal hierarchy (`+Z` forward, `-X` right gun arm, `+X` left offhand/riot shield)**
  - `hipsPivot -> leftLeg (+X) / rightLeg (-X) [thighPivot -> shinPivot -> bootMesh('enemy_limb')]`
  - `torsoPivot ['enemy_torso' chest/pelvis + armor plates + pouches(raycast disabled)]`
  - `neckPivot -> headPivot ['enemy_head' / Boss 'boss_eye' + role-specific cap/FAST+NVG/heavy riot/EOD helmet]`
  - `rightShoulder (-X) -> rightUpperArm -> rightForearm -> weaponSocket` (role-specific SMG / Assault Rifle / Heavy Pistol / 6-barrel M134 Minigun + `muzzleSocket`)
  - `leftShoulder (+X) -> leftUpperArm -> leftForearm -> offhandSocket` (two-handed grip reach OR alloy ballistic `front_shield` with upper helmet crown & lower shins exposed)
  - Optional weakpoint pack (`enemy_weakpoint` / Boss `boss_weakpoint` glowing reactor/ammo drum) & Boss `shoulderMortarPivot` (`mortarSocket` + Phase 2/3 hinged heat fins).
  - Mark every hit-zone mesh with `userData = { hitZone, enemyRoot: root }` and set `mesh.raycast = () => {}` on every non-hitbox decorative detail mesh.
- [ ] **Step 3: Implement `updateAnimation(delta, state)`, `setAlertVisual(...)`, and `updateDying(progress)`**
  - Walking/strafing hip bob + opposite arm/leg swing + knee bend.
  - Role & alert pose blending: `unaware` low-ready patrol (`+0.38` rifle pitch), `alert` scanning yaw oscillation (`headPivot`/`torsoPivot`), `combat` high-ready aim (`weaponSocket`) + firing recoil kick + local torso/head flinch recovery (no whole-body foot-pivot tilt).
  - Boss `phase >= 2` unfolds `phaseFins` and switches `overdriveMeshes` / visor to bright overdrive red-orange.
  - `updateDying(p)` executes knee-buckle into backward collapse cleanly on ground (`hipsPivot.position.y`, torso/legs/arms/shield fall).

---

### Task 3: Refactor `EnemyManager` (`Enemies.ts`) to Pure Humanoid Squad

**Files:**
- Modify: `src/game/entities/Enemies.ts`

**Interfaces:**
- Consumes: `TacticalHumanoidRig`, `HitZone`, `FactionId` from `./TacticalHumanoidRig`
- Produces:
  - `export type EnemyType = 'rusher' | 'soldier' | 'shield_mech'`
  - `public spawnRusher(pos: THREE.Vector3, faction?: FactionId): Enemy`
  - `@deprecated public spawnDrone(pos: THREE.Vector3): Enemy` (forwards cleanly to `spawnRusher`)
  - `public spawnSoldier(pos: THREE.Vector3, faction?: FactionId): Enemy`
  - `public spawnShieldMech(pos: THREE.Vector3, faction?: FactionId): Enemy`
  - `public applyDamage(enemy: Enemy, damage: number, hitPoint: THREE.Vector3, hitDir: THREE.Vector3, isExplosive?: boolean, hitZone?: HitZone): { isDead: boolean; actualDamage: number; isHeadshot: boolean; isIceShatter: boolean; blockedByShield: boolean }`

- [ ] **Step 1: Replace legacy geometry/material builders in `Enemies.ts` with `TacticalHumanoidRig` creation**
  - Add `rig: TacticalHumanoidRig` and `shootRecoilTimer: number` on `Enemy`.
  - Add `dyingCorpses: Array<{ rig: TacticalHumanoidRig; timer: number; duration: number }>` queue updated in `update(delta, ...)`.
  - `rusher`: `hp: 110, speed: 6.2, attackRange: 12.0, attackCooldown: 0.24, colliderRadius: 0.55, height: 1.75`.
  - `soldier`: `hp: 180, speed: 3.9, attackRange: 19.0, attackCooldown: 1.7, colliderRadius: 0.6, height: 1.8`.
  - `shield_mech`: `hp: 520, speed: 2.3, attackRange: 14.0, attackCooldown: 1.35, colliderRadius: 0.78, height: 1.95`.
- [ ] **Step 2: Remove all hovering/drone branches (`gy + 1.45`, `drone_ring`, skip-collision, self-destruct disappearance)**
  - Ground `rusher` runs full terrain height + `moveWithAvoidance` + `resolveCollision` + `canSee` rapid SMG fire (`8` damage/shot).
  - Ground `shield_mech` fires low-cadence pistol/SMG side bursts (`10` damage/shot) inside `14m` with LOS and executes `38` damage heavy shield bash within `3.0m`.
- [ ] **Step 3: Implement accurate `hitZone` damage table, `muzzleSocket` firing, animation sync & `0.6s` dying collapse**
  - Update `applyDamage` to accept `hitZone`: `shield` takes `0.12x` unless `isExplosive` (no random bleed), `head` (any humanoid!) triggers headshot; fallback if `hitZone` omitted checks angle/head height safely.
  - On lethal hit (`hp <= 0`), set `enemy.isDead = true`, clear `emp_stun_ring`/`frozen_crystal`, transfer rig into `dyingCorpses` (`duration: 0.6`) instead of immediate `scene.remove`.
  - On firing, call `e.rig.muzzleSocket.getWorldPosition(this.tmpMuzzlePos)`.
  - Drive `e.rig.setAlertVisual(e.alertState)` and `e.rig.updateAnimation(...)` smoothly per frame (using actual frame displacement speed for gait!).

---

### Task 4: Refactor `BossMech` (`BossMech.ts`) to Grounded Juggernaut Boss

**Files:**
- Modify: `src/game/entities/BossMech.ts`

**Interfaces:**
- Consumes: `TacticalHumanoidRig`, `HitZone` from `./TacticalHumanoidRig`
- Produces:
  - Preserves constructor `(scene, groundHeightFn?)`, `setGroundHeightFn`, `setLineOfSightFn`, `dangerZones`, `hp = 2600`, `maxHp = 2600`, `isAlive`, `phase`, `mesh: THREE.Group`
  - Adds `setResolveCollisionFn`, `setBlockedCheckFn`, `setOnEnemyFireFn`
  - Adds `freeze(duration?: number): void` (`50%` movement/fire slow + frost crystal + `1.5x` shatter bonus), `stun(duration?: number): void` (`0.8s` max stagger)
  - Extends `takeDamage(damage: number, hitZoneOrCrit?: HitZone | boolean): { isDead: boolean; actualDamage: number; isWeakpointCrit: boolean; isIceShatter: boolean }`

- [ ] **Step 1: Replace floating octahedron with grounded `1.32x` `TacticalHumanoidRig` Juggernaut + Phase 2/3 fins & overdrive visor**
  - Keep `colliderRadius = 0.95`, `height = 2.35`, `speed = 2.4`.
  - Spawn at `(0, gy, -28)` and run `resolveCollision` on initial placement if provided.
- [ ] **Step 2: Implement grounded obstacle avoidance (`moveWithAvoidance`), standoff (`16~24m`), LOS-gated M134 minigun 5-round bursts (`9` dmg), and arcing mortar tracer missiles**
  - Manage lightweight active mortar projectiles (`startPos`, `targetPos`, `timer`, `duration`) synced with `dangerZones` so visible shells arc from `rig.mortarSocket` into each red ground ring while keeping full `!hasHorizLos || hasRoofAbove` cover protection!
- [ ] **Step 3: Implement Phase 2/3 transformation (`overdrive`), `freeze`/`stun` resistance, and `0.8s` dying collapse**
  - `hp <= 0` immediately sets `this.isAlive = false`, clears `dangerZones`, disposes rings, and animates `0.8s` heavy collapse before removing `this.mesh` from `scene`.

---

### Task 5: Wire Hit Zones, Piercing, Crit Cap, Wave/Skill/HUD & Verify End-to-End

**Files:**
- Modify: `src/game/combat/Weapons.ts`
- Modify: `src/game/combat/WaveManager.ts`
- Modify: `src/game/combat/SkillSystem.ts`
- Modify: `src/game/ui/CyberHud.ts`
- Modify: `src/game/main.ts`
- Modify: `scratch/verify_systems.mjs`

**Interfaces:**
- Consumes: updated `EnemyManager`, `BossMech`, `TacticalHumanoidRig`

- [ ] **Step 1: Extend `ShootRaycastResult` in `Weapons.ts` with `hitZone?: HitZone`**
- [ ] **Step 2: Update `WaveManager.ts` (`spawnRusher` + wiring `resolveCollision` / `checkBlocked` / `onEnemyFire` onto `BossMech`) & `SkillSystem.ts` (uniform `220` human EMP + Boss `stun(0.8)`)**
- [ ] **Step 3: Update `CyberHud.ts` (radar glyph/color for `rusher`/`shield_mech` + Boss marker height `+2.85` instead of `+4.2`)**
- [ ] **Step 4: Update `main.ts` shooting raycast & combat handlers**
  - Locate root via `hit.object.userData.enemyRoot` (fallback to `parent !== this.scene`).
  - Extract `hitZone` from `hit.object.userData.hitZone` (fallback name checks).
  - Dedupe key `${rootObj.uuid}:${hitZone === 'shield' ? 'shield' : 'body'}`:
    - If `hitZone === 'shield'` and `maxPierce > piercedSteps`: skip returning shield-hit entry, consume 1 pierce, continue ray loop to hit `:body` behind the shield!
  - Normalize `performShoot()` damage multipliers:
    - Humanoid enemy: `partMult` (`head=2.6`, `weakpoint=1.8`, `torso=1.0`, `limb=0.75`, `shield=0.12`). For `shield`, no blood particles (`0xfbbf24` sparks) and NO random crit. Otherwise `cardCritMult = isCrit ? (isFrenzy ? 2.4 : 1.65) : 1.0`, `finalMult = Math.max(partMult, cardCritMult)`.
    - Boss: remove `Math.random() < 0.28` random crit! `partMult` (`weakpoint=1.8`, `torso=1.0`, `limb=0.75`); if frenzy/card crit applies (`isFrenzy || combo >= 30`), `finalMult = Math.max(partMult, 1.35)`.
  - Wire Cryo Orb impact height check on Boss (`bossPos.y + 1.15`) -> calls `boss.freeze(4.5)` + `takeDamage(260, true)`.
  - Wire `waveMgr.setOnBossFireFn` to spawn enemy tracers (`0xf87171`).
- [ ] **Step 5: Run verification gates**
  - Run `npx tsc --noEmit` & `npm run build` -> exit 0.
  - Expand `scratch/verify_systems.mjs` with contracts for `PbrTextures`, `TacticalHumanoidRig` hitzone raycast isolation & left/right coordinates, `rusher` ground collision/LOS, `shield_mech` shield pierce & part multipliers, grounded `BossMech` collision/Cryo slow/EMP stagger/Phase 2-3/cover-blocked mortar & `0.6s`/`0.8s` corpse cleanup -> run `node .../verify_systems.mjs` -> 100% PASS.
  - Run Headless Chrome (`cdp_audit.mjs`) spawning/capturing all 4 classes (`rusher`, `soldier`, `shield_mech`, `BossMech`), 3 alert states, headshot/shield spark/death collapse, and inspect every screenshot via `read_file` + check `console.log` for zero errors!

---

## Self-Review Check (Completed Inline)

- Coverage: All spec sections 1–7 mapped across Tasks 1–5.
- Consistency: Exact signatures aligned across `PbrTextureLibrary`, `TacticalHumanoidRig`, `EnemyManager`, `BossMech`, `Weapons.ts`, `WaveManager.ts`, `SkillSystem.ts`, `CyberHud.ts`, and `main.ts`.
- Focus tests: All 5 Review Focus items directly covered by Task 5 contract tests and Chrome visual audit.
