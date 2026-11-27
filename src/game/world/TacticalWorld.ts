import * as THREE from 'three';

export type Stance = 'stand' | 'crouch' | 'prone';

export interface ObstacleTags {
  canVault: boolean;
  canMantle: boolean;
  walkableTop: boolean;
  blocksLos: boolean;
  blocksBullets: boolean;
  surface?: 'concrete' | 'metal' | 'wood' | 'dirt';
}

export interface OrientedBox {
  center: THREE.Vector3;
  halfSize: THREE.Vector3;
  rotY: number;
  cosY: number;
  sinY: number;
}

export interface TacticalObstacle {
  mesh: THREE.Object3D;
  box: THREE.Box3;
  obb: OrientedBox;
  tags: ObstacleTags;
}

export interface TraversalCandidate {
  type: 'vault' | 'mantle';
  startPos: THREE.Vector3;
  apexPos: THREE.Vector3;
  endPos: THREE.Vector3;
  duration: number;
  edgeHeight: number;
}

export interface WorldRayHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  obstacle: TacticalObstacle | null;
  isTerrain: boolean;
}

export interface WalkablePlatformRect {
  box: THREE.Box3;
  y: number;
}

export interface WalkableRampSegment {
  startX: number;
  startZ: number;
  startY: number;
  endX: number;
  endZ: number;
  endY: number;
  halfWidth: number;
}

export interface TacticalArenaLike {
  covers: TacticalObstacle[];
  barrels: Array<{ mesh: THREE.Group; pos: THREE.Vector3; hp: number; isDead: boolean }>;
  jumpPads: THREE.Vector3[];
  terrainMesh: THREE.Mesh | null;
  getTerrainHeight(x: number, z: number): number;
  getFloorHeightAt(x: number, z: number, currentY: number): number;
  resolveHorizontalCollision(pos: THREE.Vector3, radius?: number, height?: number): void;
  isBlockedHorizontal(pos: THREE.Vector3, radius?: number, height?: number): boolean;
  hasHeadroomAt(pos: THREE.Vector3, targetHeight: number, radius?: number): boolean;
  raycastWorld(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    filter?: 'los' | 'bullet' | 'camera'
  ): WorldRayHit | null;
  hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean;
  probeTraversal(
    pos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    isGrounded: boolean,
    maxReach?: number
  ): TraversalCandidate | null;
  getConcealmentAt(pos: THREE.Vector3, stance: Stance): number;
  resetBarrels(): void;
  update(delta: number): void;
}

const tmpLocalBox = new THREE.Box3();
const tmpLocalCenter = new THREE.Vector3();
const tmpCorner = new THREE.Vector3();
const tmpProbePos = new THREE.Vector3();

/**
 * 根据网格当前水平朝向 (rotation.y) 生成紧致 OBB 及对应的世界 AABB 粗筛盒。
 */
