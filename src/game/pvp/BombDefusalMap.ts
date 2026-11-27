import * as THREE from 'three';
import { PbrTextureLibrary } from '../world/PbrTextures';
import { buildDetailedContainer, createTypeFJerseyBarrierGeometry } from '../world/FobProps';
import {
  GrassConcealmentGrid,
  ObstacleTags,
  Stance,
  TacticalArenaLike,
  TacticalObstacle,
  TraversalCandidate,
  WorldRayHit,
  createObbFromObject,
  getWalkableObstacleTop,
  hasHeadroomAt as checkHeadroomObb,
  isCylinderBlockedByObb,
  probeTraversal as probeObbTraversal,
  raycastWorld as raycastObbWorld,
  resolveCylinderObb,
} from '../world/TacticalWorld';
import type { BombSiteId, BombSiteZone, TeamSide, WaypointNode } from './PvpTypes';

/**
 * CS:GO 经典三线双包点爆破专图 (Tactical Dust/FOB Defusal Arena)
 * - 北侧 CT 出生点 (z = -39)，南侧 T 出生点 (z = +39)
 * - A 点 (东北 x=+28, z=-16) / B 点 (西北 x=-28, z=-16) / 中路双开门 (z=-4)
 * - 完整实现 TacticalArenaLike 供 PlayerController / CameraController / Bot AI 无缝共用
 */
export class BombDefusalMap implements TacticalArenaLike {
  public readonly mapGroup = new THREE.Group();
  public covers: TacticalObstacle[] = [];
  public barrels: Array<{ mesh: THREE.Group; pos: THREE.Vector3; hp: number; isDead: boolean }> = [];
  public jumpPads: THREE.Vector3[] = [];
  public terrainMesh: THREE.Mesh | null = null;

  public readonly ctSpawns: THREE.Vector3[] = [
    new THREE.Vector3(-6, 0, -39),
    new THREE.Vector3(-3, 0, -39),
    new THREE.Vector3(0, 0, -39),
    new THREE.Vector3(3, 0, -39),
    new THREE.Vector3(6, 0, -39),
  ];

  public readonly tSpawns: THREE.Vector3[] = [
    new THREE.Vector3(-6, 0, 39),
    new THREE.Vector3(-3, 0, 39),
    new THREE.Vector3(0, 0, 39),
    new THREE.Vector3(3, 0, 39),
    new THREE.Vector3(6, 0, 39),
  ];

  public readonly sites: Record<BombSiteId, BombSiteZone> = {
    A: { id: 'A', name: 'A 包点', center: new THREE.Vector3(28, 0, -16), radius: 6.2 },
    B: { id: 'B', name: 'B 包点', center: new THREE.Vector3(-28, 0, -16), radius: 6.2 },
  };

  public readonly waypoints: WaypointNode[] = [];
  private waypointMap = new Map<string, WaypointNode>();
  private grassGrid = new GrassConcealmentGrid();
  private readonly tmpLosDir = new THREE.Vector3();
  private pbrTex = new PbrTextureLibrary();

  constructor(private scene: THREE.Scene) {
    this.mapGroup.name = 'csgo_bomb_defusal_map';
    this.scene.add(this.mapGroup);
    this.buildArena();
    this.buildWaypoints();
  }

  public setVisible(visible: boolean): void {
    this.mapGroup.visible = visible;
  }

  private addWallOrBox(
    x: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    mat: THREE.Material,
    tags: ObstacleTags,
    rotY = 0
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, sy * 0.5, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.mapGroup.add(mesh);

    const { obb, aabb } = createObbFromObject(mesh);
    this.covers.push({ mesh, box: aabb, obb, tags });
    return mesh;
  }

