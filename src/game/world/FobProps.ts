import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 统一规范化属性后合并多部件几何体，杜绝索引/顶点色/UV不匹配报错并显著降低 Draw Calls
 */
export function normalizeAndMerge(
  parts: THREE.BufferGeometry[],
  withVertexColor = false
): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];

  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    const count = g.attributes.position.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (withVertexColor && !g.attributes.color) {
      const cols = new Float32Array(count * 3);
      cols.fill(1.0);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    } else if (!withVertexColor && g.attributes.color) {
      g.deleteAttribute('color');
    }
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (const p of prepared) p.dispose();
  return merged;
}

function setGeoVertexColorGradient(
  geo: THREE.BufferGeometry,
  cRoot: THREE.Color,
  cTip: THREE.Color,
  axis: 'y' | 'z' | 'radial' = 'y'
): void {
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const v =
      axis === 'y'
        ? pos.getY(i)
        : axis === 'z'
          ? pos.getZ(i)
          : Math.hypot(pos.getX(i), pos.getZ(i));
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const span = Math.max(0.001, maxV - minV);

  for (let i = 0; i < pos.count; i++) {
    const v =
      axis === 'y'
        ? pos.getY(i)
        : axis === 'z'
          ? pos.getZ(i)
          : Math.hypot(pos.getX(i), pos.getZ(i));
    const t = THREE.MathUtils.clamp((v - minV) / span, 0, 1);
    tmp.copy(cRoot).lerp(cTip, t);
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}

/**
 * 1. 构建花旗松立体树干 + 7层自然下垂松枝树冠卡片 (2 Draw Calls 支撑百棵森林)
 */
export function createDouglasFirGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  crownGeo: THREE.BufferGeometry;
} {
  // 树干：带根部外扩与微弯曲 + 几根下层枯枝桩
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.11, 0.38, 7.6, 8, 6);
  const tPos = mainTrunk.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i) + 3.8;
    const normY = y / 7.6;
    const flare = y < 1.1 ? (1.0 - y / 1.1) * 0.14 : 0;
    const bendX = Math.sin(normY * Math.PI) * 0.14;
    const bendZ = Math.cos(normY * Math.PI * 0.7) * 0.08;
    tPos.setXYZ(
      i,
      tPos.getX(i) * (1 + flare) + bendX,
      y,
      tPos.getZ(i) * (1 + flare) + bendZ
    );
  }
  mainTrunk.computeVertexNormals();
  trunkParts.push(mainTrunk);

  // 下层干枯侧枝短桩
  for (let b = 0; b < 4; b++) {
    const stub = new THREE.CylinderGeometry(0.025, 0.055, 0.85, 5);
    stub.translate(0, 0.42, 0);
    stub.rotateZ(1.05);
    stub.rotateY(b * 1.57 + 0.4);
    stub.translate(0, 1.45 + b * 0.36, 0);
    trunkParts.push(stub);
  }
  const trunkGeo = normalizeAndMerge(trunkParts, false);

  // 树冠：7层径向下垂松枝卡片（每层 5-7 片，烘焙内暗外亮环境光遮蔽顶点色）
  const crownParts: THREE.BufferGeometry[] = [];
  const cInner = new THREE.Color(0x4a554c);
  const cOuter = new THREE.Color(0xffffff);

  const layers = [
    { y: 2.35, cards: 6, w: 2.75, len: 2.55, droop: 0.42 },
    { y: 3.35, cards: 6, w: 2.45, len: 2.35, droop: 0.38 },
    { y: 4.35, cards: 6, w: 2.15, len: 2.1, droop: 0.32 },
    { y: 5.3, cards: 5, w: 1.85, len: 1.85, droop: 0.25 },
    { y: 6.2, cards: 5, w: 1.5, len: 1.55, droop: 0.18 },
    { y: 7.05, cards: 4, w: 1.15, len: 1.25, droop: 0.1 },
    { y: 7.85, cards: 3, w: 0.75, len: 1.05, droop: -0.05 },
  ];

  layers.forEach((layer, lIdx) => {
    for (let c = 0; c < layer.cards; c++) {
      const yaw = (c / layer.cards) * Math.PI * 2 + lIdx * 0.61;
      const rollTilt = ((c + lIdx) % 2 === 0 ? 1 : -1) * 0.28;

      // 从 y=0 向 +Y 延伸的弯曲松枝面片
      const card = new THREE.PlaneGeometry(layer.w, layer.len, 2, 3);
      const cp = card.attributes.position;
      for (let k = 0; k < cp.count; k++) {
        const u = THREE.MathUtils.clamp((cp.getY(k) + layer.len * 0.5) / layer.len, 0, 1); // 0(根部) -> 1(枝梢)
        const vx = cp.getX(k);
        // 让松枝沿 +Z 展开并因重力向下弯曲
        const zOut = u * layer.len;
        const ySag = -Math.pow(u, 1.5) * layer.droop - Math.abs(vx) * 0.14;
        cp.setXYZ(k, vx, ySag, zOut);
      }
      card.computeVertexNormals();
      setGeoVertexColorGradient(card, cInner, cOuter, 'z');
      card.rotateZ(rollTilt);
      card.rotateY(yaw);
      card.translate(Math.sin(layer.y * 0.3) * 0.08, layer.y, 0);
      crownParts.push(card);

      // 给下层厚重树枝增加交叉立体折面，杜绝从正侧看卡片变薄
      if (lIdx <= 4 && c % 2 === 0) {
        const cross = card.clone();
        cross.rotateY(0.18);
        cross.translate(0, 0.22, 0);
        crownParts.push(cross);
      }
    }
  });

  const crownGeo = normalizeAndMerge(crownParts, true);
  return { trunkGeo, crownGeo };
}