export function createObbFromObject(
  mesh: THREE.Object3D,
  maxYOverride?: number,
  explicitAabb?: THREE.Box3
): { obb: OrientedBox; aabb: THREE.Box3 } {
  if (explicitAabb) {
    const aabb = explicitAabb.clone();
    if (maxYOverride !== undefined) aabb.max.y = Math.min(aabb.max.y, maxYOverride);
    const center = aabb.getCenter(new THREE.Vector3());
    const size = aabb.getSize(new THREE.Vector3());
    const obb: OrientedBox = {
      center,
      halfSize: new THREE.Vector3(Math.max(0.05, size.x * 0.5), Math.max(0.05, size.y * 0.5), Math.max(0.05, size.z * 0.5)),
      rotY: 0,
      cosY: 1,
      sinY: 0,
    };
    return { obb, aabb };
  }

  const savedRotY = mesh.rotation.y;
  mesh.rotation.y = 0;
  mesh.updateMatrixWorld(true);

  tmpLocalBox.setFromObject(mesh);
  if (maxYOverride !== undefined) {
    tmpLocalBox.max.y = Math.min(tmpLocalBox.max.y, maxYOverride);
  }

  mesh.rotation.y = savedRotY;
  mesh.updateMatrixWorld(true);

  const cosY = Math.cos(savedRotY);
  const sinY = Math.sin(savedRotY);
  const pivotX = mesh.position.x;
  const pivotZ = mesh.position.z;

  tmpLocalBox.getCenter(tmpLocalCenter);
  const dx = tmpLocalCenter.x - pivotX;
  const dz = tmpLocalCenter.z - pivotZ;

  // Three.js Object3D.rotation.y > 0 rotates +X toward -Z:
  // x' = x*cos + z*sin, z' = -x*sin + z*cos
  const worldCenterX = pivotX + dx * cosY + dz * sinY;
  const worldCenterZ = pivotZ - dx * sinY + dz * cosY;

  const halfX = Math.max(0.05, (tmpLocalBox.max.x - tmpLocalBox.min.x) * 0.5);
  const halfY = Math.max(0.05, (tmpLocalBox.max.y - tmpLocalBox.min.y) * 0.5);
  const halfZ = Math.max(0.05, (tmpLocalBox.max.z - tmpLocalBox.min.z) * 0.5);

  const obb: OrientedBox = {
    center: new THREE.Vector3(worldCenterX, tmpLocalCenter.y, worldCenterZ),
    halfSize: new THREE.Vector3(halfX, halfY, halfZ),
    rotY: savedRotY,
    cosY,
    sinY,
  };

  const aabb = new THREE.Box3();
  for (const sx of [-halfX, halfX]) {
    for (const sy of [-halfY, halfY]) {
      for (const sz of [-halfZ, halfZ]) {
        tmpCorner.set(
          obb.center.x + sx * cosY + sz * sinY,
          obb.center.y + sy,
          obb.center.z - sx * sinY + sz * cosY
        );
        aabb.expandByPoint(tmpCorner);
      }
    }
  }

  return { obb, aabb };
}

/**
 * 世界坐标 (dx, dz 相对于 obb.center) 转 OBB 局部坐标
 */
function worldToObbLocalXZ(dx: number, dz: number, obb: OrientedBox): { lx: number; lz: number } {
  return {
    lx: dx * obb.cosY - dz * obb.sinY,
    lz: dx * obb.sinY + dz * obb.cosY,
  };
}

/**
 * OBB 局部增量转回世界坐标 XZ
 */
function obbLocalToWorldXZ(lx: number, lz: number, obb: OrientedBox): { wx: number; wz: number } {
  return {
    wx: lx * obb.cosY + lz * obb.sinY,
    wz: -lx * obb.sinY + lz * obb.cosY,
  };
}

/**
 * 圆柱体与 OBB 水平平滑推挤碰撞（彻底消除旋转建筑/护栏周围空气墙）
 */
export function resolveCylinderObb(
  pos: THREE.Vector3,
  radius: number,
  height: number,
  obstacles: TacticalObstacle[]
): void {
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const box = obs.box;
    if (pos.y >= box.max.y - 0.28 || pos.y + height <= box.min.y + 0.05) continue;
    if (
      pos.x + radius < box.min.x ||
      pos.x - radius > box.max.x ||
      pos.z + radius < box.min.z ||
      pos.z - radius > box.max.z
    ) {
      continue;
    }

    const obb = obs.obb;
    const dx = pos.x - obb.center.x;
    const dz = pos.z - obb.center.z;
    const { lx, lz } = worldToObbLocalXZ(dx, dz, obb);

    const hx = obb.halfSize.x;
    const hz = obb.halfSize.z;
    const clampedX = Math.max(-hx, Math.min(lx, hx));
    const clampedZ = Math.max(-hz, Math.min(lz, hz));

    const diffX = lx - clampedX;
    const diffZ = lz - clampedZ;
    const distSq = diffX * diffX + diffZ * diffZ;

    if (distSq < radius * radius) {
      let pushLx = 0;
      let pushLz = 0;
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        pushLx = (diffX / dist) * push;
        pushLz = (diffZ / dist) * push;
      } else {
        const penNegX = Math.abs(lx - -hx);
        const penPosX = Math.abs(hx - lx);
        const penNegZ = Math.abs(lz - -hz);
        const penPosZ = Math.abs(hz - lz);
        const minPen = Math.min(penNegX, penPosX, penNegZ, penPosZ);
        if (minPen === penNegX) pushLx = -hx - radius - lx;
        else if (minPen === penPosX) pushLx = hx + radius - lx;
        else if (minPen === penNegZ) pushLz = -hz - radius - lz;
        else pushLz = hz + radius - lz;
      }

      const { wx, wz } = obbLocalToWorldXZ(pushLx, pushLz, obb);
      pos.x += wx;
      pos.z += wz;
    }
  }
}