  private buildArena(): void {
    const concMaps = this.pbrTex.getConcreteBarrierMaps();
    const hescoMaps = this.pbrTex.getHescoMaps();
    const sandMaps = this.pbrTex.getBurlapSandbagMaps();

    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xc2b29b,
      map: sandMaps?.map ?? null,
      normalMap: sandMaps?.normalMap ?? null,
      roughness: 0.92,
      metalness: 0.04,
    });
    if (floorMat.map) {
      floorMat.map = floorMat.map.clone();
      floorMat.map.repeat.set(16, 18);
      floorMat.map.needsUpdate = true;
    }

    const floorGeo = new THREE.PlaneGeometry(92, 100);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = true;
    this.mapGroup.add(floorMesh);
    this.terrainMesh = floorMesh;

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xb7a68d,
      map: concMaps?.map ?? null,
      normalMap: concMaps?.normalMap ?? null,
      roughness: 0.85,
      metalness: 0.06,
    });

    const crateMat = new THREE.MeshStandardMaterial({
      color: 0x7a6244,
      map: hescoMaps?.map ?? null,
      normalMap: hescoMaps?.normalMap ?? null,
      roughness: 0.88,
      metalness: 0.08,
    });

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.72,
    });

    const highWallTags: ObstacleTags = {
      canVault: false,
      canMantle: false,
      walkableTop: false,
      blocksLos: true,
      blocksBullets: true,
      surface: 'concrete',
    };

    const crateMantleTags: ObstacleTags = {
      canVault: false,
      canMantle: true,
      walkableTop: true,
      blocksLos: true,
      blocksBullets: true,
      surface: 'wood',
    };

    const jerseyTags: ObstacleTags = {
      canVault: true,
      canMantle: false,
      walkableTop: true,
      blocksLos: true,
      blocksBullets: true,
      surface: 'concrete',
    };

    // 1. 外围封闭围墙 (X: ±42, Z: ±46)
    this.addWallOrBox(0, -47, 86, 5.8, 2.0, wallMat, highWallTags);
    this.addWallOrBox(0, 47, 86, 5.8, 2.0, wallMat, highWallTags);
    this.addWallOrBox(-43, 0, 2.0, 5.8, 96, wallMat, highWallTags);
    this.addWallOrBox(43, 0, 2.0, 5.8, 96, wallMat, highWallTags);

    // 2. 三线分隔高墙（x = ±17，预留 T出口 / 中路连接门 / CT拱门通道）
    for (const side of [-1, 1]) {
      const wx = side * 17;
      this.addWallOrBox(wx, 24, 2.0, 4.6, 14.0, wallMat, highWallTags); // z = 17..31
      this.addWallOrBox(wx, -7, 2.0, 4.6, 12.0, wallMat, highWallTags); // z = -13..-1
      this.addWallOrBox(wx, -34, 2.0, 4.6, 10.0, wallMat, highWallTags); // z = -39..-29
    }

    // 3. 中路经典对角双开门 (z = -4，中间留出 3.2m 狙击对枪缝 x ∈ [-1.6, +1.6])
    this.addWallOrBox(-8.8, -4, 14.4, 4.4, 1.5, steelMat, highWallTags);
    this.addWallOrBox(8.8, -4, 14.4, 4.4, 1.5, steelMat, highWallTags);

    // 中路与连接道掩体木箱
    this.addWallOrBox(3.4, 7.5, 2.0, 1.85, 2.0, crateMat, crateMantleTags);
    this.addWallOrBox(-3.4, -12.5, 2.0, 1.85, 2.0, crateMat, crateMantleTags);
    this.addWallOrBox(-10.5, 11.5, 2.2, 1.9, 1.8, crateMat, crateMantleTags, 0.35);
    this.addWallOrBox(10.5, 11.5, 2.2, 1.9, 1.8, crateMat, crateMantleTags, -0.35);

    // 4. 外线 A 长道与 B 通道交火掩体
    for (const side of [-1, 1]) {
      this.addWallOrBox(side * 23.5, 13.5, 2.8, 2.1, 1.6, wallMat, crateMantleTags, side * 0.25);
      this.addWallOrBox(side * 37.5, 2.0, 2.6, 2.3, 2.2, crateMat, crateMantleTags);
    }

    // 5. A 包点 (x=28, z=-16) 与 B 包点 (x=-28, z=-16) 军用集装箱与防爆矮墙
    const ctMatMaps = this.pbrTex.getContainerMaps('#2f445c', 'SITE A/B');
    const cShellMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ctMatMaps.map,
      normalMap: ctMatMaps.normalMap ?? null,
      roughness: 0.56,
      metalness: 0.52,
    });
    const cFrameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.8 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c4632, roughness: 0.9 });

    for (const side of [-1, 1]) {
      const container = buildDetailedContainer(cShellMat, cFrameMat, woodMat);
      container.position.set(side * 36.2, 0, -16.5);
      container.rotation.y = Math.PI / 2;
      this.mapGroup.add(container);
      const { obb, aabb } = createObbFromObject(container);
      this.covers.push({
        mesh: container,
        box: aabb,
        obb,
        tags: {
          canVault: false,
          canMantle: true,
          walkableTop: true,
          blocksLos: true,
          blocksBullets: true,
          surface: 'metal',
        },
      });

      // 包点内战术矮掩体箱与 Type-F 护栏
      this.addWallOrBox(side * 25.0, -21.5, 2.1, 1.75, 2.1, crateMat, crateMantleTags);

      const jGeo = createTypeFJerseyBarrierGeometry();
      const jMesh = new THREE.Mesh(jGeo, wallMat);
      jMesh.position.set(side * 22.8, 0, -11.5);
      jMesh.castShadow = true;
      jMesh.receiveShadow = true;
      this.mapGroup.add(jMesh);
      const jObb = createObbFromObject(jMesh);
      this.covers.push({ mesh: jMesh, box: jObb.aabb, obb: jObb.obb, tags: jerseyTags });
    }

    // 6. 包点地面喷漆框 + A / B 发光标识牌
    this.buildSiteMarker(this.sites.A.center, 'A', 0xf59e0b);
    this.buildSiteMarker(this.sites.B.center, 'B', 0x38bdf8);
    this.buildSpawnMarker(new THREE.Vector3(0, 0, -39), 'CT', 0x3b82f6);
    this.buildSpawnMarker(new THREE.Vector3(0, 0, 39), 'T', 0xef4444);
  }

  private buildSiteMarker(center: THREE.Vector3, letter: string, colorHex: number): void {
    const ringGeo = new THREE.RingGeometry(5.85, 6.2, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(center.x, 0.04, center.z);
    this.mapGroup.add(ring);

    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      ctx.strokeStyle = letter === 'A' ? '#f59e0b' : '#38bdf8';
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, 112, 112);
      ctx.fillStyle = letter === 'A' ? '#fbbf24' : '#7dd3fc';
      ctx.font = 'bold 82px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letter, 64, 68);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const decal = new THREE.Mesh(
        new THREE.PlaneGeometry(3.2, 3.2),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.85, depthWrite: false })
      );
      decal.rotation.x = -Math.PI / 2;
      decal.position.set(center.x, 0.045, center.z);
      this.mapGroup.add(decal);
    }
  }

  private buildSpawnMarker(center: THREE.Vector3, label: string, colorHex: number): void {
    const ringGeo = new THREE.RingGeometry(6.8, 7.1, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.45, depthWrite: false })
    );
    ring.position.set(center.x, 0.03, center.z);
    ring.name = `spawn_ring_${label}`;
    this.mapGroup.add(ring);
  }

  private buildWaypoints(): void {
    const add = (
      id: string,
      x: number,
      z: number,
      neighbors: string[],
      tag?: WaypointNode['tag']
    ) => {
      const node: WaypointNode = { id, pos: new THREE.Vector3(x, 0, z), neighbors, tag };
      this.waypoints.push(node);
      this.waypointMap.set(id, node);
    };

    add('t_spawn', 0, 38, ['t_a_entry', 't_mid_south', 't_b_entry'], 't_spawn');
    add('t_a_entry', 22, 37, ['t_spawn', 'a_long_south'], 'lane_a');
    add('a_long_south', 29.5, 25, ['t_a_entry', 'a_long_mid'], 'lane_a');
    add('a_long_mid', 31, 8, ['a_long_south', 'a_long_north', 'a_short'], 'lane_a');
    add('a_long_north', 31, -5, ['a_long_mid', 'site_a'], 'lane_a');
    add('site_a', 28, -16, ['a_long_north', 'a_short', 'ct_a_arch'], 'site_a');
    add('a_short', 21, 5, ['a_long_mid', 'site_a', 'mid_south_door'], 'lane_a');

    add('t_mid_south', 0, 26, ['t_spawn', 'mid_south_door'], 'mid');
    add('mid_south_door', 0, 5, ['t_mid_south', 'a_short', 'b_conn', 'mid_gap'], 'mid');
    add('mid_gap', 0, -4, ['mid_south_door', 'mid_north'], 'mid');
    add('mid_north', 0, -16, ['mid_gap', 'ct_a_arch', 'ct_b_arch', 'ct_spawn'], 'mid');

    add('ct_spawn', 0, -38, ['mid_north', 'ct_a_corner', 'ct_b_corner'], 'ct_spawn');
    add('ct_a_corner', 20, -35, ['ct_spawn', 'ct_a_arch'], 'lane_a');
    add('ct_a_arch', 21, -21, ['ct_a_corner', 'mid_north', 'site_a'], 'lane_a');
    add('ct_b_corner', -20, -35, ['ct_spawn', 'ct_b_arch'], 'lane_b');
    add('ct_b_arch', -21, -21, ['ct_b_corner', 'mid_north', 'site_b'], 'lane_b');

    add('t_b_entry', -22, 37, ['t_spawn', 'b_tun_south'], 'lane_b');
    add('b_tun_south', -29.5, 25, ['t_b_entry', 'b_tun_mid'], 'lane_b');
    add('b_tun_mid', -31, 8, ['b_tun_south', 'b_tun_north', 'b_conn'], 'lane_b');
    add('b_tun_north', -31, -5, ['b_tun_mid', 'site_b'], 'lane_b');
    add('site_b', -28, -16, ['b_tun_north', 'b_conn', 'ct_b_arch'], 'site_b');
    add('b_conn', -21, 5, ['b_tun_mid', 'site_b', 'mid_south_door'], 'lane_b');
  }

  public getNearestWaypoint(pos: THREE.Vector3): WaypointNode {
    let best = this.waypoints[0];
    let bestDistSq = Infinity;
    for (let i = 0; i < this.waypoints.length; i++) {
      const wp = this.waypoints[i];
      const dx = wp.pos.x - pos.x;
      const dz = wp.pos.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = wp;
      }
    }
    return best;
  }

  public findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const start = this.getNearestWaypoint(from);
    const goal = this.getNearestWaypoint(to);
    if (start.id === goal.id) return [to.clone()];

    const dist = new Map<string, number>();
    const prev = new Map<string, string>();
    const unvisited = new Set<string>();
    for (const wp of this.waypoints) {
      dist.set(wp.id, Infinity);
      unvisited.add(wp.id);
    }
    dist.set(start.id, 0);

    while (unvisited.size > 0) {
      let curId: string | null = null;
      let curMin = Infinity;
      for (const id of unvisited) {
        const d = dist.get(id)!;
        if (d < curMin) {
          curMin = d;
          curId = id;
        }
      }
      if (!curId || curId === goal.id) break;
      unvisited.delete(curId);

      const curNode = this.waypointMap.get(curId)!;
      for (const nId of curNode.neighbors) {
        if (!unvisited.has(nId)) continue;
        const nb = this.waypointMap.get(nId);
        if (!nb) continue;
        const alt = curMin + curNode.pos.distanceTo(nb.pos);
        if (alt < dist.get(nId)!) {
          dist.set(nId, alt);
          prev.set(nId, curId);
        }
      }
    }

    const chain: THREE.Vector3[] = [];
    let step: string | undefined = goal.id;
    while (step) {
      const n = this.waypointMap.get(step);
      if (n) chain.push(n.pos.clone());
      if (step === start.id) break;
      step = prev.get(step);
    }
    chain.reverse();
    chain.push(to.clone());
    return chain;
  }

  public isInsideBuyZone(pos: THREE.Vector3, team: TeamSide): boolean {
    const centerZ = team === 'ct' ? -39 : 39;
    return Math.hypot(pos.x, pos.z - centerZ) <= 9.5;
  }

  public getSiteAt(pos: THREE.Vector3): BombSiteZone | null {
    for (const site of [this.sites.A, this.sites.B]) {
      if (Math.hypot(pos.x - site.center.x, pos.z - site.center.z) <= site.radius) {
        return site;
      }
    }
    return null;
  }

  // === TacticalArenaLike 接口实现 ===

  public getTerrainHeight(_x: number, _z: number): number {
    return 0;
  }

  public getFloorHeightAt(x: number, z: number, currentY: number): number {
    let floorY = 0;
    const obbTop = getWalkableObstacleTop(x, z, currentY, this.covers);
    if (obbTop > floorY) floorY = obbTop;
    return floorY;
  }

  public resolveHorizontalCollision(pos: THREE.Vector3, radius = 0.42, height = 1.65): void {
    resolveCylinderObb(pos, radius, height, this.covers);
    pos.x = THREE.MathUtils.clamp(pos.x, -41.4, 41.4);
    pos.z = THREE.MathUtils.clamp(pos.z, -45.4, 45.4);
  }

  public isBlockedHorizontal(pos: THREE.Vector3, radius = 0.42, height = 1.65): boolean {
    if (Math.abs(pos.x) > 41.4 || Math.abs(pos.z) > 45.4) return true;
    return isCylinderBlockedByObb(pos, radius, height, this.covers);
  }

  public hasHeadroomAt(pos: THREE.Vector3, targetHeight: number, radius = 0.34): boolean {
    return checkHeadroomObb(pos, targetHeight, this.covers, radius);
  }

  public raycastWorld(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    filter: 'los' | 'bullet' | 'camera' = 'los'
  ): WorldRayHit | null {
    return raycastObbWorld(origin, dir, maxDist, this.covers, () => 0, filter);
  }

  public hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dir = this.tmpLosDir.subVectors(to, from);
    const dist = dir.length();
    if (dist < 0.1) return true;
    dir.divideScalar(dist);
    return this.raycastWorld(from, dir, dist - 0.15, 'los') === null;
  }

  public probeTraversal(
    pos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    isGrounded: boolean,
    maxReach = 1.15
  ): TraversalCandidate | null {
    return probeObbTraversal(
      pos,
      forwardDir,
      isGrounded,
      this.covers,
      (x, z, cy) => this.getFloorHeightAt(x, z, cy),
      maxReach
    );
  }

  public getConcealmentAt(pos: THREE.Vector3, stance: Stance): number {
    return this.grassGrid.getConcealmentAt(pos, stance, this.covers);
  }

  public resetBarrels(): void {}

  public update(_delta: number): void {}
}