/**
 * 2. 构建风化断层花岗玄武岩巨石（高细分棱角劈裂，告别简单多面体）
 */
export function createBasaltBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = Math.sin(x * 3.1 + z * 2.3) * Math.cos(y * 3.7 - x * 1.4);
    const ridge = Math.abs(Math.sin(x * 4.4 - y * 2.9 + z * 2.1));
    const factor = 0.76 + n1 * 0.22 + (1.0 - ridge) * 0.26;

    x *= factor * 1.15;
    y *= factor * 0.82;
    z *= factor * 1.05;

    // 底部微压扁嵌入土地
    if (y < -0.35) {
      y = -0.35 + (y + 0.35) * 0.25;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3. 构建 3 面交叉微弯野草丛几何体（用于 1,600+ 实例满地草皮）
 */
export function createGrassClumpGeometry(): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  const rootColor = new THREE.Color(0x464e34);
  const tipColor = new THREE.Color(0xffffff);

  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(0.92, 0.72, 1, 2);
    const attr = p.attributes.position;
    for (let k = 0; k < attr.count; k++) {
      const y = attr.getY(k) + 0.36; // 0..0.72
      const bend = (y / 0.72) * (y / 0.72) * 0.14;
      attr.setXYZ(k, attr.getX(k), y, attr.getZ(k) + bend);
    }
    p.computeVertexNormals();
    setGeoVertexColorGradient(p, rootColor, tipColor, 'y');
    p.rotateY((i * Math.PI) / 3);
    planes.push(p);
  }
  return normalizeAndMerge(planes, true);
}

/**
 * 4. 真实 Type-F 梯形斜坡截面混凝土新泽西防撞墩几何体
 */
export function createTypeFJerseyBarrierGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Cross section (width along X-axis in 2D shape -> extruded along Z=length -> rotated to sit along X)
  shape.moveTo(-0.34, 0.0);
  shape.lineTo(0.34, 0.0);
  shape.lineTo(0.34, 0.12);
  shape.lineTo(0.18, 0.34);
  shape.lineTo(0.11, 0.96);
  shape.lineTo(-0.11, 0.96);
  shape.lineTo(-0.18, 0.34);
  shape.lineTo(-0.34, 0.12);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 2.36,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  extrude.translate(0, 0, -1.18);
  // Rotate +90° around Y so length spans X-axis (2.4m wide barrier facing +/-Z)
  extrude.rotateY(Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * 5. 带卷边防爆加强筋的高细节 55 加仑钢制油桶 Lathe 几何体
 */
export function createRibbedBarrelGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.37, 0.0),
    new THREE.Vector2(0.385, 0.03),
    new THREE.Vector2(0.37, 0.06),
    new THREE.Vector2(0.37, 0.31),
    new THREE.Vector2(0.398, 0.34), // 下滚筋
    new THREE.Vector2(0.37, 0.37),
    new THREE.Vector2(0.37, 0.67),
    new THREE.Vector2(0.398, 0.7), // 上滚筋
    new THREE.Vector2(0.37, 0.73),
    new THREE.Vector2(0.37, 1.01),
    new THREE.Vector2(0.388, 1.04), // 顶卷边
    new THREE.Vector2(0.34, 1.04),
    new THREE.Vector2(0.34, 1.0), // 凹陷顶盖
    new THREE.Vector2(0.0, 1.0),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 6. 高精度 3D 瓦楞侧壁 + ISO 角件框架 + 后对开门锁杆 军用 20ft 集装箱
 */