/**
 * 检测给定体积是否与障碍物水平重叠（用于 AI 寻路探路、起身/落点检验）
 */
export function isCylinderBlockedByObb(
  pos: THREE.Vector3,
  radius: number,
  height: number,
  obstacles: TacticalObstacle[]
): boolean {
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const box = obs.box;
    if (pos.y >= box.max.y - 0.24 || pos.y + height <= box.min.y + 0.08) continue;
    if (
      pos.x + radius < box.min.x ||
      pos.x - radius > box.max.x ||
      pos.z + radius < box.min.z ||
      pos.z - radius > box.max.z
    ) {
      continue;
    }

    const obb = obs.obb;
    const { lx, lz } = worldToObbLocalXZ(pos.x - obb.center.x, pos.z - obb.center.z, obb);
    const cx = Math.max(-obb.halfSize.x, Math.min(lx, obb.halfSize.x));
    const cz = Math.max(-obb.halfSize.z, Math.min(lz, obb.halfSize.z));
    const ddx = lx - cx;
    const ddz = lz - cz;
    if (ddx * ddx + ddz * ddz < radius * radius) return true;
  }
  return false;
}

/**
 * 头顶空间检测：站起/起身时判断是否被上方障碍物（如二层集装箱底面）压住
 */
export function hasHeadroomAt(
  pos: THREE.Vector3,
  targetHeight: number,
  obstacles: TacticalObstacle[],
  radius = 0.34
): boolean {
  const probe = tmpProbePos.set(pos.x, pos.y + 0.22, pos.z);
  return !isCylinderBlockedByObb(probe, radius, Math.max(0.2, targetHeight - 0.22), obstacles);
}

/**
 * 查询可站立障碍物顶面高度（基于 OBB 局部范围，旋转物体顶面也能准确落脚）
 */
export function getWalkableObstacleTop(
  x: number,
  z: number,
  currentY: number,
  obstacles: TacticalObstacle[]
): number {
  let bestY = -Infinity;
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (!obs.tags.walkableTop) continue;
    const topY = obs.obb.center.y + obs.obb.halfSize.y;
    if (currentY < topY - 0.55) continue;

    const { lx, lz } = worldToObbLocalXZ(x - obs.obb.center.x, z - obs.obb.center.z, obs.obb);
    if (Math.abs(lx) <= obs.obb.halfSize.x + 0.22 && Math.abs(lz) <= obs.obb.halfSize.z + 0.22) {
      if (topY > bestY) bestY = topY;
    }
  }
  return bestY;
}

/**
 * Slab 法检测射线与单个 OBB 相交，返回命中距离和世界法线，未命中返回 null
 */
