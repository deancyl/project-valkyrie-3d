import * as THREE from 'three';

export interface PbrMapSet {
  map: THREE.CanvasTexture;
  normalMap?: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 轻量级透明边缘色彩扩散（仅 2 轮，消除双线性过滤黑边锯齿且 < 3ms）
 */
function bleedTransparentEdges(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const copy = new Uint8ClampedArray(d);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < h - 1; y++) {
      const rowOff = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = (rowOff + x) * 4;
        if (copy[idx + 3] > 20) continue;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        const neighbors = [idx - 4, idx + 4, idx - w * 4, idx + w * 4];
        for (let n = 0; n < 4; n++) {
          const nIdx = neighbors[n];
          if (copy[nIdx + 3] > 20) {
            rSum += copy[nIdx];
            gSum += copy[nIdx + 1];
            bSum += copy[nIdx + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          d[idx] = (rSum / cnt) | 0;
          d[idx + 1] = (gSum / cnt) | 0;
          d[idx + 2] = (bSum / cnt) | 0;
        }
      }
    }
    copy.set(d);
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * 高效无闭包 Sobel 滤波器：在 256x256 级别仅需 ~1.5ms 即可输出无缝切线法线贴图
 */
function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;
  const scale = strength / 255.0;

  for (let y = 0; y < h; y++) {
    const ym1 = (y === 0 ? h - 1 : y - 1) * w;
    const y0 = y * w;
    const yp1 = (y === h - 1 ? 0 : y + 1) * w;

    for (let x = 0; x < w; x++) {
      const xm1 = x === 0 ? w - 1 : x - 1;
      const xp1 = x === w - 1 ? 0 : x + 1;

      const tl = src[(ym1 + xm1) * 4];
      const t = src[(ym1 + x) * 4];
      const tr = src[(ym1 + xp1) * 4];
      const l = src[(y0 + xm1) * 4];
      const r = src[(y0 + xp1) * 4];
      const bl = src[(yp1 + xm1) * 4];
      const b = src[(yp1 + x) * 4];
      const br = src[(yp1 + xp1) * 4];

      const nx = -(tr + 2 * r + br - (tl + 2 * l + bl)) * scale;
      const ny = -(bl + 2 * b + br - (tl + 2 * t + tr)) * scale;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const idx = (y0 + x) * 4;
      dst[idx] = ((nx * invLen * 0.5 + 0.5) * 255) | 0;
      dst[idx + 1] = ((ny * invLen * 0.5 + 0.5) * 255) | 0;
      dst[idx + 2] = ((nz * invLen * 0.5 + 0.5) * 255) | 0;
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function finalizeColorTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  wrap = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function finalizeDataTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class PbrTextureLibrary {
  private mapSetCache = new Map<string, PbrMapSet>();
  private singleCache = new Map<string, THREE.CanvasTexture>();

  /** 1. 蒙大拿山谷战区地面 (512x512 Albedo + 256x256 NormalMap/RoughnessMap, 启动 <15ms) */
  public getTerrainMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('terrain');
    if (cached) return cached;

    const size = 512;
    const hSize = 256;
    const rnd = mulberry32(4102);

    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = hSize;
    hCan.height = hSize;
    const hCtx = hCan.getContext('2d')!;

    const rCan = document.createElement('canvas');
    rCan.width = hSize;
    rCan.height = hSize;
    const rCtx = rCan.getContext('2d')!;

    cCtx.fillStyle = '#474034';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, hSize, hSize);
    rCtx.fillStyle = '#eaeaea';
    rCtx.fillRect(0, 0, hSize, hSize);

    for (let i = 0; i < 160; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const rad = 14 + rnd() * 38;
      const isMoss = rnd() > 0.68;
      const g = cCtx.createRadialGradient(x, y, 2, x, y, rad);
      if (isMoss) {
        g.addColorStop(0, 'rgba(54, 66, 39, 0.34)');
        g.addColorStop(1, 'rgba(54, 66, 39, 0)');
      } else {
        const dark = rnd() > 0.5;
        g.addColorStop(0, dark ? 'rgba(38, 33, 27, 0.35)' : 'rgba(92, 82, 65, 0.28)');
        g.addColorStop(1, 'rgba(60, 52, 42, 0)');
      }
      cCtx.fillStyle = g;
      cCtx.beginPath();
      cCtx.arc(x, y, rad, 0, Math.PI * 2);
      cCtx.fill();

      const hv = isMoss ? 150 : 102 + Math.floor(rnd() * 44);
      hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.28)`;
      hCtx.beginPath();
      hCtx.arc(x * 0.5, y * 0.5, rad * 0.5, 0, Math.PI * 2);
      hCtx.fill();

      const rv = isMoss ? 226 : 220 + Math.floor(rnd() * 26);
      rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.25)`;
      rCtx.beginPath();
      rCtx.arc(x * 0.5, y * 0.5, rad * 0.5, 0, Math.PI * 2);
      rCtx.fill();
    }

    for (let i = 0; i < 4200; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const pType = rnd();
      if (pType < 0.28) {
        const sz = 1.5 + rnd() * 3.0;
        const tone = 58 + Math.floor(rnd() * 28);
        cCtx.fillStyle = `rgba(${tone}, ${tone - 3}, ${tone - 8}, 0.42)`;
        cCtx.fillRect(x, y, sz, sz * 0.8);
        const rDot = 1.5 + rnd();
        hCtx.fillStyle = 'rgba(154,154,154,0.32)';
        hCtx.beginPath();
        hCtx.ellipse(x * 0.5, y * 0.5, rDot, rDot * 0.8, rnd() * Math.PI, 0, Math.PI * 2);
        hCtx.fill();
      } else if (pType < 0.58) {
        const ang = rnd() * Math.PI * 2;
        const len = 3 + rnd() * 5;
        cCtx.strokeStyle = rnd() > 0.5 ? 'rgba(92, 72, 43, 0.55)' : 'rgba(66, 74, 42, 0.5)';
        cCtx.lineWidth = 1.0;
        cCtx.beginPath();
        cCtx.moveTo(x, y);
        cCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        cCtx.stroke();
      } else {
        const d = Math.floor(rnd() * 34);
        cCtx.fillStyle = `rgba(${56 + d}, ${48 + d}, ${38 + d}, 0.35)`;
        cCtx.fillRect(x, y, 2, 2);
        const hv = 116 + Math.floor(d * 0.8);
        hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.22)`;
        hCtx.fillRect(x * 0.5, y * 0.5, 1.5, 1.5);
      }
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 6, 6),
      normalMap: heightCanvasToNormalTexture(hCan, 1.35, 6, 6),
      roughnessMap: finalizeDataTex(rCan, 6, 6),
    };
    this.mapSetCache.set('terrain', res);
    return res;
  }

  /** 2. 高山花岗玄武岩肌理 (256x256) */
  public getRockMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('rock');
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(8219);
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#5e6266';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#828282';
    hCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 240; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const rx = 4 + rnd() * 18;
      const ry = 2 + rnd() * 8;
      const shade = 68 + Math.floor(rnd() * 62);
      cCtx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.42)`;
      cCtx.beginPath();
      cCtx.ellipse(x, y, rx, ry, (rnd() - 0.5) * 0.6, 0, Math.PI * 2);
      cCtx.fill();

      const hv = 85 + Math.floor(rnd() * 115);
      hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.48)`;
      hCtx.beginPath();
      hCtx.ellipse(x, y, rx, ry, (rnd() - 0.5) * 0.6, 0, Math.PI * 2);
      hCtx.fill();
    }

    for (let i = 0; i < 26; i++) {
      let cx = rnd() * size;
      let cy = rnd() * size;
      cCtx.strokeStyle = 'rgba(26, 28, 30, 0.58)';
      cCtx.lineWidth = 1.2;
      hCtx.strokeStyle = 'rgba(24, 24, 24, 0.85)';
      hCtx.lineWidth = 1.4;
      cCtx.beginPath();
      hCtx.beginPath();
      cCtx.moveTo(cx, cy);
      hCtx.moveTo(cx, cy);
      for (let s = 0; s < 4; s++) {
        cx += (rnd() - 0.3) * 20;
        cy += (rnd() - 0.5) * 14;
        cCtx.lineTo(cx, cy);
        hCtx.lineTo(cx, cy);
      }
      cCtx.stroke();
      hCtx.stroke();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 2, 2),
      normalMap: heightCanvasToNormalTexture(hCan, 3.0, 2, 2),
    };
    this.mapSetCache.set('rock', res);
    return res;
  }

  /** 3. 蒙大拿花旗松树皮材质 (128x256) */
  public getBarkMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('bark');
    if (cached) return cached;

    const w = 128;
    const h = 256;
    const rnd = mulberry32(9903);
    const colCan = document.createElement('canvas');
    colCan.width = w;
    colCan.height = h;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = w;
    hCan.height = h;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#3d2c20';
    cCtx.fillRect(0, 0, w, h);
    hCtx.fillStyle = '#888888';
    hCtx.fillRect(0, 0, w, h);

    for (let i = 0; i < 95; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const bw = 2 + rnd() * 5;
      const bh = 22 + rnd() * 64;
      const dark = rnd() > 0.45;
      cCtx.fillStyle = dark ? 'rgba(24, 16, 11, 0.7)' : 'rgba(88, 66, 46, 0.58)';
      cCtx.fillRect(x, y, bw, bh);

      hCtx.fillStyle = dark ? 'rgba(35,35,35,0.75)' : 'rgba(215,215,215,0.65)';
      hCtx.fillRect(x, y, bw, bh);
    }

    for (let i = 0; i < 28; i++) {
      cCtx.fillStyle = 'rgba(72, 88, 56, 0.28)';
      cCtx.beginPath();
      cCtx.ellipse(rnd() * w, rnd() * h, 3 + rnd() * 6, 5 + rnd() * 10, 0, 0, Math.PI * 2);
      cCtx.fill();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 2, 3),
      normalMap: heightCanvasToNormalTexture(hCan, 2.8, 2, 3),
    };
    this.mapSetCache.set('bark', res);
    return res;
  }

  /** 4. 真实松枝针叶 Alpha Cutout 卡片贴图 (256x256, 高速无黑边) */
  public getPineBranchMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('pine_branch');
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(1337);
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;
    cCtx.clearRect(0, 0, size, size);

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;
    hCtx.fillStyle = '#707070';
    hCtx.fillRect(0, 0, size, size);

    const twigs: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let s = 0; s < 14; s++) {
      const t = s / 13;
      const baseY = 239 - t * 198;
      const spread = (1.0 - t * 0.72) * 98;
      const side = s % 2 === 0 ? 1 : -1;
      const tipX = 128 + side * (spread * (0.68 + rnd() * 0.32));
      const tipY = baseY - (21 + rnd() * 24);
      twigs.push({ x0: 128, y0: baseY, x1: tipX, y1: tipY });
    }
    twigs.push({ x0: 128, y0: 75, x1: 128, y1: 14 });

    for (const tw of twigs) {
      const steps = 20;
      const dx = tw.x1 - tw.x0;
      const dy = tw.y1 - tw.y0;
      const baseAng = Math.atan2(dy, dx);
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const px = tw.x0 + dx * u;
        const py = tw.y0 + dy * u;
        for (const nSide of [-1, 1]) {
          const nAng = baseAng + nSide * (0.42 + rnd() * 0.58);
          const nLen = (12 + rnd() * 12) * (1.0 - u * 0.25);
          const nx = px + Math.cos(nAng) * nLen;
          const ny = py + Math.sin(nAng) * nLen;

          const shade = rnd();
          const gCol =
            shade < 0.35
              ? '#1e3522'
              : shade < 0.75
                ? '#2d4b2d'
                : shade < 0.94
                  ? '#3f6239'
                  : '#547341';
          cCtx.strokeStyle = gCol;
          cCtx.lineWidth = 2.0 + rnd() * 0.8;
          cCtx.lineCap = 'round';
          cCtx.beginPath();
          cCtx.moveTo(px, py);
          cCtx.lineTo(nx, ny);
          cCtx.stroke();

          const hv = 130 + Math.floor(shade * 110);
          hCtx.strokeStyle = `rgb(${hv},${hv},${hv})`;
          hCtx.lineWidth = 2.2;
          hCtx.lineCap = 'round';
          hCtx.beginPath();
          hCtx.moveTo(px, py);
          hCtx.lineTo(nx, ny);
          hCtx.stroke();
        }
      }
    }

    cCtx.strokeStyle = '#3f2a1c';
    cCtx.lineCap = 'round';
    cCtx.lineWidth = 4;
    cCtx.beginPath();
    cCtx.moveTo(128, 248);
    cCtx.lineTo(128, 24);
    cCtx.stroke();
    cCtx.lineWidth = 2.2;
    for (const tw of twigs) {
      cCtx.beginPath();
      cCtx.moveTo(tw.x0, tw.y0);
      cCtx.lineTo(tw.x1, tw.y1);
      cCtx.stroke();
    }

    bleedTransparentEdges(cCtx, size, size);

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1, false),
      normalMap: heightCanvasToNormalTexture(hCan, 1.6, 1, 1),
    };
    this.mapSetCache.set('pine_branch', res);
    return res;
  }

  /** 5. 野战枯草/草原灌丛 Alpha Cutout 贴图 (256x256) */
  public getGrassTuftTex(): THREE.CanvasTexture {
    const cached = this.singleCache.get('grass_tuft');
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(5521);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < 40; i++) {
      const baseX = 36 + rnd() * 184;
      const sway = (baseX - 128) * 0.42 + (rnd() - 0.5) * 44;
      const topY = 24 + rnd() * 98;
      const width = 4.5 + rnd() * 5;

      const grad = ctx.createLinearGradient(baseX, size, baseX + sway, topY);
      const variant = rnd();
      grad.addColorStop(0, '#232f17');
      grad.addColorStop(0.55, variant > 0.45 ? '#48592b' : '#585c30');
      grad.addColorStop(1, variant > 0.65 ? '#9c8649' : '#6f7c3c');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - width * 0.5, size);
      ctx.quadraticCurveTo(baseX + sway * 0.35 - width * 0.35, (size + topY) * 0.52, baseX + sway, topY);
      ctx.quadraticCurveTo(baseX + sway * 0.35 + width * 0.35, (size + topY) * 0.52, baseX + width * 0.5, size);
      ctx.closePath();
      ctx.fill();
    }

    bleedTransparentEdges(ctx, size, size);
    const tex = finalizeColorTex(canvas, 1, 1, false);
    this.singleCache.set('grass_tuft', tex);
    return tex;
  }

  /** 6. 军用伪装网 Scrim Netting Alpha Cutout 贴图 (128x128) */
  public getCamoNetTex(): THREE.CanvasTexture {
    const cached = this.singleCache.get('camo_net');
    if (cached) return cached;

    const size = 128;
    const rnd = mulberry32(7104);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#3f4931';
    ctx.fillRect(0, 0, size, size);

    const patches = ['#4e563a', '#313726', '#675e42', '#262b1f'];
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = patches[Math.floor(rnd() * patches.length)];
      ctx.beginPath();
      ctx.ellipse(rnd() * size, rnd() * size, 4 + rnd() * 8, 2.5 + rnd() * 5, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 85; i++) {
      ctx.beginPath();
      ctx.ellipse(rnd() * size, rnd() * size, 3 + rnd() * 6, 1.8 + rnd() * 3.5, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    bleedTransparentEdges(ctx, size, size);

    const tex = finalizeColorTex(canvas, 3, 2, true);
    this.singleCache.set('camo_net', tex);
    return tex;
  }

  /** 7. 风化浇筑混凝土防撞墩贴图 (256x128) */
  public getConcreteBarrierMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('concrete_barrier');
    if (cached) return cached;

    const w = 256;
    const h = 128;
    const rnd = mulberry32(3045);

    const colCan = document.createElement('canvas');
    colCan.width = w;
    colCan.height = h;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = w;
    hCan.height = h;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#757774';
    cCtx.fillRect(0, 0, w, h);
    hCtx.fillStyle = '#868686';
    hCtx.fillRect(0, 0, w, h);

    for (let i = 0; i < 1400; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const d = Math.floor(rnd() * 44) - 22;
      const v = 116 + d;
      cCtx.fillStyle = `rgba(${v},${v},${v - 2},0.42)`;
      cCtx.fillRect(x, y, 2, 2);
      const hv = 128 + d * 2;
      hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.5)`;
      hCtx.fillRect(x, y, 2, 2);
    }

    const mud = cCtx.createLinearGradient(0, 85, 0, h);
    mud.addColorStop(0, 'rgba(48, 41, 32, 0)');
    mud.addColorStop(1, 'rgba(44, 37, 28, 0.72)');
    cCtx.fillStyle = mud;
    cCtx.fillRect(0, 85, w, h - 85);

    cCtx.fillStyle = 'rgba(182, 132, 34, 0.72)';
    cCtx.fillRect(18, 24, 32, 9);
    cCtx.fillRect(w - 50, 24, 32, 9);
    cCtx.fillStyle = 'rgba(30, 34, 40, 0.55)';
    cCtx.font = 'bold 11px monospace';
    cCtx.fillText('FOB // RESTRICTED ZONE', 64, 32);

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1),
      normalMap: heightCanvasToNormalTexture(hCan, 2.2, 1, 1),
    };
    this.mapSetCache.set('concrete_barrier', res);
    return res;
  }

  /** 8. HESCO 艾斯科防爆沙筐 (256x256) */
  public getHescoMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('hesco');
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(6190);
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#928263';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#757575';
    hCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 450; i++) {
      const shade = 115 + Math.floor(rnd() * 48);
      cCtx.fillStyle = `rgba(${shade}, ${shade - 12}, ${shade - 32}, 0.38)`;
      cCtx.fillRect(rnd() * size, rnd() * size, 3 + rnd() * 6, 3 + rnd() * 6);
    }

    cCtx.strokeStyle = '#60666e';
    cCtx.lineWidth = 3.2;
    hCtx.strokeStyle = '#ffffff';
    hCtx.lineWidth = 4.0;
    const step = 32;
    for (let p = 0; p <= size; p += step) {
      cCtx.beginPath();
      cCtx.moveTo(p, 0);
      cCtx.lineTo(p, size);
      cCtx.moveTo(0, p);
      cCtx.lineTo(size, p);
      cCtx.stroke();

      hCtx.beginPath();
      hCtx.moveTo(p, 0);
      hCtx.lineTo(p, size);
      hCtx.moveTo(0, p);
      hCtx.lineTo(size, p);
      hCtx.stroke();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 2, 1),
      normalMap: heightCanvasToNormalTexture(hCan, 2.6, 2, 1),
    };
    this.mapSetCache.set('hesco', res);
    return res;
  }

  /** 9. 编织粗麻布沙袋贴图 (128x128) */
  public getBurlapSandbagMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('burlap');
    if (cached) return cached;

    const size = 128;
    const rnd = mulberry32(4411);
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#8b7757';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 4) {
      cCtx.fillStyle = y % 8 === 0 ? 'rgba(0,0,0,0.16)' : 'rgba(255,240,210,0.08)';
      cCtx.fillRect(0, y, size, 2);
      hCtx.fillStyle = y % 8 === 0 ? 'rgba(55,55,55,0.45)' : 'rgba(205,205,205,0.45)';
      hCtx.fillRect(0, y, size, 2);
    }
    for (let x = 0; x < size; x += 4) {
      cCtx.fillStyle = x % 8 === 0 ? 'rgba(0,0,0,0.14)' : 'rgba(255,240,210,0.06)';
      cCtx.fillRect(x, 0, 2, size);
      hCtx.fillStyle = x % 8 === 0 ? 'rgba(65,65,65,0.4)' : 'rgba(195,195,195,0.4)';
      hCtx.fillRect(x, 0, 2, size);
    }
    for (let i = 0; i < 200; i++) {
      cCtx.fillStyle = `rgba(60, 48, 32, ${0.1 + rnd() * 0.16})`;
      cCtx.fillRect(rnd() * size, rnd() * size, 4, 2);
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 2, 1),
      normalMap: heightCanvasToNormalTexture(hCan, 2.0, 2, 1),
    };
    this.mapSetCache.set('burlap', res);
    return res;
  }

  /** 共享瓦楞钢法线贴图 (仅算 1 次 256x128, 消除集装箱重复 Sobel 计算!) */
  private getCorrugatedNormalTex(): THREE.CanvasTexture {
    const cached = this.singleCache.get('corrugated_normal');
    if (cached) return cached;

    const w = 256;
    const h = 128;
    const hCan = document.createElement('canvas');
    hCan.width = w;
    hCan.height = h;
    const hCtx = hCan.getContext('2d')!;
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, w, h);

    const ribStep = 16;
    for (let x = 0; x < w; x += ribStep) {
      hCtx.fillStyle = '#c4c4c4';
      hCtx.fillRect(x, 0, ribStep * 0.42, h);
      hCtx.fillStyle = '#404040';
      hCtx.fillRect(x + ribStep * 0.42, 0, ribStep * 0.58, h);
    }
    const tex = heightCanvasToNormalTexture(hCan, 2.0, 2, 1);
    this.singleCache.set('corrugated_normal', tex);
    return tex;
  }

  /** 10. 军用 20ft 集装箱风化漆面、锈蚀边缘与钢印贴图 (512x256 + 共享法线) */
  public getContainerMaps(baseColorHex: string, label: string): PbrMapSet {
    const key = `container_${baseColorHex}_${label}`;
    const cached = this.mapSetCache.get(key);
    if (cached) return cached;

    const w = 512;
    const h = 256;
    const rnd = mulberry32(label.length * 911);

    const colCan = document.createElement('canvas');
    colCan.width = w;
    colCan.height = h;
    const cCtx = colCan.getContext('2d')!;

    cCtx.fillStyle = baseColorHex;
    cCtx.fillRect(0, 0, w, h);

    const ribStep = 18;
    for (let x = 0; x < w; x += ribStep) {
      cCtx.fillStyle = 'rgba(255,255,255,0.06)';
      cCtx.fillRect(x, 0, ribStep * 0.42, h);
      cCtx.fillStyle = 'rgba(0,0,0,0.16)';
      cCtx.fillRect(x + ribStep * 0.42, 0, ribStep * 0.58, h);
    }

    const topRust = cCtx.createLinearGradient(0, 0, 0, 48);
    topRust.addColorStop(0, 'rgba(66, 36, 18, 0.48)');
    topRust.addColorStop(1, 'rgba(66, 36, 18, 0)');
    cCtx.fillStyle = topRust;
    cCtx.fillRect(0, 0, w, 48);

    const botMud = cCtx.createLinearGradient(0, 175, 0, h);
    botMud.addColorStop(0, 'rgba(42, 34, 24, 0)');
    botMud.addColorStop(1, 'rgba(42, 34, 24, 0.72)');
    cCtx.fillStyle = botMud;
    cCtx.fillRect(0, 175, w, h - 175);

    for (let i = 0; i < 65; i++) {
      cCtx.fillStyle = rnd() > 0.4 ? 'rgba(92, 48, 24, 0.45)' : 'rgba(180, 185, 190, 0.22)';
      cCtx.fillRect(rnd() * w, rnd() * h, 5 + rnd() * 14, 2);
    }

    if (label) {
      cCtx.fillStyle = 'rgba(236, 240, 244, 0.84)';
      cCtx.font = 'bold 28px monospace';
      cCtx.fillText(label, 34, 64);
      cCtx.font = '13px monospace';
      cCtx.fillStyle = 'rgba(203, 213, 225, 0.78)';
      cCtx.fillText('ISO 1CC // TARE 2,280 KG // MIL-STD-810', 34, 90);
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1),
      normalMap: this.getCorrugatedNormalTex(),
    };
    this.mapSetCache.set(key, res);
    return res;
  }

  /** 11. 穿孔马斯顿钢板 (PSP) 与风化沥青停机坪贴图 (512x512 + 256x256法线) */
  public getHelipadMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('helipad');
    if (cached) return cached;

    const size = 512;
    const hSize = 256;
    const rnd = mulberry32(2088);

    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = hSize;
    hCan.height = hSize;
    const hCtx = hCan.getContext('2d')!;

    const rCan = document.createElement('canvas');
    rCan.width = hSize;
    rCan.height = hSize;
    const rCtx = rCan.getContext('2d')!;

    cCtx.fillStyle = '#323539';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, hSize, hSize);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, hSize, hSize);

    for (let i = 0; i < 2800; i++) {
      const shade = 38 + Math.floor(rnd() * 34);
      cCtx.fillStyle = `rgba(${shade},${shade},${shade + 2},0.45)`;
      cCtx.fillRect(rnd() * size, rnd() * size, 2, 2);
      const hv = 100 + Math.floor(rnd() * 55);
      hCtx.fillStyle = `rgba(${hv},${hv},${hv},0.45)`;
      hCtx.fillRect(rnd() * hSize, rnd() * hSize, 2, 2);
    }

    for (let y = 90; y < 422; y += 18) {
      cCtx.strokeStyle = 'rgba(16, 18, 22, 0.55)';
      cCtx.lineWidth = 1.6;
      cCtx.beginPath();
      cCtx.moveTo(80, y);
      cCtx.lineTo(432, y);
      cCtx.stroke();

      hCtx.fillStyle = '#525252';
      hCtx.fillRect(40, y * 0.5, 176, 2);
      for (let x = 96; x < 420; x += 14) {
        hCtx.fillStyle = '#404040';
        hCtx.fillRect(x * 0.5, y * 0.5 + 4, 2, 2);
      }
    }

    cCtx.strokeStyle = 'rgba(202, 152, 42, 0.72)';
    cCtx.lineWidth = 11;
    cCtx.beginPath();
    cCtx.arc(256, 256, 170, 0, Math.PI * 2);
    cCtx.stroke();

    cCtx.setLineDash([18, 11]);
    cCtx.lineWidth = 5;
    cCtx.strokeRect(60, 60, 392, 392);
    cCtx.setLineDash([]);

    cCtx.fillStyle = 'rgba(224, 228, 232, 0.78)';
    cCtx.font = 'bold 155px monospace';
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    cCtx.fillText('H', 256, 256);

    cCtx.font = 'bold 19px monospace';
    cCtx.fillStyle = 'rgba(202, 152, 42, 0.8)';
    cCtx.fillText('LZ-ALPHA // MAX 12T', 256, 409);

    for (let i = 0; i < 24; i++) {
      const gx = 80 + rnd() * 352;
      const gy = 80 + rnd() * 352;
      const rad = 10 + rnd() * 28;
      const oil = cCtx.createRadialGradient(gx, gy, 1, gx, gy, rad);
      oil.addColorStop(0, rnd() > 0.5 ? 'rgba(22, 20, 18, 0.48)' : 'rgba(84, 74, 58, 0.35)');
      oil.addColorStop(1, 'rgba(40, 40, 40, 0)');
      cCtx.fillStyle = oil;
      cCtx.beginPath();
      cCtx.arc(gx, gy, rad, 0, Math.PI * 2);
      cCtx.fill();

      rCtx.fillStyle = 'rgba(95, 95, 95, 0.45)';
      rCtx.beginPath();
      rCtx.arc(gx * 0.5, gy * 0.5, rad * 0.35, 0, Math.PI * 2);
      rCtx.fill();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1, false),
      normalMap: heightCanvasToNormalTexture(hCan, 2.0, 1, 1),
      roughnessMap: finalizeDataTex(rCan, 1, 1),
    };
    this.mapSetCache.set('helipad', res);
    return res;
  }

  /** 12. 工业防爆油桶磨损锈蚀金属贴图 (256x256) */
  public getFuelBarrelMaps(baseHex: string, label: string): PbrMapSet {
    const key = `barrel_${baseHex}_${label}`;
    const cached = this.mapSetCache.get(key);
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(7731);
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = baseHex;
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);

    const grease = cCtx.createLinearGradient(0, 0, 0, 75);
    grease.addColorStop(0, 'rgba(20, 18, 16, 0.72)');
    grease.addColorStop(1, 'rgba(20, 18, 16, 0)');
    cCtx.fillStyle = grease;
    cCtx.fillRect(0, 0, size, 75);

    for (let i = 0; i < 85; i++) {
      cCtx.fillStyle = rnd() > 0.4 ? 'rgba(90, 44, 22, 0.42)' : 'rgba(180, 185, 190, 0.25)';
      cCtx.fillRect(rnd() * size, rnd() * size, 3 + rnd() * 12, 2 + rnd() * 4);
      hCtx.fillStyle = 'rgba(55,55,55,0.45)';
      hCtx.fillRect(rnd() * size, rnd() * size, 3 + rnd() * 10, 2 + rnd() * 3);
    }

    cCtx.fillStyle = 'rgba(210, 154, 36, 0.78)';
    cCtx.fillRect(0, 112, size, 22);
    cCtx.fillStyle = 'rgba(24, 24, 24, 0.85)';
    cCtx.font = 'bold 14px monospace';
    cCtx.fillText(label, 18, 128);

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1),
      normalMap: heightCanvasToNormalTexture(hCan, 1.8, 1, 1),
    };
    this.mapSetCache.set(key, res);
    return res;
  }

  /** 13. 镂空钢格栅平台纹理 (128x128) */
  public getSteelGratingMaps(): PbrMapSet {
    const cached = this.mapSetCache.get('grating');
    if (cached) return cached;

    const size = 128;
    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    cCtx.fillStyle = '#383f47';
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(0, 0, size, size);

    cCtx.strokeStyle = '#181c22';
    cCtx.lineWidth = 3;
    hCtx.strokeStyle = '#303030';
    hCtx.lineWidth = 4;
    for (let p = 0; p <= size; p += 16) {
      cCtx.beginPath();
      cCtx.moveTo(p, 0);
      cCtx.lineTo(p, size);
      cCtx.moveTo(0, p);
      cCtx.lineTo(size, p);
      cCtx.stroke();

      hCtx.beginPath();
      hCtx.moveTo(p, 0);
      hCtx.lineTo(p, size);
      hCtx.moveTo(0, p);
      hCtx.lineTo(size, p);
      hCtx.stroke();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 4, 4),
      normalMap: heightCanvasToNormalTexture(hCan, 2.2, 4, 4),
    };
    this.mapSetCache.set('grating', res);
    return res;
  }

  /** 14. 柔性烟雾絮状 Sprite 贴图 (128x128) */
  public getSoftSmokeTexture(): THREE.CanvasTexture {
    const cached = this.singleCache.get('soft_smoke');
    if (cached) return cached;

    const size = 128;
    const rnd = mulberry32(9021);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < 18; i++) {
      const cx = 64 + (rnd() - 0.5) * 42;
      const cy = 64 + (rnd() - 0.5) * 42;
      const rad = 18 + rnd() * 26;
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      const shade = 34 + Math.floor(rnd() * 34);
      g.addColorStop(0, `rgba(${shade}, ${shade + 1}, ${shade + 4}, 0.24)`);
      g.addColorStop(0.55, `rgba(${shade}, ${shade}, ${shade + 2}, 0.1)`);
      g.addColorStop(1, 'rgba(36, 36, 38, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = finalizeColorTex(canvas, 1, 1, false);
    this.singleCache.set('soft_smoke', tex);
    return tex;
  }

  /** 15. 燃烧火舌羽化透明贴图 (128x128) */
  public getFlameTongueTexture(): THREE.CanvasTexture {
    const cached = this.singleCache.get('flame_tongue');
    if (cached) return cached;

    const size = 128;
    const rnd = mulberry32(1408);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < 14; i++) {
      const bx = 64 + (rnd() - 0.5) * 22;
      const topY = 11 + rnd() * 34;
      const w = 18 + rnd() * 13;
      const g = ctx.createLinearGradient(bx, 120, bx, topY);
      g.addColorStop(0, 'rgba(255, 245, 180, 0.92)');
      g.addColorStop(0.32, 'rgba(255, 138, 30, 0.78)');
      g.addColorStop(0.72, 'rgba(210, 48, 12, 0.35)');
      g.addColorStop(1, 'rgba(120, 20, 5, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(bx - w, 121);
      ctx.quadraticCurveTo(bx - w * 0.45 + (rnd() - 0.5) * 9, 64, bx + (rnd() - 0.5) * 10, topY);
      ctx.quadraticCurveTo(bx + w * 0.45 + (rnd() - 0.5) * 9, 64, bx + w, 121);
      ctx.closePath();
      ctx.fill();
    }

    const tex = finalizeColorTex(canvas, 1, 1, false);
    this.singleCache.set('flame_tongue', tex);
    return tex;
  }

  /** 16. 战术防撕裂迷彩织物 PBR 贴图集 (支持阵营配色缓存，无 DOM 时安全返回 null) */
  public getTacticalFabricMaps(
    variant: 'camo' | 'dark' | 'ct' | 't' | 'cult' = 'camo'
  ): PbrMapSet | null {
    if (typeof document === 'undefined') return null;
    const key = `tactical_fabric_${variant}`;
    const cached = this.mapSetCache.get(key);
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(
      variant === 'camo' ? 5101 : variant === 'dark' ? 5102 : variant === 'ct' ? 5103 : variant === 't' ? 5104 : 5105
    );

    const palettes: Record<
      typeof variant,
      { base: string; b1: string; b2: string; speck: string; roughMin: number }
    > = {
      camo: { base: '#5f6b4b', b1: '#3f4931', b2: '#8a7e5c', speck: '#292e21', roughMin: 198 },
      dark: { base: '#252930', b1: '#1a1d24', b2: '#333942', speck: '#111419', roughMin: 195 },
      ct: { base: '#243247', b1: '#1b2638', b2: '#344761', speck: '#141c28', roughMin: 198 },
      t: { base: '#6e5c44', b1: '#574734', b2: '#8a7659', speck: '#3e3326', roughMin: 212 },
      cult: { base: '#4a3531', b1: '#352422', b2: '#5f463f', speck: '#231615', roughMin: 208 },
    };
    const pal = palettes[variant];

    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    const rCan = document.createElement('canvas');
    rCan.width = size;
    rCan.height = size;
    const rCtx = rCan.getContext('2d')!;

    cCtx.fillStyle = pal.base;
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = `rgb(${pal.roughMin},${pal.roughMin},${pal.roughMin})`;
    rCtx.fillRect(0, 0, size, size);

    // 多层迷彩斑块（暗/浅叠加）
    for (let i = 0; i < 48; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const w = 18 + rnd() * 44;
      const h = 10 + rnd() * 24;
      const rot = rnd() * Math.PI;
      cCtx.save();
      cCtx.translate(x, y);
      cCtx.rotate(rot);
      cCtx.fillStyle = i % 2 === 0 ? pal.b1 : pal.b2;
      cCtx.globalAlpha = 0.58;
      cCtx.beginPath();
      cCtx.ellipse(0, 0, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();
    }

    // Ripstop 格纹经纬编织细纹
    cCtx.globalAlpha = 0.16;
    cCtx.strokeStyle = pal.speck;
    cCtx.lineWidth = 1;
    hCtx.strokeStyle = 'rgba(155,155,155,0.22)';
    hCtx.lineWidth = 1;
    for (let p = 0; p < size; p += 8) {
      cCtx.beginPath();
      cCtx.moveTo(p, 0);
      cCtx.lineTo(p, size);
      cCtx.moveTo(0, p);
      cCtx.lineTo(size, p);
      cCtx.stroke();

      hCtx.beginPath();
      hCtx.moveTo(p, 0);
      hCtx.lineTo(p, size);
      hCtx.moveTo(0, p);
      hCtx.lineTo(size, p);
      hCtx.stroke();
    }
    cCtx.globalAlpha = 1;

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 2, 2),
      normalMap: heightCanvasToNormalTexture(hCan, 1.1, 2, 2),
      roughnessMap: finalizeDataTex(rCan, 2, 2),
    };
    this.mapSetCache.set(key, res);
    return res;
  }

  /** 17. 哑光烤漆防弹装甲 / 复合凯夫拉板 PBR 贴图集 */
  public getArmorPlateMaps(tint: 'olive' | 'charcoal' | 'navy' | 'crimson' = 'charcoal'): PbrMapSet | null {
    if (typeof document === 'undefined') return null;
    const key = `armor_plate_${tint}`;
    const cached = this.mapSetCache.get(key);
    if (cached) return cached;

    const size = 256;
    const rnd = mulberry32(tint === 'olive' ? 6201 : tint === 'charcoal' ? 6202 : tint === 'navy' ? 6203 : 6204);
    const baseColors: Record<typeof tint, string> = {
      olive: '#3b4232',
      charcoal: '#242933',
      navy: '#223045',
      crimson: '#3d2224',
    };

    const colCan = document.createElement('canvas');
    colCan.width = size;
    colCan.height = size;
    const cCtx = colCan.getContext('2d')!;

    const hCan = document.createElement('canvas');
    hCan.width = size;
    hCan.height = size;
    const hCtx = hCan.getContext('2d')!;

    const rCan = document.createElement('canvas');
    rCan.width = size;
    rCan.height = size;
    const rCtx = rCan.getContext('2d')!;

    cCtx.fillStyle = baseColors[tint];
    cCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#929292';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, 0, size, size);

    // 装甲分片接缝与角落铆钉
    cCtx.strokeStyle = 'rgba(10, 12, 16, 0.55)';
    cCtx.lineWidth = 2;
    hCtx.strokeStyle = '#3c3c3c';
    hCtx.lineWidth = 2;
    for (const step of [64, 128, 192]) {
      cCtx.strokeRect(4, step - 58, size - 8, 54);
      hCtx.strokeRect(4, step - 58, size - 8, 54);
    }

    // 细微金属划痕（拉低粗糙度展现边缘反光）
    for (let i = 0; i < 45; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const len = 6 + rnd() * 18;
      const ang = rnd() * Math.PI * 2;
      cCtx.strokeStyle = 'rgba(170, 180, 195, 0.22)';
      cCtx.lineWidth = 1;
      cCtx.beginPath();
      cCtx.moveTo(x, y);
      cCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      cCtx.stroke();

      rCtx.strokeStyle = 'rgba(90, 90, 90, 0.5)';
      rCtx.beginPath();
      rCtx.moveTo(x, y);
      rCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      rCtx.stroke();
    }

    const res: PbrMapSet = {
      map: finalizeColorTex(colCan, 1, 1),
      normalMap: heightCanvasToNormalTexture(hCan, 1.4, 1, 1),
      roughnessMap: finalizeDataTex(rCan, 1, 1),
    };
    this.mapSetCache.set(key, res);
    return res;
  }
}