export function buildDetailedContainer(
  matShell: THREE.Material,
  matFrame: THREE.Material,
  matWood: THREE.Material,
  camoNetMat?: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const L = 6.2;
  const H = 2.6;
  const W = 2.45;

  // 垫木枕木（消除集装箱直接插进泥地）
  const dunnageParts: THREE.BufferGeometry[] = [];
  for (const sx of [-2.4, 0, 2.4]) {
    const beam = new THREE.BoxGeometry(0.24, 0.14, W + 0.16);
    beam.translate(sx, 0.07, 0);
    dunnageParts.push(beam);
  }
  const dunnageMesh = new THREE.Mesh(normalizeAndMerge(dunnageParts), matWood);
  dunnageMesh.castShadow = true;
  dunnageMesh.receiveShadow = true;
  g.add(dunnageMesh);

  // 主壳体 + 真实 3D 凹凸瓦楞纵筋
  const shellParts: THREE.BufferGeometry[] = [];
  const core = new THREE.BoxGeometry(L - 0.14, H - 0.18, W - 0.12);
  core.translate(0, 0.14 + H * 0.5, 0);
  shellParts.push(core);

  // 前后两侧面 18 条立体梯形瓦楞立筋
  for (let x = -L * 0.5 + 0.34; x <= L * 0.5 - 0.34; x += 0.32) {
    const ribF = new THREE.BoxGeometry(0.14, H - 0.24, 0.07);
    ribF.translate(x, 0.14 + H * 0.5, W * 0.5 - 0.03);
    shellParts.push(ribF);

    const ribB = new THREE.BoxGeometry(0.14, H - 0.24, 0.07);
    ribB.translate(x, 0.14 + H * 0.5, -(W * 0.5 - 0.03));
    shellParts.push(ribB);
  }
  // 顶盖横筋
  for (let x = -L * 0.5 + 0.4; x <= L * 0.5 - 0.4; x += 0.45) {
    const roofRib = new THREE.BoxGeometry(0.14, 0.05, W - 0.2);
    roofRib.translate(x, 0.14 + H - 0.06, 0);
    shellParts.push(roofRib);
  }
  const shellMesh = new THREE.Mesh(normalizeAndMerge(shellParts), matShell);
  shellMesh.castShadow = true;
  shellMesh.receiveShadow = true;
  g.add(shellMesh);

  // ISO 结构钢柱骨架 + 8 个角锁吊装铸件 + 端面对开门锁杆
  const frameParts: THREE.BufferGeometry[] = [];
  const yBase = 0.14;
  // 4 根立柱
  for (const sx of [-L * 0.5 + 0.06, L * 0.5 - 0.06]) {
    for (const sz of [-W * 0.5 + 0.06, W * 0.5 - 0.06]) {
      const post = new THREE.BoxGeometry(0.14, H, 0.14);
      post.translate(sx, yBase + H * 0.5, sz);
      frameParts.push(post);

      // 上下 ISO 角件铸块
      const cBot = new THREE.BoxGeometry(0.2, 0.18, 0.2);
      cBot.translate(sx, yBase + 0.09, sz);
      frameParts.push(cBot);
      const cTop = new THREE.BoxGeometry(0.2, 0.18, 0.2);
      cTop.translate(sx, yBase + H - 0.09, sz);
      frameParts.push(cTop);
    }
  }
  // 上下长纵梁
  for (const sy of [yBase + 0.07, yBase + H - 0.07]) {
    for (const sz of [-W * 0.5 + 0.05, W * 0.5 - 0.05]) {
      const rail = new THREE.BoxGeometry(L, 0.14, 0.12);
      rail.translate(0, sy, sz);
      frameParts.push(rail);
    }
    for (const sx of [-L * 0.5 + 0.05, L * 0.5 - 0.05]) {
      const endBeam = new THREE.BoxGeometry(0.12, 0.14, W);
      endBeam.translate(sx, sy, 0);
      frameParts.push(endBeam);
    }
  }
  // 端面 4 根镀锌锁门凸轮圆杆
  for (const ex of [-L * 0.5 - 0.02, L * 0.5 + 0.02]) {
    for (const pz of [-0.62, -0.22, 0.22, 0.62]) {
      const bar = new THREE.CylinderGeometry(0.025, 0.025, H - 0.34, 6);
      bar.translate(ex, yBase + H * 0.5, pz);
      frameParts.push(bar);
    }
  }

  const frameMesh = new THREE.Mesh(normalizeAndMerge(frameParts), matFrame);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  g.add(frameMesh);

  // 可选：上层加盖军事伪装斜拉天幕网
  if (camoNetMat) {
    const netGeo = new THREE.PlaneGeometry(L + 1.2, W + 2.0, 6, 4);
    const np = netGeo.attributes.position;
    for (let i = 0; i < np.count; i++) {
      const x = np.getX(i);
      const y = np.getY(i);
      const sag = Math.sin((x / 3.5) * Math.PI) * 0.12 + Math.cos((y / 2.2) * Math.PI) * 0.1;
      np.setZ(i, sag);
    }
    netGeo.rotateX(-Math.PI / 2);
    netGeo.computeVertexNormals();
    const netMesh = new THREE.Mesh(netGeo, camoNetMat);
    netMesh.position.set(0, yBase + H + 0.34, 0.35);
    netMesh.rotation.x = 0.09;
    netMesh.castShadow = true;
    g.add(netMesh);
  }

  return g;
}

/**
 * 7. 高细节装甲战术皮卡/悍马（含大梁底盘、独立挡泥板轮眉、防撞牛栏、斜坡风挡、防滚架、备用胎与货箱物品）
 */