function intersectRayObb(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  obb: OrientedBox
): { t: number; nx: number; ny: number; nz: number } | null {
  const ox = origin.x - obb.center.x;
  const oy = origin.y - obb.center.y;
  const oz = origin.z - obb.center.z;

  const { lx: loX, lz: loZ } = worldToObbLocalXZ(ox, oz, obb);
  const { lx: ldX, lz: ldZ } = worldToObbLocalXZ(dir.x, dir.z, obb);

  const hx = obb.halfSize.x;
  const hy = obb.halfSize.y;
  const hz = obb.halfSize.z;

  let tMin = 0;
  let tMax = maxDist;
  let hitAxis = -1;
  let hitSign = 0;

  const checkAxis = (o: number, d: number, h: number, axis: number): boolean => {
    if (Math.abs(d) < 1e-7) {
      return o >= -h && o <= h;
    }
    const invD = 1.0 / d;
    let t1 = (-h - o) * invD;
    let t2 = (h - o) * invD;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitAxis = axis;
      hitSign = sign;
    }
    if (t2 < tMax) tMax = t2;
    return tMin <= tMax;
  };

  if (!checkAxis(loX, ldX, hx, 0)) return null;
  if (!checkAxis(oy, dir.y, hy, 1)) return null;
  if (!checkAxis(loZ, ldZ, hz, 2)) return null;
  if (tMin <= 0 || tMin > maxDist || hitAxis === -1) return null;

  let lnx = 0;
  let lny = 0;
  let lnz = 0;
  if (hitAxis === 0) lnx = hitSign;
  else if (hitAxis === 1) lny = hitSign;
  else lnz = hitSign;

  const { wx, wz } = obbLocalToWorldXZ(lnx, lnz, obb);
  return { t: tMin, nx: wx, ny: lny, nz: wz };
}

/**
 * 统一射线查询：OBB 障碍物 + 高度场地形步进采样，用于弹道遮挡、AI 视线检测与相机防穿模
 */
export function raycastWorld(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  obstacles: TacticalObstacle[],
  getTerrainHeight: (x: number, z: number) => number,
  filter: 'los' | 'bullet' | 'camera' = 'los'
): WorldRayHit | null {
  let bestDist = maxDist;
  let bestObstacle: TacticalObstacle | null = null;
  let bestNormalX = 0;
  let bestNormalY = 1;
  let bestNormalZ = 0;
  let bestIsTerrain = false;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (filter === 'los' && !obs.tags.blocksLos) continue;
    if (filter === 'bullet' && !obs.tags.blocksBullets) continue;
    if (filter === 'camera' && !obs.tags.blocksLos && !obs.tags.blocksBullets) continue;

    const hit = intersectRayObb(origin, dir, bestDist, obs.obb);
    if (hit && hit.t < bestDist) {
      bestDist = hit.t;
      bestObstacle = obs;
      bestNormalX = hit.nx;
      bestNormalY = hit.ny;
      bestNormalZ = hit.nz;
    }
  }

  // 地形步进检测（仅检查比当前最近 OBB 更近的区段）
  const step = 0.85;
  let prevT = 0;
  for (let t = step; t <= bestDist; t += step) {
    const px = origin.x + dir.x * t;
    const py = origin.y + dir.y * t;
    const pz = origin.z + dir.z * t;
    const gy = getTerrainHeight(px, pz);
    if (py <= gy) {
      let lo = prevT;
      let hi = t;
      for (let b = 0; b < 4; b++) {
        const mid = (lo + hi) * 0.5;
        const mx = origin.x + dir.x * mid;
        const my = origin.y + dir.y * mid;
        const mz = origin.z + dir.z * mid;
        if (my <= getTerrainHeight(mx, mz)) hi = mid;
        else lo = mid;
      }
      if (hi < bestDist) {
        bestDist = hi;
        bestObstacle = null;
        bestIsTerrain = true;
        bestNormalX = 0;
        bestNormalY = 1;
        bestNormalZ = 0;
      }
      break;
    }
    prevT = t;
  }

  if (!bestObstacle && !bestIsTerrain) return null;

  return {
    distance: bestDist,
    point: new THREE.Vector3(
      origin.x + dir.x * bestDist,
      origin.y + dir.y * bestDist,
      origin.z + dir.z * bestDist
    ),
    normal: new THREE.Vector3(bestNormalX, bestNormalY, bestNormalZ).normalize(),
    obstacle: bestObstacle,
    isTerrain: bestIsTerrain,
  };
}