export function buildDetailedTacticalTruck(
  matBody: THREE.Material,
  matSteel: THREE.Material,
  matGlass: THREE.Material,
  matTire: THREE.Material,
  matRim: THREE.Material,
  matCrate: THREE.Material,
  isWreck: boolean
): THREE.Group {
  const g = new THREE.Group();

  // A. 车架大梁 + 前后桥差速器 + 牛栏防撞杠 + 脚踏板 + 货厢防滚架
  const steelParts: THREE.BufferGeometry[] = [];
  for (const rx of [-0.52, 0.52]) {
    const frameRail = new THREE.BoxGeometry(0.14, 0.18, 4.55);
    frameRail.translate(rx, 0.52, 0.02);
    steelParts.push(frameRail);

    // 侧踏杠
    const stepBar = new THREE.BoxGeometry(0.18, 0.06, 1.8);
    stepBar.translate(rx > 0 ? 1.02 : -1.02, 0.46, -0.1);
    steelParts.push(stepBar);
  }
  for (const az of [1.45, -1.38]) {
    const axle = new THREE.CylinderGeometry(0.07, 0.07, 2.05, 8);
    axle.rotateZ(Math.PI / 2);
    axle.translate(0, 0.46, az);
    steelParts.push(axle);
    const diff = new THREE.SphereGeometry(0.18, 8, 6);
    diff.translate(0, 0.46, az);
    steelParts.push(diff);
  }
  // 重型前防撞杠 + 绞盘架 + 护灯格栅管
  const frontBumper = new THREE.BoxGeometry(2.14, 0.24, 0.28);
  frontBumper.translate(0, 0.68, 2.34);
  steelParts.push(frontBumper);
  for (const bx of [-0.62, 0.62]) {
    const bullV = new THREE.CylinderGeometry(0.036, 0.036, 0.56, 8);
    bullV.translate(bx, 1.0, 2.38);
    steelParts.push(bullV);
  }
  const bullTop = new THREE.CylinderGeometry(0.036, 0.036, 1.32, 8);
  bullTop.rotateZ(Math.PI / 2);
  bullTop.translate(0, 1.24, 2.38);
  steelParts.push(bullTop);

  // 散热门百叶网 + 大灯框
  const grille = new THREE.BoxGeometry(1.12, 0.36, 0.08);
  grille.translate(0, 0.96, 2.26);
  steelParts.push(grille);

  // 车顶架 & 货箱管状防滚架
  for (const rx of [-0.84, 0.84]) {
    const rollV = new THREE.CylinderGeometry(0.042, 0.042, 0.72, 8);
    rollV.translate(rx, 1.56, -0.82);
    steelParts.push(rollV);
    const rollBrace = new THREE.CylinderGeometry(0.038, 0.038, 0.92, 8);
    rollBrace.rotateX(0.86);
    rollBrace.translate(rx, 1.48, -1.26);
    steelParts.push(rollBrace);
  }
  const rollTop = new THREE.CylinderGeometry(0.042, 0.042, 1.72, 8);
  rollTop.rotateZ(Math.PI / 2);
  rollTop.translate(0, 1.9, -0.82);
  steelParts.push(rollTop);

  // 战术长鞭天线
  const whip = new THREE.CylinderGeometry(0.01, 0.018, 1.65, 5);
  whip.rotateX(-0.18);
  whip.translate(-0.92, 1.9, -2.02);
  steelParts.push(whip);

  // 外后视镜支架
  for (const mx of [-1.05, 1.05]) {
    const mirror = new THREE.BoxGeometry(0.18, 0.14, 0.09);
    mirror.translate(mx, 1.42, 0.65);
    steelParts.push(mirror);
  }

  const steelMesh = new THREE.Mesh(normalizeAndMerge(steelParts), matSteel);
  steelMesh.castShadow = true;
  steelMesh.receiveShadow = true;
  g.add(steelMesh);

  // B. 车身主装甲壳体 + 斜坡引擎盖 + 驾驶室 A/B 柱 + 货斗侧围 + 4个外扩轮眉挡泥板
  const bodyParts: THREE.BufferGeometry[] = [];
  // 引擎盖（微倾切面）
  const hood = new THREE.BoxGeometry(1.94, 0.42, 1.48);
  hood.rotateX(0.09);
  hood.translate(0, 1.06, 1.52);
  bodyParts.push(hood);
  // 下裙边主车身
  const midBody = new THREE.BoxGeometry(2.02, 0.46, 4.35);
  midBody.translate(0, 0.82, 0.04);
  bodyParts.push(midBody);
  // 驾驶室顶篷 & B柱 & A柱
  const roof = new THREE.BoxGeometry(1.78, 0.12, 1.45);
  roof.translate(0, 1.88, -0.1);
  bodyParts.push(roof);
  for (const px of [-0.84, 0.84]) {
    const aPillar = new THREE.BoxGeometry(0.1, 0.68, 0.1);
    aPillar.rotateX(-0.42);
    aPillar.translate(px, 1.54, 0.64);
    bodyParts.push(aPillar);

    const bPillar = new THREE.BoxGeometry(0.14, 0.68, 0.24);
    bPillar.translate(px, 1.52, -0.68);
    bodyParts.push(bPillar);
  }
  const cabBack = new THREE.BoxGeometry(1.78, 0.66, 0.14);
  cabBack.translate(0, 1.52, -0.74);
  bodyParts.push(cabBack);
  // 车门下半装甲
  for (const dx of [-0.94, 0.94]) {
    if (isWreck && dx < 0) continue; // 残骸驾驶位车门单独斜开
    const door = new THREE.BoxGeometry(0.12, 0.5, 1.32);
    door.translate(dx, 1.15, 0.0);
    bodyParts.push(door);
  }
  // 货斗左右侧栏板 + 尾门
  for (const bx of [-0.94, 0.94]) {
    const bedSide = new THREE.BoxGeometry(0.16, 0.56, 1.55);
    bedSide.translate(bx, 1.24, -1.48);
    bodyParts.push(bedSide);
  }
  const tailgate = new THREE.BoxGeometry(1.96, 0.54, 0.12);
  if (isWreck) {
    tailgate.rotateX(0.95);
    tailgate.translate(0, 0.82, -2.38);
  } else {
    tailgate.translate(0, 1.22, -2.2);
  }
  bodyParts.push(tailgate);

  // 4个外扩梯形轮眉挡泥板 (真正越野军车轮廓!)
  for (const fx of [-0.98, 0.98]) {
    for (const fz of [1.45, -1.38]) {
      const topArch = new THREE.BoxGeometry(0.28, 0.09, 0.72);
      topArch.translate(fx, 1.06, fz);
      bodyParts.push(topArch);
      const fLeg = new THREE.BoxGeometry(0.28, 0.26, 0.1);
      fLeg.rotateX(-0.55);
      fLeg.translate(fx, 0.96, fz + 0.42);
      bodyParts.push(fLeg);
      const rLeg = new THREE.BoxGeometry(0.28, 0.26, 0.1);
      rLeg.rotateX(0.55);
      rLeg.translate(fx, 0.96, fz - 0.42);
      bodyParts.push(rLeg);
    }
  }

  const bodyMesh = new THREE.Mesh(normalizeAndMerge(bodyParts), matBody);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  g.add(bodyMesh);

  // 如果是残骸，追加一扇半垂敞开的驾驶门
  if (isWreck) {
    const openDoor = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 1.22), matBody);
    openDoor.position.set(-1.32, 1.12, 0.34);
    openDoor.rotation.y = 0.68;
    openDoor.rotation.z = -0.12;
    openDoor.castShadow = true;
    g.add(openDoor);
  }

  // C. 斜面装甲前挡风玻璃 + 侧后窗
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.58, 0.06), matGlass);
  windshield.position.set(0, 1.54, 0.64);
  windshield.rotation.x = -0.42;
  g.add(windshield);
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 0.06), matGlass);
  rearWin.position.set(0, 1.54, -0.75);
  g.add(rearWin);

  // D. 四个深纹越野大轮胎 + 凹陷钢制轮毂（外加后斗备用胎与木箱）
  const tireParts: THREE.BufferGeometry[] = [];
  const rimParts: THREE.BufferGeometry[] = [];
  const addWheel = (wx: number, wy: number, wz: number, rotX = 0) => {
    const tread = new THREE.CylinderGeometry(0.46, 0.46, 0.32, 16);
    tread.rotateZ(Math.PI / 2);
    tread.rotateX(rotX);
    tread.translate(wx, wy, wz);
    tireParts.push(tread);

    const sideWall = new THREE.TorusGeometry(0.34, 0.12, 8, 16);
    sideWall.rotateY(Math.PI / 2);
    sideWall.translate(wx, wy, wz);
    tireParts.push(sideWall);

    const rim = new THREE.CylinderGeometry(0.24, 0.24, 0.35, 10);
    rim.rotateZ(Math.PI / 2);
    rim.translate(wx, wy, wz);
    rimParts.push(rim);
  };

  addWheel(-1.02, 0.46, 1.45);
  addWheel(1.02, 0.46, 1.45);
  addWheel(-1.02, 0.46, -1.38);
  addWheel(1.02, 0.46, -1.38);
  // 后斗斜靠备胎
  const spareTread = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 14);
  spareTread.rotateX(0.35);
  spareTread.translate(0.35, 1.24, -1.62);
  tireParts.push(spareTread);

  const tireMesh = new THREE.Mesh(normalizeAndMerge(tireParts), matTire);
  tireMesh.castShadow = true;
  g.add(tireMesh);
  const rimMesh = new THREE.Mesh(normalizeAndMerge(rimParts), matRim);
  g.add(rimMesh);

  // 后车斗军用箱子
  const cargoBox = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 0.62), matCrate);
  cargoBox.position.set(-0.42, 1.2, -1.52);
  cargoBox.rotation.y = 0.2;
  cargoBox.castShadow = true;
  g.add(cargoBox);

  if (isWreck) {
    // 残骸轻微爆胎倾斜停放，真实感倍增
    g.rotation.z = -0.045;
  }

  return g;
}