/**
 * 探测前方是否存在可翻越 (Vault) 或可抓边攀爬 (Mantle) 障碍物
 */
export function probeTraversal(
  pos: THREE.Vector3,
  forwardDir: THREE.Vector3,
  isGrounded: boolean,
  obstacles: TacticalObstacle[],
  getFloorHeightAt: (x: number, z: number, currentY: number) => number,
  maxReach = 1.15
): TraversalCandidate | null {
  const fLen = Math.hypot(forwardDir.x, forwardDir.z);
  if (fLen < 1e-4) return null;
  const fx = forwardDir.x / fLen;
  const fz = forwardDir.z / fLen;

  let bestCandidate: TraversalCandidate | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (!obs.tags.canVault && !obs.tags.canMantle) continue;

    const obb = obs.obb;
    const topY = obb.center.y + obb.halfSize.y;
    const topDelta = topY - pos.y;
    if (topDelta < 0.42 || topDelta > 2.95) continue;

    const { lx, lz } = worldToObbLocalXZ(pos.x - obb.center.x, pos.z - obb.center.z, obb);
    const cx = Math.max(-obb.halfSize.x, Math.min(lx, obb.halfSize.x));
    const cz = Math.max(-obb.halfSize.z, Math.min(lz, obb.halfSize.z));

    const surfOffset = obbLocalToWorldXZ(cx, cz, obb);
    const edgeWorldX = obb.center.x + surfOffset.wx;
    const edgeWorldZ = obb.center.z + surfOffset.wz;

    const toEdgeX = edgeWorldX - pos.x;
    const toEdgeZ = edgeWorldZ - pos.z;
    const edgeDist = Math.hypot(toEdgeX, toEdgeZ);
    if (edgeDist > maxReach || edgeDist < 0.05) continue;

    const dotForward = (toEdgeX / edgeDist) * fx + (toEdgeZ / edgeDist) * fz;
    if (dotForward < 0.35) continue;

    // 确认沿视线方向穿透该 OBB 的厚度
    const { lx: lfX, lz: lfZ } = worldToObbLocalXZ(fx, fz, obb);

    // 1. 矮掩体翻越 (Vault: 0.42m ~ 1.38m)
    if (obs.tags.canVault && topDelta >= 0.42 && topDelta <= 1.38 && isGrounded) {
      // 沿前向射线从入边穿出到对面远侧
      const edgeHit = intersectRayObb(
        new THREE.Vector3(pos.x, topY - 0.15, pos.z),
        new THREE.Vector3(fx, 0, fz),
        maxReach + 0.5,
        obb
      );
      // 向前跨过障碍物：如果局部正交厚度不大，直接跨到对面；太厚则降级爬上顶面
      const approxCrossDist =
        Math.abs(lfX) > Math.abs(lfZ) ? obb.halfSize.x * 2 : obb.halfSize.z * 2;

      let endPos: THREE.Vector3 | null = null;
      if (approxCrossDist <= 1.55) {
        const crossOffset = (edgeHit ? edgeHit.t : edgeDist) + approxCrossDist + 0.72;
        const candX = pos.x + fx * crossOffset;
        const candZ = pos.z + fz * crossOffset;
        const candGroundY = getFloorHeightAt(candX, candZ, pos.y + 0.5);
        const testEnd = new THREE.Vector3(candX, candGroundY, candZ);
        if (
          Math.abs(candGroundY - pos.y) < 1.25 &&
          !isCylinderBlockedByObb(testEnd, 0.38, 1.4, obstacles)
        ) {
          endPos = testEnd;
        }
      }

      // 若对面被堵或障碍较厚，降级为翻上顶面
      if (!endPos && obs.tags.walkableTop) {
        const topX = edgeWorldX + fx * 0.45;
        const topZ = edgeWorldZ + fz * 0.45;
        const testTop = new THREE.Vector3(topX, topY, topZ);
        if (hasHeadroomAt(testTop, 1.2, obstacles, 0.34)) {
          endPos = testTop;
        }
      }

      if (endPos && edgeDist < bestScore) {
        bestScore = edgeDist;
        const startPos = pos.clone();
        const apexPos = new THREE.Vector3(
          (startPos.x + endPos.x) * 0.5,
          Math.max(startPos.y, topY) + 0.24,
          (startPos.z + endPos.z) * 0.5
        );
        bestCandidate = {
          type: 'vault',
          startPos,
          apexPos,
          endPos,
          duration: 0.36,
          edgeHeight: topDelta,
        };
        continue;
      }
    }

    // 2. 中高台攀爬 (Mantle: 1.15m ~ 2.95m)
    if (obs.tags.canMantle && obs.tags.walkableTop && topDelta >= 1.15 && topDelta <= 2.95) {
      // 从边缘往 OBB 内部延展 0.52m 落到平台上
      const inwardX = edgeWorldX + fx * 0.52;
      const inwardZ = edgeWorldZ + fz * 0.52;
      const endPos = new THREE.Vector3(inwardX, topY, inwardZ);
      if (hasHeadroomAt(endPos, 1.25, obstacles, 0.34) && edgeDist < bestScore) {
        bestScore = edgeDist;
        const startPos = pos.clone();
        const apexPos = new THREE.Vector3(
          edgeWorldX + fx * 0.16,
          topY + 0.28,
          edgeWorldZ + fz * 0.16
        );
        bestCandidate = {
          type: 'mantle',
          startPos,
          apexPos,
          endPos,
          duration: 0.52,
          edgeHeight: topDelta,
        };
      }
    }
  }

  return bestCandidate;
}

/**
 * 3m 空间格草丛隐蔽系统 + 贴掩体低姿加权
 */
export class GrassConcealmentGrid {
  private readonly cellSize = 3.0;
  private cells = new Map<string, Array<{ x: number; z: number; r: number }>>();

  public addClump(x: number, z: number, radius = 1.25): void {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const key = `${cx},${cz}`;
    let list = this.cells.get(key);
    if (!list) {
      list = [];
      this.cells.set(key, list);
    }
    list.push({ x, z, r: radius });
  }

  public getConcealmentAt(
    pos: THREE.Vector3,
    stance: Stance,
    obstacles?: TacticalObstacle[]
  ): number {
    if (stance === 'stand') return 0;

    let inGrass = false;
    const cx = Math.floor(pos.x / this.cellSize);
    const cz = Math.floor(pos.z / this.cellSize);

    for (let dx = -1; dx <= 1 && !inGrass; dx++) {
      for (let dz = -1; dz <= 1 && !inGrass; dz++) {
        const list = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          const d = Math.hypot(pos.x - c.x, pos.z - c.z);
          if (d <= c.r) {
            inGrass = true;
            break;
          }
        }
      }
    }

    let val = inGrass ? (stance === 'prone' ? 0.8 : 0.45) : 0;

    if (stance === 'prone' && obstacles) {
      for (let i = 0; i < obstacles.length; i++) {
        const box = obstacles[i].box;
        if (pos.y > box.max.y || pos.y + 1.0 < box.min.y) continue;
        const nearX = Math.max(box.min.x, Math.min(pos.x, box.max.x));
        const nearZ = Math.max(box.min.z, Math.min(pos.z, box.max.z));
        if (Math.hypot(pos.x - nearX, pos.z - nearZ) <= 1.15) {
          val = Math.max(val, 0.25);
          break;
        }
      }
    }

    return Math.min(0.85, val);
  }
}