/**
 * 8. 带 X 型交叉钢桁架支撑、斜梯踏步、防弹沙袋围裙与人字波纹钢屋顶的双层狙击哨塔
 */
export function buildDetailedGuardTower(
  height: number,
  matSteel: THREE.Material,
  matFloor: THREE.Material,
  matSandbag: THREE.Material,
  matRoof: THREE.Material
): { group: THREE.Group; beaconMat: THREE.MeshBasicMaterial } {
  const group = new THREE.Group();
  const steelParts: THREE.BufferGeometry[] = [];
  const half = 1.85;

  // 1. 4个混凝土基脚 + 主钢柱 + 屋顶立柱
  for (const lx of [-half, half]) {
    for (const lz of [-half, half]) {
      const footing = new THREE.BoxGeometry(0.55, 0.42, 0.55);
      footing.translate(lx, 0.21, lz);
      steelParts.push(footing);

      const col = new THREE.CylinderGeometry(0.11, 0.14, height, 8);
      col.translate(lx, height * 0.5, lz);
      steelParts.push(col);

      const upperPost = new THREE.BoxGeometry(0.1, 2.45, 0.1);
      upperPost.translate(lx, height + 1.22, lz);
      steelParts.push(upperPost);
    }
  }

  // 2. 两层 X 形交叉斜拉钢桁架 + 腰线环梁
  const midY = height * 0.5;
  const diagLen = Math.hypot(half * 2, midY);
  const diagPitch = Math.atan2(half * 2, midY);
  for (const tierY of [midY * 0.5, height - midY * 0.5]) {
    for (const sz of [-half, half]) {
      const d1 = new THREE.CylinderGeometry(0.045, 0.045, diagLen, 6);
      d1.rotateZ(diagPitch);
      d1.translate(0, tierY, sz);
      steelParts.push(d1);

      const d2 = new THREE.CylinderGeometry(0.045, 0.045, diagLen, 6);
      d2.rotateZ(-diagPitch);
      d2.translate(0, tierY, sz);
      steelParts.push(d2);

      const hBeam = new THREE.BoxGeometry(half * 2 + 0.1, 0.12, 0.12);
      hBeam.translate(0, tierY + midY * 0.5, sz);
      steelParts.push(hBeam);
    }
    for (const sx of [-half, half]) {
      const d1 = new THREE.CylinderGeometry(0.045, 0.045, diagLen, 6);
      d1.rotateX(diagPitch);
      d1.translate(sx, tierY, 0);
      steelParts.push(d1);

      const d2 = new THREE.CylinderGeometry(0.045, 0.045, diagLen, 6);
      d2.rotateX(-diagPitch);
      d2.translate(sx, tierY, 0);
      steelParts.push(d2);

      const hBeam = new THREE.BoxGeometry(0.12, 0.12, half * 2 + 0.1);
      hBeam.translate(sx, tierY + midY * 0.5, 0);
      steelParts.push(hBeam);
    }
  }

  // 顶部栏杆横杆
  for (const rY of [height + 1.1]) {
    for (const sz of [-half, half]) {
      const rZ = new THREE.BoxGeometry(half * 2, 0.07, 0.07);
      rZ.translate(0, rY, sz);
      steelParts.push(rZ);
    }
    for (const sx of [-half, half]) {
      const rX = new THREE.BoxGeometry(0.07, 0.07, half * 2);
      rX.translate(sx, rY, 0);
      steelParts.push(rX);
    }
  }

  const steelMesh = new THREE.Mesh(normalizeAndMerge(steelParts), matSteel);
  steelMesh.castShadow = true;
  steelMesh.receiveShadow = true;
  group.add(steelMesh);

  // 3. 镂空钢格栅平台
  const plat = new THREE.Mesh(new THREE.BoxGeometry(4.35, 0.2, 4.35), matFloor);
  plat.position.y = height;
  plat.castShadow = true;
  plat.receiveShadow = true;
  group.add(plat);

  // 4. 围合高空沙袋防弹胸墙（正前留坡道入口）
  const parapetParts: THREE.BufferGeometry[] = [];
  const createSandbagRow = (cx: number, cz: number, rotY: number, count: number) => {
    for (let layer = 0; layer < 2; layer++) {
      for (let k = 0; k < count; k++) {
        const bag = new THREE.BoxGeometry(0.76, 0.26, 0.36);
        bag.translate((k - (count - 1) * 0.5) * 0.78 + (layer % 2) * 0.16, 0.14 + layer * 0.26, 0);
        bag.rotateY(rotY);
        bag.translate(cx, height + 0.1, cz);
        parapetParts.push(bag);
      }
    }
  };
  createSandbagRow(0, -1.9, 0, 5);
  createSandbagRow(-1.9, 0, Math.PI / 2, 5);
  createSandbagRow(1.9, 0, Math.PI / 2, 5);
  const parapetMesh = new THREE.Mesh(normalizeAndMerge(parapetParts), matSandbag);
  parapetMesh.castShadow = true;
  parapetMesh.receiveShadow = true;
  group.add(parapetMesh);

  // 5. 人字斜坡波纹钢屋顶
  const roofParts: THREE.BufferGeometry[] = [];
  const leftSlope = new THREE.BoxGeometry(2.55, 0.12, 4.7);
  leftSlope.rotateZ(0.24);
  leftSlope.translate(-1.18, height + 2.65, 0);
  roofParts.push(leftSlope);

  const rightSlope = new THREE.BoxGeometry(2.55, 0.12, 4.7);
  rightSlope.rotateZ(-0.24);
  rightSlope.translate(1.18, height + 2.65, 0);
  roofParts.push(rightSlope);

  const roofRidge = new THREE.BoxGeometry(0.32, 0.14, 4.72);
  roofRidge.translate(0, height + 2.94, 0);
  roofParts.push(roofRidge);

  const roofMesh = new THREE.Mesh(normalizeAndMerge(roofParts), matRoof);
  roofMesh.castShadow = true;
  group.add(roofMesh);

  // 航空红色爆闪障碍灯
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), beaconMat);
  beacon.position.set(0, height + 3.12, 0);
  group.add(beacon);

  return { group, beaconMat };
}
