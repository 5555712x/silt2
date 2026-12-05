import { AbyssAudioEngine } from './audio';
import { ProceduralTexturePack, ResourceManager } from './resourceManager';
import {
  AbyssLeviathanEntity,
  AmbientMote,
  BackgroundRelic,
  CavernPillar,
  CoralStructure,
  DiverState,
  JellyfishEntity,
  MinnowEntity,
  MutantFishEntity,
  Particle,
  PulseWave,
  RockNode,
  TrashItem,
  WildlifeEntity,
  WormfishEntity,
} from './types';
import { clamp, getBiomeAt, WORLD } from './worldGen';

export interface HeadlampPoint {
  x: number;
  y: number;
  hit: boolean;
  grazing: number;
}

export class AbyssRenderer {
  textures: ProceduralTexturePack = {
    rockGrainPattern: null,
    abyssScalePattern: null,
    eelSkinPattern: null,
    suitPattern: null,
  };
  private resources: ResourceManager | null = null;
  lightMaskCanvas: HTMLCanvasElement;
  lightMaskCtx: CanvasRenderingContext2D;
  smoothedHeadlampPoints: HeadlampPoint[] | null = null;

  constructor(resources?: ResourceManager) {
    this.resources = resources ?? null;
    this.lightMaskCanvas = document.createElement('canvas');
    const maskCtx = this.lightMaskCanvas.getContext('2d');
    if (!maskCtx) {
      throw new Error('無法建立光影遮罩 Canvas Context');
    }
    this.lightMaskCtx = maskCtx;
  }

  resetLightingCache(): void {
    this.smoothedHeadlampPoints = null;
  }

  syncResources(resources: ResourceManager, ctx: CanvasRenderingContext2D): void {
    this.resources = resources;
    this.textures = resources.buildProceduralPatterns(ctx);
  }

  private raycastHeadlampObstacle(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    maxDist: number,
    nearbyRocks: RockNode[]
  ): {
    dist: number;
    extendedDist: number;
    hit: boolean;
    grazing: number;
    bendSign: number;
    x: number;
    y: number;
    extX: number;
    extY: number;
  } {
    let closestDist = maxDist;
    let hitNormalX = 0;
    let hitNormalY = 0;
    let hitSomething = false;
    let hitRock: RockNode | null = null;
    let grazingFactor = 0;
    let bendSign = 0;

    for (let i = 0; i < nearbyRocks.length; i++) {
      const rk = nearbyRocks[i];
      const cx = rk.x;
      const cy = rk.y;
      const r = rk.radius;

      const fx = ox - cx;
      const fy = oy - cy;
      const b = fx * dx + fy * dy;
      const c = fx * fx + fy * fy - r * r;

      if (c > 0 && b > 0) continue;
      const discr = b * b - c;
      if (discr < 0) continue;

      const t = -b - Math.sqrt(discr);
      if (t >= 0 && t < closestDist) {
        closestDist = t;
        const hx = ox + dx * t;
        const hy = oy + dy * t;
        const invR = 1 / Math.max(0.001, r);
        hitNormalX = (hx - cx) * invR;
        hitNormalY = (hy - cy) * invR;

        const dotIncidence = clamp(Math.abs(dx * hitNormalX + dy * hitNormalY), 0, 1);
        grazingFactor = clamp(1 - dotIncidence * 0.78, 0.15, 1);

        const toCenterX = cx - ox;
        const toCenterY = cy - oy;
        const crossRayCenter = dx * toCenterY - dy * toCenterX;
        if (Math.abs(crossRayCenter) > 0.5) {
          bendSign = crossRayCenter >= 0 ? 1 : -1;
        } else {
          const tangentCross = dx * -hitNormalY - dy * hitNormalX;
          bendSign = tangentCross >= 0 ? 1 : -1;
        }

        hitSomething = true;
        hitRock = rk;
      }
    }

    let extendedDist = closestDist;
    let diffractedEndX = ox + dx * closestDist;
    let diffractedEndY = oy + dy * closestDist;

    if (hitSomething && hitRock) {
      const edgeRim = Math.min(34, hitRock.radius * 0.42);
      const diffractionLen = 24 + Math.pow(grazingFactor, 1.05) * 72;
      extendedDist = Math.min(maxDist, closestDist + edgeRim + diffractionLen);

      const minBendRad = (10 * Math.PI) / 180;
      const extraBendRad = ((24 * Math.PI) / 180) * grazingFactor;
      const bendAngle = bendSign * (minBendRad + extraBendRad);
      const diffractedAngle = Math.atan2(dy, dx) + bendAngle;

      const remainLen = Math.max(0, extendedDist - closestDist);
      const hx = ox + dx * closestDist;
      const hy = oy + dy * closestDist;
      diffractedEndX = hx + Math.cos(diffractedAngle) * remainLen;
      diffractedEndY = hy + Math.sin(diffractedAngle) * remainLen;
    }

    return {
      dist: closestDist,
      extendedDist,
      hit: hitSomething,
      grazing: grazingFactor,
      bendSign,
      x: ox + dx * closestDist,
      y: oy + dy * closestDist,
      extX: diffractedEndX,
      extY: diffractedEndY,
    };
  }

  private computeHeadlampCone(
    originX: number,
    originY: number,
    diverAngle: number,
    maxBeamLen: number,
    rocks: RockNode[]
  ): HeadlampPoint[] {
    const halfCone = 0.305;
    const sampleCount = 72;
    const searchBound = maxBeamLen + 200;
    const nearbyRocks: RockNode[] = [];

    for (let i = 0; i < rocks.length; i++) {
      const rk = rocks[i];
      if (Math.abs(rk.x - originX) <= searchBound && Math.abs(rk.y - originY) <= searchBound) {
        nearbyRocks.push(rk);
      }
    }

    const rawPoints: HeadlampPoint[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const t = sampleCount > 1 ? i / (sampleCount - 1) : 0.5;
      const norm = t * 2 - 1;
      const rayAngle = diverAngle + norm * halfCone;
      const dx = Math.cos(rayAngle);
      const dy = Math.sin(rayAngle);
      const rayMaxLen = maxBeamLen * (1 - Math.pow(Math.abs(norm), 2.4) * 0.12);

      const hitInfo = this.raycastHeadlampObstacle(originX, originY, dx, dy, rayMaxLen, nearbyRocks);
      rawPoints.push({
        x: hitInfo.extX,
        y: hitInfo.extY,
        hit: hitInfo.hit,
        grazing: hitInfo.grazing,
      });
    }

    const spatialPoints: HeadlampPoint[] = rawPoints.map((pt, idx) => {
      const prev = rawPoints[Math.max(0, idx - 1)];
      const next = rawPoints[Math.min(rawPoints.length - 1, idx + 1)];
      return {
        x: prev.x * 0.2 + pt.x * 0.6 + next.x * 0.2,
        y: prev.y * 0.2 + pt.y * 0.6 + next.y * 0.2,
        hit: pt.hit,
        grazing: pt.grazing,
      };
    });

    if (!this.smoothedHeadlampPoints || this.smoothedHeadlampPoints.length !== spatialPoints.length) {
      this.smoothedHeadlampPoints = spatialPoints.map((p) => ({ ...p }));
      return this.smoothedHeadlampPoints;
    }

    const posBlend = 0.34;
    for (let i = 0; i < spatialPoints.length; i++) {
      const curr = spatialPoints[i];
      const prevSmoothed = this.smoothedHeadlampPoints[i];
      prevSmoothed.x += (curr.x - prevSmoothed.x) * posBlend;
      prevSmoothed.y += (curr.y - prevSmoothed.y) * posBlend;
      prevSmoothed.hit = curr.hit;
      prevSmoothed.grazing = curr.grazing;
    }

    return this.smoothedHeadlampPoints;
  }

  private traceSmoothConePath(
    targetCtx: CanvasRenderingContext2D,
    originSx: number,
    originSy: number,
    boundaryPoints: HeadlampPoint[],
    offsetX: number,
    offsetY: number,
    zoom: number
  ): void {
    targetCtx.beginPath();
    targetCtx.moveTo(originSx, originSy);
    if (boundaryPoints.length === 0) {
      targetCtx.closePath();
      return;
    }

    const pts = boundaryPoints.map((p) => ({
      x: (p.x - offsetX) * zoom,
      y: (p.y - offsetY) * zoom,
    }));

    targetCtx.lineTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) * 0.5;
      const midY = (pts[i].y + pts[i + 1].y) * 0.5;
      targetCtx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const lastPt = pts[pts.length - 1];
    targetCtx.lineTo(lastPt.x, lastPt.y);
    targetCtx.closePath();
  }

  drawAbyssalBackdrop(
    ctx: CanvasRenderingContext2D,
    worldViewW: number,
    worldViewH: number,
    offsetX: number,
    offsetY: number,
    globalTime: number,
    backgroundRelics: BackgroundRelic[],
    coralStructures: CoralStructure[],
    cavernPillars: CavernPillar[],
    ambientMotes: AmbientMote[]
  ): void {
    ctx.fillStyle = '#040507';
    ctx.fillRect(0, 0, worldViewW, worldViewH);

    const zoneGrads = [
      {
        cx: 2992 - offsetX,
        cy: WORLD.height * 0.34 - offsetY,
        r: 2150,
        inner: 'rgba(26, 62, 80, 0.36)',
        outer: 'rgba(26, 62, 80, 0)',
      },
      {
        cx: WORLD.width * 0.5 - offsetX,
        cy: WORLD.height * 0.1 - offsetY,
        r: 2240,
        inner: 'rgba(78, 66, 36, 0.32)',
        outer: 'rgba(78, 66, 36, 0)',
      },
      {
        cx: 2376 - offsetX,
        cy: WORLD.height * 0.78 - offsetY,
        r: 2060,
        inner: 'rgba(10, 38, 78, 0.44)',
        outer: 'rgba(10, 38, 78, 0)',
      },
      {
        cx: 7260 - offsetX,
        cy: WORLD.height * 0.74 - offsetY,
        r: 2360,
        inner: 'rgba(62, 36, 18, 0.42)',
        outer: 'rgba(62, 36, 18, 0)',
      },
    ];

    for (const zg of zoneGrads) {
      if (
        zg.cx + zg.r < 0 ||
        zg.cx - zg.r > worldViewW ||
        zg.cy + zg.r < 0 ||
        zg.cy - zg.r > worldViewH
      ) {
        continue;
      }
      const grad = ctx.createRadialGradient(zg.cx, zg.cy, 60, zg.cx, zg.cy, zg.r);
      grad.addColorStop(0, zg.inner);
      grad.addColorStop(1, zg.outer);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, worldViewW, worldViewH);
    }

    // 上層海域斜射光束（珊瑚礁區與淺海區水下光影細節）
    if (offsetY < WORLD.height * 0.6) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const raySpacing = 520;
      const firstRayIdx = Math.max(0, Math.floor((offsetX - 400) / raySpacing));
      const lastRayIdx = Math.min(20, Math.ceil((offsetX + worldViewW + 400) / raySpacing));
      for (let idx = firstRayIdx; idx <= lastRayIdx; idx++) {
        const baseWorldX = idx * raySpacing + ((idx * 173) % 210);
        const sway = Math.sin(globalTime * 0.42 + idx * 1.37) * 46;
        const topX = baseWorldX + sway - offsetX;
        const topY = -offsetY;
        const beamLen = 1950 + (idx % 3) * 320;
        const bottomX = topX + 360 + Math.cos(globalTime * 0.35 + idx) * 28;
        const bottomY = topY + beamLen;
        if (bottomY < 0 || topY > worldViewH) continue;

        const halfTopW = 55 + (idx % 3) * 22;
        const halfBotW = 185 + (idx % 3) * 44;
        const rayAlpha = 0.045 + 0.02 * Math.sin(globalTime * 0.65 + idx * 0.9);
        const rayGrad = ctx.createLinearGradient(topX, Math.max(0, topY), bottomX, bottomY);
        rayGrad.addColorStop(0, `rgba(232, 240, 224, ${(rayAlpha * 1.45).toFixed(3)})`);
        rayGrad.addColorStop(0.45, `rgba(186, 218, 224, ${rayAlpha.toFixed(3)})`);
        rayGrad.addColorStop(1, 'rgba(186, 218, 224, 0)');

        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(topX - halfTopW, topY);
        ctx.lineTo(topX + halfTopW, topY);
        ctx.lineTo(bottomX + halfBotW, bottomY);
        ctx.lineTo(bottomX - halfBotW, bottomY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    const bx1 = 24 - offsetX;
    const by1 = 24 - offsetY;
    const bw = WORLD.width - 48;
    const bh = WORLD.height - 48;
    ctx.strokeStyle = 'rgba(229, 231, 235, 0.18)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(bx1, by1, bw, bh);

    for (const rel of backgroundRelics) {
      const rx = rel.x - offsetX;
      const ry = rel.y - offsetY;
      if (rx < -180 || rx > worldViewW + 180 || ry < -180 || ry > worldViewH + 180) continue;
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(rel.rot);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-rel.w * 0.5, -rel.h * 0.5, rel.w, rel.h);
      ctx.restore();
    }

    for (const cor of coralStructures) {
      const cx = cor.x - offsetX;
      const cy = cor.y - offsetY;
      if (cx < -120 || cx > worldViewW + 120 || cy < -120 || cy > worldViewH + 120) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(cor.scale, cor.scale);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.24)';
      ctx.lineWidth = 1.4;
      for (let b = 0; b < cor.branches; b++) {
        const ang =
          -Math.PI * 0.85 +
          (b / Math.max(1, cor.branches - 1)) * Math.PI * 0.7 +
          Math.sin(globalTime * 1.4 + cor.phase + b) * 0.06;
        const len = 18 + (b % 2) * 8;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(
          Math.cos(ang) * len * 0.5,
          Math.sin(ang) * len * 0.5 - 4,
          Math.cos(ang) * len,
          Math.sin(ang) * len
        );
        ctx.stroke();
        ctx.fillStyle = 'rgba(241, 245, 249, 0.34)';
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * len, Math.sin(ang) * len, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const pil of cavernPillars) {
      const px = pil.x - offsetX;
      const py = pil.y - offsetY;
      if (px < -120 || px > worldViewW + 120 || py < -120 || py > worldViewH + 120) continue;
      ctx.save();
      ctx.translate(px, py);
      ctx.fillStyle = 'rgba(9, 11, 15, 0.72)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, pil.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    for (const m of ambientMotes) {
      const mx = m.x - offsetX;
      const my = m.y - offsetY;
      if (mx < -20 || mx > worldViewW + 20 || my < -20 || my > worldViewH + 20) continue;
      ctx.fillStyle = `rgba(226, 232, 240, ${m.alpha})`;
      ctx.beginPath();
      ctx.arc(mx, my, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawRocks(
    ctx: CanvasRenderingContext2D,
    reefChains: RockNode[][],
    offsetX: number,
    offsetY: number,
    globalTime = 0
  ): void {
    const rockFill = this.textures.rockGrainPattern || '#080809';
    const coralFill = '#241e14';

    // 第一層：陰影與連岩橋接底層
    for (const chain of reefChains) {
      if (!Array.isArray(chain) || chain.length === 0) continue;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 岩石水下投影陰影（朝右下投射立體陰影）
      for (const rk of chain) {
        if (!rk.vertices || rk.vertices.length === 0) continue;
        const sx = rk.x - offsetX + 7;
        const sy = rk.y - offsetY + 9;
        ctx.beginPath();
        for (let i = 0; i < rk.vertices.length; i++) {
          const v = rk.vertices[i];
          if (i === 0) ctx.moveTo(sx + v.x * 1.04, sy + v.y * 1.04);
          else ctx.lineTo(sx + v.x * 1.04, sy + v.y * 1.04);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(2, 3, 5, 0.56)';
        ctx.fill();
      }

      for (const rk of chain) {
        if (!rk.bridgeFromPrev) continue;
        const b = rk.bridgeFromPrev;
        const isCoral = getBiomeAt(rk.x, rk.y).id === 'coral';
        ctx.beginPath();
        ctx.moveTo(b.x1 - offsetX, b.y1 - offsetY);
        ctx.quadraticCurveTo(b.cx - offsetX, b.cy - offsetY, b.x2 - offsetX, b.y2 - offsetY);
        ctx.strokeStyle = isCoral ? coralFill : rockFill;
        ctx.lineWidth = b.halfW * 2.08;
        ctx.stroke();
      }

      for (const rk of chain) {
        if (!rk.vertices || rk.vertices.length === 0) continue;
        const sx = rk.x - offsetX;
        const sy = rk.y - offsetY;
        const isCoral = getBiomeAt(rk.x, rk.y).id === 'coral';
        ctx.beginPath();
        for (let i = 0; i < rk.vertices.length; i++) {
          const v = rk.vertices[i];
          if (i === 0) ctx.moveTo(sx + v.x, sy + v.y);
          else ctx.lineTo(sx + v.x, sy + v.y);
        }
        ctx.closePath();
        ctx.fillStyle = isCoral ? coralFill : rockFill;
        ctx.fill();
      }

      ctx.restore();
    }

    // 第二層：本體明暗層次、珊瑚礁岩體或岩石裂隙，以及飄逸海草／珊瑚枝枒
    for (const chain of reefChains) {
      if (!Array.isArray(chain) || chain.length === 0) continue;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const rk of chain) {
        if (rk.bridgeFromPrev) {
          const b = rk.bridgeFromPrev;
          const isCoral = getBiomeAt(rk.x, rk.y).id === 'coral';
          ctx.beginPath();
          ctx.moveTo(b.x1 - offsetX, b.y1 - offsetY);
          ctx.quadraticCurveTo(b.cx - offsetX, b.cy - offsetY, b.x2 - offsetX, b.y2 - offsetY);
          ctx.lineWidth = b.halfW * 1.92;
          ctx.strokeStyle = isCoral ? coralFill : rockFill;
          ctx.stroke();
        }
      }

      for (const rk of chain) {
        if (!rk.vertices || rk.vertices.length === 0) continue;
        const sx = rk.x - offsetX;
        const sy = rk.y - offsetY;
        const biomeId = getBiomeAt(rk.x, rk.y).id;
        const isCoral = biomeId === 'coral';

        // 岩體主輪廓路徑
        ctx.beginPath();
        for (let i = 0; i < rk.vertices.length; i++) {
          const v = rk.vertices[i];
          if (i === 0) ctx.moveTo(sx + v.x, sy + v.y);
          else ctx.lineTo(sx + v.x, sy + v.y);
        }
        ctx.closePath();

        if (isCoral) {
          // 珊瑚礁區：石灰質分層珊瑚礁體（暖米棕漸層 + 光影立體面）
          const reefGrad = ctx.createRadialGradient(
            sx - rk.radius * 0.28,
            sy - rk.radius * 0.28,
            rk.radius * 0.1,
            sx + rk.radius * 0.18,
            sy + rk.radius * 0.22,
            rk.radius * 1.15
          );
          reefGrad.addColorStop(0, '#443925');
          reefGrad.addColorStop(0.55, '#2b2317');
          reefGrad.addColorStop(1, '#14100a');
          ctx.fillStyle = reefGrad;
          ctx.fill();

          ctx.strokeStyle = 'rgba(235, 218, 174, 0.44)';
          ctx.lineWidth = 1.45;
          ctx.stroke();

          // 珊瑚礁層狀礁盤與孔隙紋理
          ctx.fillStyle = 'rgba(214, 192, 142, 0.14)';
          ctx.beginPath();
          for (let i = 0; i < rk.vertices.length; i++) {
            const v = rk.vertices[i];
            const px = sx + v.x * 0.62 - rk.radius * 0.08;
            const py = sy + v.y * 0.62 - rk.radius * 0.08;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = 'rgba(18, 14, 10, 0.68)';
          for (let p = 0; p < 3; p++) {
            const pa = (rk.x * 0.03 + p * 2.1) % (Math.PI * 2);
            const pr = rk.radius * (0.24 + p * 0.14);
            ctx.beginPath();
            ctx.arc(sx + Math.cos(pa) * pr, sy + Math.sin(pa) * pr, 2.2 + (p % 2) * 1.4, 0, Math.PI * 2);
            ctx.fill();
          }

          // 珊瑚礁體表面分枝珊瑚叢（從礁盤生長出枝狀鹿角珊瑚與微微發光珊瑚蟲尖端）
          const branchAnchorCount = Math.max(3, Math.min(6, Math.floor(rk.radius / 14)));
          for (let b = 0; b < branchAnchorCount; b++) {
            const baseAng = (b / branchAnchorCount) * Math.PI * 2 + ((rk.x + rk.y) % 10) * 0.15;
            const bx = sx + Math.cos(baseAng) * rk.radius * 0.72;
            const by = sy + Math.sin(baseAng) * rk.radius * 0.72;
            const mainLen = 11 + ((b + Math.floor(rk.radius)) % 8);
            const sway = Math.sin(globalTime * 1.2 + b * 1.7 + rk.x * 0.01) * 0.07;
            const tipAng = baseAng + sway;
            const tx = bx + Math.cos(tipAng) * mainLen;
            const ty = by + Math.sin(tipAng) * mainLen;

            ctx.strokeStyle = b % 2 === 0 ? 'rgba(232, 206, 152, 0.74)' : 'rgba(209, 178, 134, 0.68)';
            ctx.lineWidth = 2.1;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.quadraticCurveTo(
              (bx + tx) * 0.5 + Math.cos(tipAng + 1.3) * 3,
              (by + ty) * 0.5 + Math.sin(tipAng + 1.3) * 3,
              tx,
              ty
            );
            ctx.stroke();

            // 珊瑚分叉小枝
            for (const forkSign of [-1, 1]) {
              const fAng = tipAng + forkSign * 0.52;
              const fx = (bx + tx) * 0.52 + Math.cos(fAng) * (mainLen * 0.56);
              const fy = (by + ty) * 0.52 + Math.sin(fAng) * (mainLen * 0.56);
              ctx.lineWidth = 1.45;
              ctx.beginPath();
              ctx.moveTo((bx + tx) * 0.52, (by + ty) * 0.52);
              ctx.lineTo(fx, fy);
              ctx.stroke();

              ctx.fillStyle = 'rgba(254, 243, 199, 0.82)';
              ctx.beginPath();
              ctx.arc(fx, fy, 1.55, 0, Math.PI * 2);
              ctx.fill();
            }

            ctx.fillStyle = 'rgba(255, 247, 214, 0.88)';
            ctx.beginPath();
            ctx.arc(tx, ty, 1.85, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // 非珊瑚區岩石：純黑白灰階深海岩石（僅珊瑚礁區岩石帶有色彩）
          ctx.fillStyle = rockFill;
          ctx.fill();

          const rockShadeGrad = ctx.createLinearGradient(
            sx - rk.radius * 0.85,
            sy - rk.radius * 0.85,
            sx + rk.radius * 0.85,
            sy + rk.radius * 0.85
          );
          rockShadeGrad.addColorStop(0, 'rgba(228, 228, 231, 0.13)');
          rockShadeGrad.addColorStop(0.45, 'rgba(24, 24, 27, 0)');
          rockShadeGrad.addColorStop(1, 'rgba(3, 3, 4, 0.52)');
          ctx.fillStyle = rockShadeGrad;
          ctx.fill();

          ctx.strokeStyle = 'rgba(180, 180, 188, 0.28)';
          ctx.lineWidth = 1.35;
          ctx.stroke();

          ctx.strokeStyle = 'rgba(18, 18, 20, 0.78)';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(sx - rk.radius * 0.45, sy - rk.radius * 0.2);
          ctx.lineTo(sx + rk.radius * 0.1, sy + rk.radius * 0.15);
          ctx.lineTo(sx + rk.radius * 0.42, sy - rk.radius * 0.12);
          ctx.stroke();
        }

        // 岩石上附著飄蕩的水下海草（依 globalTime 柔和擺動）
        if (rk.sporeClusters && rk.sporeClusters.length > 0) {
          for (const cluster of rk.sporeClusters) {
            const anchorSx = sx + cluster.anchorX;
            const anchorSy = sy + cluster.anchorY;
            for (let sIdx = 0; sIdx < cluster.stalks.length; sIdx++) {
              const stalk = cluster.stalks[sIdx];
              const baseAng = stalk.angle;
              const perpAng = baseAng + Math.PI * 0.5;
              const segCount = 3;
              const segLen = stalk.len / segCount;

              ctx.beginPath();
              let cxPos = anchorSx;
              let cyPos = anchorSy;
              ctx.moveTo(cxPos, cyPos);

              for (let seg = 1; seg <= segCount; seg++) {
                const wave = Math.sin(globalTime * 1.9 + stalk.phase + seg * 0.82) * (2.6 + seg * 1.75);
                const driftAng = baseAng + Math.sin(globalTime * 1.15 + stalk.phase) * 0.14;
                const nx = anchorSx + Math.cos(driftAng) * (seg * segLen) + Math.cos(perpAng) * wave;
                const ny = anchorSy + Math.sin(driftAng) * (seg * segLen) + Math.sin(perpAng) * wave;
                const ctrlX = (cxPos + nx) * 0.5 + Math.cos(perpAng) * wave * 0.32;
                const ctrlY = (cyPos + ny) * 0.5 + Math.sin(perpAng) * wave * 0.32;
                ctx.quadraticCurveTo(ctrlX, ctrlY, nx, ny);
                cxPos = nx;
                cyPos = ny;
              }

              if (isCoral) {
                ctx.strokeStyle = sIdx % 2 === 0 ? 'rgba(138, 178, 146, 0.62)' : 'rgba(176, 198, 142, 0.56)';
              } else if (biomeId === 'shallow') {
                ctx.strokeStyle = sIdx % 2 === 0 ? 'rgba(94, 148, 134, 0.58)' : 'rgba(126, 174, 162, 0.50)';
              } else {
                // 深海區與洞穴區海草為無色彩純黑白灰階
                ctx.strokeStyle = sIdx % 2 === 0 ? 'rgba(120, 120, 124, 0.40)' : 'rgba(156, 156, 160, 0.32)';
              }
              ctx.lineWidth = Math.max(1.15, stalk.tipR * 0.85);
              ctx.stroke();
            }
          }
        }
      }

      ctx.restore();
    }
  }

  drawTrashItems(ctx: CanvasRenderingContext2D, trashItems: TrashItem[], offsetX: number, offsetY: number): void {
    for (const t of trashItems) {
      const sx = t.x - offsetX;
      const sy = t.y - offsetY;
      const glint = 0.5 + 0.5 * Math.sin(t.glintPhase);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(t.rot);

      ctx.strokeStyle = `rgba(248, 250, 252, ${0.42 + glint * 0.42})`;
      ctx.fillStyle = 'rgba(30, 35, 44, 0.88)';
      ctx.lineWidth = 1.25;

      if (t.kind === 'can') {
        ctx.fillRect(-6, -9, 12, 18);
        ctx.strokeRect(-6, -9, 12, 18);
        ctx.beginPath();
        ctx.moveTo(-6, -3);
        ctx.lineTo(6, -3);
        ctx.moveTo(-6, 3);
        ctx.lineTo(6, 3);
        ctx.stroke();
      } else if (t.kind === 'bottle') {
        ctx.beginPath();
        ctx.moveTo(-3, -11);
        ctx.lineTo(3, -11);
        ctx.lineTo(3, -6);
        ctx.lineTo(6, -2);
        ctx.lineTo(6, 10);
        ctx.lineTo(-6, 10);
        ctx.lineTo(-6, -2);
        ctx.lineTo(-3, -6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (t.kind === 'net') {
        ctx.beginPath();
        ctx.arc(0, 0, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-9, -9);
        ctx.lineTo(9, 9);
        ctx.moveTo(9, -9);
        ctx.lineTo(-9, 9);
        ctx.moveTo(-12, 0);
        ctx.lineTo(12, 0);
        ctx.moveTo(0, -12);
        ctx.lineTo(0, 12);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(-8, -7);
        ctx.quadraticCurveTo(0, -11, 8, -6);
        ctx.quadraticCurveTo(11, 2, 6, 9);
        ctx.quadraticCurveTo(-2, 11, -9, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.fillStyle = `rgba(255, 255, 255, ${0.25 + glint * 0.55})`;
      ctx.beginPath();
      ctx.arc(0, 0, 1.8 + glint * 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  private drawAbyssalMawFish(
    ctx: CanvasRenderingContext2D,
    w: MutantFishEntity,
    offsetX: number,
    offsetY: number,
    globalTime: number
  ): void {
    const sx = w.x - offsetX;
    const sy = w.y - offsetY;
    const sScale = w.sizeScale || 1;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(w.facingAngle + (w.bodySway || 0) * 0.45);

    const tailAmp = w.lungeTimer > 0 ? 14.5 : w.alert ? 11.2 : 6.2;
    const wag = Math.sin(w.tailPhase) * tailAmp;
    const bellyPulse = 1 + Math.sin(w.spinePhase * 0.85) * (w.alert ? 0.09 : 0.05);
    const biteForward = w.biteAnimTimer > 0 ? Math.sin((1 - w.biteAnimTimer / 0.22) * Math.PI) * 6.2 : 0;
    const scalePulse = w.lungeTimer > 0 ? 1.1 : w.telegraphTimer > 0 ? 1.05 : 1.0;
    ctx.translate(biteForward, 0);
    ctx.scale(scalePulse * 1.2 * sScale, scalePulse * 1.2 * sScale);

    const lureTime = (w.lurePhase || 0) + globalTime * (w.alert ? 6.4 : 2.8);
    const jawRatio = clamp(w.jawOpen, 0, 1.6);
    const tearStretch = Math.max(0, jawRatio - 0.85);
    const openFactor = clamp(jawRatio * 0.96, 0, 1.54);
    const openNorm = clamp(openFactor / 1.5, 0, 1);
    const spreadDeg = clamp(4 + Math.pow(openNorm, 0.72) * 152, 4, 156);
    const halfSpreadRad = spreadDeg * 0.5 * (Math.PI / 180);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-26, -7.5 + wag * 0.25);
    ctx.lineTo(-50, -17.5 + wag * 0.58);
    ctx.quadraticCurveTo(-54, wag * 0.64, -50, 17.5 + wag * 0.58);
    ctx.lineTo(-26, 7.5 + wag * 0.25);
    ctx.closePath();
    const tailGrad = ctx.createLinearGradient(-26, 0, -52, wag * 0.6);
    tailGrad.addColorStop(0, 'rgba(14, 17, 23, 0.96)');
    tailGrad.addColorStop(1, 'rgba(203, 213, 225, 0.36)');
    ctx.fillStyle = tailGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.58)';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.4)';
    ctx.lineWidth = 0.9;
    for (let r = -5; r <= 5; r++) {
      ctx.beginPath();
      ctx.moveTo(-27, r * 1.25 + wag * 0.25);
      ctx.lineTo(-50, r * 3.0 + wag * 0.58);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(-17, -14.5 * bellyPulse);
    ctx.lineTo(-35, -25.5 * bellyPulse + wag * 0.25);
    ctx.quadraticCurveTo(-38, -17 * bellyPulse + wag * 0.32, -28, -9.5 + wag * 0.22);
    ctx.closePath();
    ctx.fillStyle = 'rgba(18, 22, 29, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.52)';
    ctx.lineWidth = 1.05;
    ctx.stroke();

    for (let d = 0; d < 6; d++) {
      const t = d / 5;
      ctx.beginPath();
      ctx.moveTo(-18 - t * 9, -13.5 * bellyPulse + t * 3);
      ctx.lineTo(-35 - t * 2, -24.5 * bellyPulse + t * 6.5 + wag * 0.27);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(-19, 13.5 * bellyPulse);
    ctx.lineTo(-28, 23.5 * bellyPulse + wag * 0.22);
    ctx.lineTo(-22, 25.5 * bellyPulse + wag * 0.22);
    ctx.lineTo(-16, 15.5 * bellyPulse);
    ctx.closePath();
    ctx.fillStyle = 'rgba(18, 22, 29, 0.9)';
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const mouthPivotX = 16.8 + tearStretch * 1.45;
    const mouthPivotY = 0.5;
    const upperJawLen = 20.2 + openFactor * 3.4;
    const lowerJawLen = 22.2 + openFactor * 4.0;
    const upperAngle = -halfSpreadRad * 0.84;
    const lowerAngle = halfSpreadRad * 0.9;

    const upperJawTipX = mouthPivotX + Math.cos(upperAngle) * upperJawLen;
    const upperJawTipY = mouthPivotY + Math.sin(upperAngle) * upperJawLen;
    const jawHingeX = mouthPivotX - 5.6 - openFactor * 2.3;
    const jawHingeY = mouthPivotY + Math.sin(lowerAngle) * (lowerJawLen * 0.88);
    const lowerJawTipX = mouthPivotX + Math.cos(lowerAngle) * lowerJawLen;
    const lowerJawTipY = mouthPivotY + Math.sin(lowerAngle) * lowerJawLen;
    const throatX = mouthPivotX - 3.4 - openFactor * 3.5;
    const throatY = mouthPivotY + Math.sin(lowerAngle) * (lowerJawLen * 0.22);

    const bodyGrad = ctx.createRadialGradient(-2, 5, 4, -4, 4, 38);
    bodyGrad.addColorStop(0, '#363f4e');
    bodyGrad.addColorStop(0.55, '#0c0f14');
    bodyGrad.addColorStop(1, '#020305');

    ctx.beginPath();
    ctx.moveTo(15.5, -17 - openFactor * 2.6);
    ctx.quadraticCurveTo(10, -20 - openFactor * 1.5, 5.5, -20.5);
    ctx.bezierCurveTo(-4, -25 * bellyPulse, -16, -19.5 * bellyPulse, -27, -7.5 + wag * 0.25);
    ctx.lineTo(-27, 7.5 + wag * 0.25);
    ctx.bezierCurveTo(-18, 13.5 * bellyPulse, -15, 29 * bellyPulse, 0, 29 * bellyPulse);
    ctx.bezierCurveTo(8, 29 * bellyPulse, 11, 22.5 + openFactor * 4.2, jawHingeX, jawHingeY);
    ctx.quadraticCurveTo(
      (jawHingeX + lowerJawTipX) * 0.5 + 2.5,
      (jawHingeY + lowerJawTipY) * 0.5 + 3.2,
      lowerJawTipX,
      lowerJawTipY
    );
    const mouthCurveScale = clamp(openFactor * 2, 0, 1);
    ctx.quadraticCurveTo(
      (lowerJawTipX + throatX) * 0.5 - 1.5 * mouthCurveScale,
      (lowerJawTipY + throatY) * 0.5 - 2.2 * mouthCurveScale,
      throatX,
      throatY + 2.5 * mouthCurveScale
    );
    ctx.quadraticCurveTo(
      (throatX + upperJawTipX) * 0.5 - 1.2 * mouthCurveScale,
      (throatY + upperJawTipY) * 0.5 - 2.5 * mouthCurveScale,
      upperJawTipX,
      upperJawTipY
    );
    ctx.quadraticCurveTo(
      (upperJawTipX + 15.5) * 0.5 + 1.5,
      (upperJawTipY - 17 - openFactor * 2.6) * 0.5 - 2.0,
      15.5,
      -17 - openFactor * 2.6
    );
    ctx.closePath();

    ctx.fillStyle = this.textures.abyssScalePattern || bodyGrad;
    ctx.fill();

    ctx.save();
    ctx.globalAlpha = 0.74;
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = w.alert ? 'rgba(248, 250, 252, 0.78)' : 'rgba(226, 232, 240, 0.62)';
    ctx.lineWidth = 1.45;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let sp = 0; sp <= 8; sp++) {
      const t = sp / 8;
      const sxLine = -24 + t * 34;
      const syLine = Math.sin(w.spinePhase - t * 3.8) * (w.alert ? 3.2 : 1.8);
      if (sp === 0) ctx.moveTo(sxLine, syLine);
      else ctx.lineTo(sxLine, syLine);
    }
    ctx.stroke();

    const pustules = [
      { x: -6, y: 18 * bellyPulse, r: 3.9 },
      { x: -13, y: 12 * bellyPulse, r: 3.1 },
      { x: 2, y: 20 * bellyPulse, r: 3.3 },
      { x: -10, y: -13 * bellyPulse, r: 2.9 },
      { x: 3, y: -12, r: 2.6 },
      { x: -17, y: 3, r: 2.8 },
      { x: -3, y: 8 * bellyPulse, r: 2.4 },
    ];
    for (let i = 0; i < pustules.length; i++) {
      const p = pustules[i];
      const throb = 1 + Math.sin(globalTime * (w.alert ? 6.8 : 4.2) + i * 1.7) * 0.24;
      ctx.fillStyle = 'rgba(12, 14, 19, 0.94)';
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * throb, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(248, 250, 252, 0.52)';
      ctx.beginPath();
      ctx.arc(p.x - 0.7, p.y - 0.7, p.r * 0.36 * throb, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.48)';
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    ctx.moveTo(6, -15);
    ctx.quadraticCurveTo(9, 2, 11, 16 + openFactor * 3);
    ctx.stroke();

    const gillOpen = 1.2 + openFactor * 1.45 + Math.sin(w.tailPhase * 0.9) * 0.4;
    for (let g = 0; g < 3; g++) {
      const gx = 2 - g * 3.4;
      const gyTop = -8 + g * 1.5;
      const gyBot = 10 - g * 1.2;
      ctx.strokeStyle = '#030405';
      ctx.lineWidth = gillOpen;
      ctx.beginPath();
      ctx.moveTo(gx, gyTop);
      ctx.quadraticCurveTo(gx - 2.2, (gyTop + gyBot) * 0.5, gx + 0.8, gyBot);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.3)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(gx + 0.8, gyTop);
      ctx.quadraticCurveTo(gx - 1.4, (gyTop + gyBot) * 0.5, gx + 1.6, gyBot);
      ctx.stroke();
    }

    ctx.save();
    if (openFactor > 0.08) {
      const midTipX = (upperJawTipX + lowerJawTipX) * 0.5;
      const midTipY = (upperJawTipY + lowerJawTipY) * 0.5;
      const mawFrontX = Math.max(midTipX, mouthPivotX + 4.2 + openFactor * 4.6);

      ctx.beginPath();
      ctx.moveTo(upperJawTipX, upperJawTipY);
      ctx.quadraticCurveTo(
        (throatX + upperJawTipX) * 0.5 - 1.2 * mouthCurveScale,
        (throatY + upperJawTipY) * 0.5 - 2.5 * mouthCurveScale,
        throatX,
        throatY + 2.5 * mouthCurveScale
      );
      ctx.quadraticCurveTo(
        (lowerJawTipX + throatX) * 0.5 - 1.5 * mouthCurveScale,
        (lowerJawTipY + throatY) * 0.5 - 2.2 * mouthCurveScale,
        lowerJawTipX,
        lowerJawTipY
      );
      ctx.quadraticCurveTo(mawFrontX, midTipY, upperJawTipX, upperJawTipY);
      ctx.closePath();

      const mawGrad = ctx.createRadialGradient(throatX, throatY, 1, mouthPivotX + 3, mouthPivotY, 25);
      mawGrad.addColorStop(0, '#010102');
      mawGrad.addColorStop(0.68, '#0b0d12');
      mawGrad.addColorStop(1, '#1e242e');
      ctx.fillStyle = mawGrad;
      ctx.fill();

      if (openFactor > 0.72) {
        const tearAlpha = clamp((openFactor - 0.72) * 0.92, 0.2, 0.85);
        ctx.strokeStyle = `rgba(248, 250, 252, ${tearAlpha})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(jawHingeX, jawHingeY);
        ctx.lineTo(jawHingeX - 5.4 - tearStretch * 3.1, jawHingeY + 4.6 + tearStretch * 2.3);
        ctx.moveTo(upperJawTipX - 2.5, upperJawTipY + 1.5);
        ctx.lineTo(upperJawTipX + 1.5, upperJawTipY - 4.6 - tearStretch * 2.3);
        ctx.stroke();
      }

      const toothOpenScale = clamp((openFactor - 0.08) / 0.35, 0, 1) * (0.72 + openFactor * 0.34);
      const upperTeethCount = 10;
      for (let u = 0; u < upperTeethCount; u++) {
        const frac = u / (upperTeethCount - 1);
        const bx = throatX + (upperJawTipX - throatX) * (0.22 + frac * 0.78);
        const by = throatY + (upperJawTipY - throatY) * (0.22 + frac * 0.78);
        const toothLen = (3.6 + (u % 2) * 1.9) * toothOpenScale;
        const inwardAngle = upperAngle + Math.PI * 0.52;

        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(bx - Math.cos(upperAngle) * 1.15, by - Math.sin(upperAngle) * 1.15);
        ctx.lineTo(bx + Math.cos(inwardAngle) * toothLen, by + Math.sin(inwardAngle) * toothLen);
        ctx.lineTo(bx + Math.cos(upperAngle) * 1.15, by + Math.sin(upperAngle) * 1.15);
        ctx.closePath();
        ctx.fill();
      }

      const lowerTeethCount = 9;
      for (let l = 0; l < lowerTeethCount; l++) {
        const frac = l / (lowerTeethCount - 1);
        const bx = throatX + (lowerJawTipX - throatX) * (0.25 + frac * 0.75);
        const by = throatY + (lowerJawTipY - throatY) * (0.25 + frac * 0.75);
        const toothLen = (3.2 + ((l + 1) % 2) * 1.7) * toothOpenScale;
        const inwardAngle = lowerAngle - Math.PI * 0.52;

        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(bx - Math.cos(lowerAngle) * 1.05, by - Math.sin(lowerAngle) * 1.05);
        ctx.lineTo(bx + Math.cos(inwardAngle) * toothLen, by + Math.sin(inwardAngle) * toothLen);
        ctx.lineTo(bx + Math.cos(lowerAngle) * 1.05, by + Math.sin(lowerAngle) * 1.05);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // 嘴巴閉合時繪製咬合嘴縫線條
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(throatX, throatY);
      ctx.lineTo((upperJawTipX + lowerJawTipX) * 0.5, (upperJawTipY + lowerJawTipY) * 0.5);
      ctx.stroke();
    }
    ctx.restore();

    const lureBaseX = 8;
    const lureBaseY = -19.5;
    const lureTipX = 16.5 + Math.sin(lureTime * 1.15) * 4.5 + openFactor * 1.9;
    const lureTipY = -36 - openFactor * 4.4 + Math.cos(lureTime * 0.95) * 3.0;

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.75)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(lureBaseX, lureBaseY);
    ctx.quadraticCurveTo(14, -29.5, lureTipX, lureTipY);
    ctx.stroke();

    const escaPulse = 0.78 + 0.24 * Math.sin(lureTime * 2.5);
    const escaGrad = ctx.createRadialGradient(lureTipX, lureTipY, 0.5, lureTipX, lureTipY, 8.2 * escaPulse);
    escaGrad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    escaGrad.addColorStop(0.45, 'rgba(224, 242, 254, 0.55)');
    escaGrad.addColorStop(1, 'rgba(224, 242, 254, 0)');
    ctx.fillStyle = escaGrad;
    ctx.beginPath();
    ctx.arc(lureTipX, lureTipY, 8.2 * escaPulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(lureTipX, lureTipY, 2.4 * escaPulse, 0, Math.PI * 2);
    ctx.fill();

    const eyeX = 11.5;
    const eyeY = -9.5 - openFactor * 1.4;
    const eyeTremor = w.alert ? Math.sin(globalTime * 22) * 0.65 : 0;

    ctx.fillStyle = '#07090d';
    ctx.strokeStyle = 'rgba(243, 244, 246, 0.88)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(eyeX + 0.8 + eyeTremor * 0.4, eyeY - 0.3, 1.6, 0, Math.PI * 2);
    ctx.fill();

    const extraEyes = [
      { x: 14.2, y: -4.2 - openFactor * 1.1, r: 2.2 },
      { x: 6.2, y: -14.8 - openFactor * 1.5, r: 1.9 },
      { x: -1.5, y: -15.2 - openFactor * 0.8, r: 1.7 },
    ];
    for (let e = 0; e < extraEyes.length; e++) {
      const ex = extraEyes[e];
      const jit = Math.sin(globalTime * (14 + e * 3) + e) * 0.45;
      ctx.fillStyle = '#050608';
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.68)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.arc(ex.x + jit * 0.3, ex.y, ex.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(ex.x + ex.r * 0.25 + jit, ex.y - ex.r * 0.15, ex.r * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawRealisticJellyfish(
    ctx: CanvasRenderingContext2D,
    w: JellyfishEntity,
    offsetX: number,
    offsetY: number,
    globalTime: number
  ): void {
    const sx = w.x - offsetX;
    const sy = w.y - offsetY;
    const sizeScale = w.sizeScale || 1;
    const moveAngle = w.facingAngle || 0;
    const stretch = w.bellStretch || 0;
    const pulse = Math.sin(w.pulsePhase || 0);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(moveAngle + Math.PI * 0.5);
    ctx.scale(sizeScale, sizeScale);

    const bellW = 20.5 * (1 - stretch * 0.17);
    const bellH = 15.2 * (1 + stretch * 0.25 - Math.max(0, -stretch) * 0.08);
    const rimLift = stretch * 3.4;

    const tentacles =
      Array.isArray(w.tentacles) && w.tentacles.length > 0
        ? w.tentacles
        : [
            { normX: -0.7, length: 44, segments: 6, phase: 0, frilled: false },
            { normX: -0.25, length: 54, segments: 7, phase: 1.1, frilled: true },
            { normX: 0.25, length: 52, segments: 7, phase: 2.2, frilled: true },
            { normX: 0.7, length: 42, segments: 6, phase: 3.3, frilled: false },
          ];

    ctx.save();
    for (let i = 0; i < tentacles.length; i++) {
      const ten = tentacles[i];
      const anchorX = ten.normX * (bellW * 0.78);
      const anchorY = bellH * 0.34 - rimLift * 0.45;
      const segs = ten.segments || 6;
      const len = ten.length * (1 + stretch * 0.08);
      const stepY = len / segs;

      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);

      let curX = anchorX;
      let curY = anchorY;
      for (let s = 1; s <= segs; s++) {
        const frac = s / segs;
        const lagWave = Math.sin(globalTime * 3.4 - s * 0.68 + ten.phase + w.pulsePhase * 0.5);
        const dragSway = Math.cos(globalTime * 1.9 + ten.phase) * 3.5;
        const frillFlutter = ten.frilled
          ? Math.sin(globalTime * 6.5 - s * 1.35 + ten.phase) * (2.6 * frac)
          : 0;

        const nextX =
          anchorX * (1 - frac * 0.32) + lagWave * (3.2 + frac * 7.5) + dragSway * frac + frillFlutter;
        const nextY = anchorY + stepY * s * (1 - Math.abs(lagWave) * 0.06);
        const midX = (curX + nextX) * 0.5;
        const midY = (curY + nextY) * 0.5;
        ctx.quadraticCurveTo(curX, curY, midX, midY);
        curX = nextX;
        curY = nextY;
      }
      ctx.lineTo(curX, curY);

      if (ten.frilled) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.68)';
        ctx.lineWidth = 2.25;
      } else {
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.42)';
        ctx.lineWidth = 1.05;
      }
      ctx.lineCap = 'round';
      ctx.stroke();

      if (ten.frilled) {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.86)';
        for (let d = 2; d <= segs; d += 2) {
          const df = d / segs;
          const dotX =
            anchorX * (1 - df * 0.32) +
            Math.sin(globalTime * 3.4 - d * 0.68 + ten.phase) * (3.2 + df * 7.5);
          const dotY = anchorY + stepY * d;
          ctx.beginPath();
          ctx.arc(dotX, dotY, 1.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // 柔和生物發光外暈（整體光亮提升約 20%）
    const auraGrad = ctx.createRadialGradient(0, -bellH * 0.25, 2, 0, -bellH * 0.2, bellW * 2.15);
    auraGrad.addColorStop(0, 'rgba(224, 242, 254, 0.26)');
    auraGrad.addColorStop(0.55, 'rgba(147, 197, 253, 0.11)');
    auraGrad.addColorStop(1, 'rgba(147, 197, 253, 0)');
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.arc(0, -bellH * 0.2, bellW * 2.15, 0, Math.PI * 2);
    ctx.fill();

    const bellGrad = ctx.createRadialGradient(0, -bellH * 0.32, 2, 0, -bellH * 0.05, bellW * 1.25);
    bellGrad.addColorStop(0, 'rgba(248, 252, 255, 0.96)');
    bellGrad.addColorStop(0.48, 'rgba(165, 212, 255, 0.42)');
    bellGrad.addColorStop(0.85, 'rgba(116, 180, 252, 0.22)');
    bellGrad.addColorStop(1, 'rgba(224, 242, 254, 0.58)');

    ctx.beginPath();
    ctx.moveTo(-bellW, bellH * 0.42 - rimLift);
    ctx.bezierCurveTo(-bellW * 1.08, -bellH * 0.88, -bellW * 0.45, -bellH * 1.18, 0, -bellH * 1.18);
    ctx.bezierCurveTo(bellW * 0.45, -bellH * 1.18, bellW * 1.08, -bellH * 0.88, bellW, bellH * 0.42 - rimLift);

    const rimSteps = 8;
    for (let r = rimSteps; r >= 0; r--) {
      const rt = r / rimSteps;
      const rx = bellW - rt * (bellW * 2);
      const ruffle = Math.sin(rt * Math.PI * 6 + w.pulsePhase * 1.4) * 1.35;
      const ry = bellH * 0.24 - rimLift * 0.65 + ruffle;
      ctx.lineTo(rx, ry);
    }
    ctx.closePath();

    ctx.fillStyle = bellGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(248, 252, 255, 0.9)';
    ctx.lineWidth = 1.45;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.32)';
    ctx.lineWidth = 0.9;
    for (let rib = -3; rib <= 3; rib++) {
      const ribFrac = rib / 3;
      ctx.beginPath();
      ctx.moveTo(ribFrac * 3.5, -bellH * 0.96);
      ctx.quadraticCurveTo(
        ribFrac * bellW * 0.65,
        -bellH * 0.35,
        ribFrac * bellW * 0.92,
        bellH * 0.32 - rimLift * 0.7
      );
      ctx.stroke();
    }

    const spotAlpha = clamp(0.52 + 0.34 * Math.sin(globalTime * 2.8 + (w.spotSeed || 0)), 0.2, 0.96);
    ctx.fillStyle = `rgba(255, 255, 255, ${spotAlpha})`;
    const spots = [
      { x: -bellW * 0.42, y: -bellH * 0.62, r: 1.65 },
      { x: 0, y: -bellH * 0.76, r: 1.85 },
      { x: bellW * 0.42, y: -bellH * 0.62, r: 1.65 },
      { x: -bellW * 0.65, y: -bellH * 0.22, r: 1.35 },
      { x: bellW * 0.65, y: -bellH * 0.22, r: 1.35 },
    ];
    for (const sp of spots) {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const gonadScale = 0.92 + pulse * 0.14;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    for (let q = 0; q < 4; q++) {
      const qa = q * Math.PI * 0.5 + Math.PI * 0.25;
      const gx = Math.cos(qa) * 4.4 * gonadScale;
      const gy = Math.sin(qa) * 3.5 * gonadScale - bellH * 0.26;
      ctx.beginPath();
      ctx.arc(gx, gy, 2.95 * gonadScale, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawWormfish(ctx: CanvasRenderingContext2D, w: WormfishEntity, offsetX: number, offsetY: number): void {
    const sizeScale = w.sizeScale || 0.74;
    const trail = Array.isArray(w.trail) && w.trail.length > 0 ? w.trail : [{ x: w.x, y: w.y }];
    const leftPts: Array<{ x: number; y: number; perp: number }> = [];
    const rightPts: Array<{ x: number; y: number; perp: number }> = [];
    const centers: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < trail.length; i++) {
      const pt = trail[i];
      const sx = pt.x - offsetX;
      const sy = pt.y - offsetY;
      centers.push({ x: sx, y: sy });

      const prevPt = trail[Math.max(0, i - 1)];
      const nextPt = trail[Math.min(trail.length - 1, i + 1)];
      const tanX = prevPt.x - nextPt.x || Math.cos(w.facingAngle);
      const tanY = prevPt.y - nextPt.y || Math.sin(w.facingAngle);
      const segAngle = Math.atan2(tanY, tanX);
      const perp = segAngle + Math.PI * 0.5;

      const tRatio = i / Math.max(1, trail.length - 1);
      const halfW = Math.max(1.4, 13.6 * sizeScale * Math.pow(1 - tRatio * 0.78, 0.85));

      leftPts.push({
        x: sx + Math.cos(perp) * halfW,
        y: sy + Math.sin(perp) * halfW,
        perp,
      });
      rightPts.push({
        x: sx - Math.cos(perp) * halfW,
        y: sy - Math.sin(perp) * halfW,
        perp,
      });
    }

    if (centers.length >= 2) {
      ctx.save();

      const headBaseL = {
        x: centers[0].x + Math.cos(w.facingAngle + Math.PI * 0.5) * 13.4 * sizeScale,
        y: centers[0].y + Math.sin(w.facingAngle + Math.PI * 0.5) * 13.4 * sizeScale,
      };
      const headBaseR = {
        x: centers[0].x - Math.cos(w.facingAngle + Math.PI * 0.5) * 13.4 * sizeScale,
        y: centers[0].y - Math.sin(w.facingAngle + Math.PI * 0.5) * 13.4 * sizeScale,
      };

      ctx.beginPath();
      ctx.moveTo(headBaseL.x, headBaseL.y);
      for (let i = 1; i < leftPts.length - 1; i++) {
        const midX = (leftPts[i].x + leftPts[i + 1].x) * 0.5;
        const midY = (leftPts[i].y + leftPts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(leftPts[i].x, leftPts[i].y, midX, midY);
      }
      const tailTip = centers[centers.length - 1];
      const lastL = leftPts[leftPts.length - 1];
      const lastR = rightPts[rightPts.length - 1];
      ctx.quadraticCurveTo(lastL.x, lastL.y, tailTip.x, tailTip.y);
      ctx.quadraticCurveTo(lastR.x, lastR.y, rightPts[rightPts.length - 2].x, rightPts[rightPts.length - 2].y);

      for (let i = rightPts.length - 2; i > 0; i--) {
        const midX = (rightPts[i].x + rightPts[i - 1].x) * 0.5;
        const midY = (rightPts[i].y + rightPts[i - 1].y) * 0.5;
        ctx.quadraticCurveTo(rightPts[i].x, rightPts[i].y, midX, midY);
      }
      ctx.quadraticCurveTo(headBaseR.x, headBaseR.y, headBaseL.x, headBaseL.y);
      ctx.closePath();

      const bodyGrad = ctx.createLinearGradient(leftPts[1].x, leftPts[1].y, rightPts[1].x, rightPts[1].y);
      bodyGrad.addColorStop(0, '#090a0d');
      bodyGrad.addColorStop(0.55, '#262a32');
      bodyGrad.addColorStop(1, '#c7cdd6');
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      if (this.textures.eelSkinPattern) {
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = this.textures.eelSkinPattern;
        ctx.fill();
        ctx.restore();
      }

      ctx.strokeStyle = 'rgba(229, 231, 235, 0.42)';
      ctx.lineWidth = Math.max(0.8, 1.25 * sizeScale);
      ctx.stroke();

      for (let i = 1; i < centers.length - 1; i++) {
        const segWave = Math.sin(w.wrigglePhase - i * 0.72) * 1.8 * sizeScale;
        const ctrlX = centers[i].x + Math.cos(w.facingAngle) * segWave;
        const ctrlY = centers[i].y + Math.sin(w.facingAngle) * segWave;
        ctx.strokeStyle = 'rgba(229, 231, 235, 0.22)';
        ctx.lineWidth = Math.max(0.7, 1.0 * sizeScale);
        ctx.beginPath();
        ctx.moveTo(leftPts[i].x, leftPts[i].y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, rightPts[i].x, rightPts[i].y);
        ctx.stroke();
      }

      ctx.restore();
    }

    const headX = w.x - offsetX;
    const headY = w.y - offsetY;
    const jawPulse = w.hunting
      ? 0.28 + Math.sin(w.wrigglePhase * 1.6) * 0.12
      : 0.08 + Math.sin(w.wrigglePhase * 0.8) * 0.05;

    ctx.save();
    ctx.translate(headX, headY);
    ctx.rotate(w.facingAngle);
    ctx.scale(sizeScale, sizeScale);

    const headGrad = ctx.createRadialGradient(7, -3, 2, 8, 0, 18);
    headGrad.addColorStop(0, '#9ca3af');
    headGrad.addColorStop(0.52, '#2b303a');
    headGrad.addColorStop(1, '#07080b');

    ctx.beginPath();
    ctx.moveTo(-4, -13.4);
    ctx.bezierCurveTo(6, -15.5, 17, -13.5, 20, 0);
    ctx.bezierCurveTo(17, 13.5, 6, 15.5, -4, 13.4);
    ctx.closePath();
    ctx.fillStyle = headGrad;
    ctx.fill();
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1.35;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(229, 231, 235, 0.24)';
    ctx.lineWidth = 1.0;
    for (const hx of [2, 8]) {
      ctx.beginPath();
      ctx.moveTo(hx, -12.5);
      ctx.quadraticCurveTo(hx + 2.2, 0, hx, 12.5);
      ctx.stroke();
    }

    const spikeCount = 14;
    for (let s = 0; s < spikeCount; s++) {
      const sa = -Math.PI * 0.48 + (s / (spikeCount - 1)) * (Math.PI * 0.96);
      const baseX = 12 + Math.cos(sa) * 5.5;
      const baseY = Math.sin(sa) * 11.2;
      const spikeLen = (w.hunting ? 8.5 : 6.2) + Math.sin(w.wrigglePhase * 2 + s) * 1.6;
      const tipAngle = sa + jawPulse * Math.sin(sa * 2);
      const tipX = baseX + Math.cos(tipAngle) * spikeLen;
      const tipY = baseY + Math.sin(tipAngle) * spikeLen;

      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
    }

    ctx.fillStyle = '#020304';
    ctx.strokeStyle = 'rgba(243, 244, 246, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(15.5, 0, 5.4 + jawPulse * 4, 8.6 + jawPulse * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const grooves = 10;
    for (let g = 0; g < grooves; g++) {
      const ga = (g / grooves) * Math.PI * 2;
      const gx1 = 15.5 + Math.cos(ga) * (2.2 + jawPulse * 2);
      const gy1 = Math.sin(ga) * (3.5 + jawPulse * 2.5);
      const gx2 = 15.5 + Math.cos(ga) * (5.2 + jawPulse * 3.8);
      const gy2 = Math.sin(ga) * (8.2 + jawPulse * 4.5);

      ctx.strokeStyle = 'rgba(229, 231, 235, 0.45)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(gx1, gy1);
      ctx.lineTo(gx2, gy2);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * 繪製洞穴最深處的深淵巨魚 (AbyssLeviathan)：
   * 純黑白單色調、線條結構簡潔卻極具壓迫感——
   * 流線厚實的純黑白身軀與簡約鰭片、無眼平滑額顱、
   * 以及佔據前臉、綴滿長白尖牙的巨大中空深淵巨口（口中無任何黑色塗層）。
   */
  private drawAbyssLeviathan(
    ctx: CanvasRenderingContext2D,
    w: AbyssLeviathanEntity,
    offsetX: number,
    offsetY: number
  ): void {
    const sScale = w.sizeScale || 2.45;
    const headX = w.x - offsetX;
    const headY = w.y - offsetY;
    const openFactor = clamp(w.mawOpen ?? 0.12, 0.06, 1.44);
    const isLunging = w.ambushState === 'swallow' || w.ambushState === 'windup';
    const tailWag = Math.sin(w.tailPhase || 0) * (isLunging ? 0.3 : w.chasing ? 0.14 : 0.045);
    const finSweep = Math.cos((w.tailPhase || 0) * 0.5) * (w.chasing ? 0.13 : 0.04);

    // 1. 簡潔流線的純黑白巨魚軀幹與尾鰭
    const trail =
      Array.isArray(w.spineTrail) && w.spineTrail.length >= 2
        ? w.spineTrail
        : [
            { x: w.x, y: w.y },
            {
              x: w.x - Math.cos(w.facingAngle) * 28 * sScale,
              y: w.y - Math.sin(w.facingAngle) * 28 * sScale,
            },
          ];

    const leftBody: Array<{ x: number; y: number }> = [];
    const rightBody: Array<{ x: number; y: number }> = [];
    const spineScreen: Array<{ x: number; y: number; perp: number; halfW: number; ang: number }> = [];

    for (let i = 0; i < trail.length; i++) {
      const pt = trail[i];
      const neckBack = i === 0 ? 14 * sScale : 0;
      const sx = pt.x - Math.cos(w.facingAngle) * neckBack - offsetX;
      const sy = pt.y - Math.sin(w.facingAngle) * neckBack - offsetY;
      const prevPt = trail[Math.max(0, i - 1)];
      const nextPt = trail[Math.min(trail.length - 1, i + 1)];
      const tanX = prevPt.x - nextPt.x || Math.cos(w.facingAngle);
      const tanY = prevPt.y - nextPt.y || Math.sin(w.facingAngle);
      const segAng = i === 0 ? w.facingAngle : Math.atan2(tanY, tanX);
      const perp = segAng + Math.PI * 0.5;
      const tRatio = i / Math.max(1, trail.length - 1);
      const swell = i === 1 ? 1.05 : 1 - Math.pow(tRatio, 1.2) * 0.82;
      const halfW = Math.max(5.5 * sScale, 35 * sScale * swell);

      spineScreen.push({ x: sx, y: sy, perp, halfW, ang: segAng });
      leftBody.push({ x: sx + Math.cos(perp) * halfW, y: sy + Math.sin(perp) * halfW });
      rightBody.push({ x: sx - Math.cos(perp) * halfW, y: sy - Math.sin(perp) * halfW });
    }

    if (spineScreen.length >= 2) {
      const tailNode = spineScreen[spineScreen.length - 1];
      const preTailNode = spineScreen[spineScreen.length - 2];
      const tailAngle = Math.atan2(tailNode.y - preTailNode.y, tailNode.x - preTailNode.x) + tailWag;

      // 簡潔純黑白尾鰭
      ctx.save();
      ctx.translate(tailNode.x, tailNode.y);
      ctx.rotate(tailAngle);
      ctx.scale(sScale, sScale);
      ctx.beginPath();
      ctx.moveTo(-5, -7);
      ctx.quadraticCurveTo(18, -24, 42, -30);
      ctx.quadraticCurveTo(32, 0, 42, 30);
      ctx.quadraticCurveTo(18, 24, -5, 7);
      ctx.closePath();
      const tailGrad = ctx.createLinearGradient(-4, 0, 42, 0);
      tailGrad.addColorStop(0, '#1e1e21');
      tailGrad.addColorStop(1, '#050506');
      ctx.fillStyle = tailGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(228, 228, 231, 0.46)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();

      // 簡潔純黑白巨軀輪廓
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(leftBody[0].x, leftBody[0].y);
      for (let i = 1; i < leftBody.length - 1; i++) {
        const mx = (leftBody[i].x + leftBody[i + 1].x) * 0.5;
        const my = (leftBody[i].y + leftBody[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(leftBody[i].x, leftBody[i].y, mx, my);
      }
      ctx.lineTo(tailNode.x, tailNode.y);
      for (let i = rightBody.length - 2; i > 0; i--) {
        const mx = (rightBody[i].x + rightBody[i - 1].x) * 0.5;
        const my = (rightBody[i].y + rightBody[i - 1].y) * 0.5;
        ctx.quadraticCurveTo(rightBody[i].x, rightBody[i].y, mx, my);
      }
      ctx.lineTo(rightBody[0].x, rightBody[0].y);
      ctx.closePath();

      const torsoGrad = ctx.createLinearGradient(
        spineScreen[0].x,
        spineScreen[0].y,
        tailNode.x,
        tailNode.y
      );
      torsoGrad.addColorStop(0, '#303136');
      torsoGrad.addColorStop(0.35, '#191a1d');
      torsoGrad.addColorStop(0.75, '#0b0b0d');
      torsoGrad.addColorStop(1, '#030304');
      ctx.fillStyle = torsoGrad;
      ctx.fill();
      ctx.strokeStyle = w.chasing ? 'rgba(255, 255, 255, 0.72)' : 'rgba(220, 220, 224, 0.42)';
      ctx.lineWidth = 1.6 * sScale;
      ctx.stroke();
      ctx.restore();
    }

    // 2. 純黑白無眼巨頭：簡約胸鰭與巨大尖牙深淵大嘴
    ctx.save();
    ctx.translate(headX, headY);
    ctx.rotate(w.facingAngle);
    ctx.scale(sScale, sScale);

    // 簡約左右胸鰭（純黑白）
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(-12, side * 29);
      ctx.rotate(side * (0.44 + finSweep));
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.bezierCurveTo(-2, side * 18, -20, side * 34, -42, side * 36);
      ctx.quadraticCurveTo(-36, side * 20, -24, side * 4);
      ctx.closePath();

      const finGrad = ctx.createLinearGradient(8, 0, -40, side * 36);
      finGrad.addColorStop(0, '#2a2b30');
      finGrad.addColorStop(0.6, '#121215');
      finGrad.addColorStop(1, '#050506');
      ctx.fillStyle = finGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(228, 228, 231, 0.5)';
      ctx.lineWidth = 1.35;
      ctx.stroke();
      ctx.restore();
    }

    // 頭部外輪廓與巨口弧度（極寬闊的深淵巨嘴，參考附圖巨大圓吻與突出下顎）
    const jawHalfSpread = 0.34 + openFactor * 0.46;
    const jawRadius = 33.5 + openFactor * 5.0;
    const jawPivotX = 11.0;
    const upperTipX = jawPivotX + Math.cos(-jawHalfSpread) * jawRadius;
    const upperTipY = Math.sin(-jawHalfSpread) * jawRadius;
    const lowerTipX = jawPivotX + Math.cos(jawHalfSpread) * jawRadius;
    const lowerTipY = Math.sin(jawHalfSpread) * jawRadius;
    const throatBackX = Math.max(-2.2, 4.2 - openFactor * 4.4);

    // 純灰階漸層頭部（無任何雜色，保持單色高對比）
    const headGrad = ctx.createRadialGradient(13, -10, 5, -6, 0, 58);
    headGrad.addColorStop(0, '#62656c');
    headGrad.addColorStop(0.38, '#2d2f34');
    headGrad.addColorStop(0.74, '#131417');
    headGrad.addColorStop(1, '#040405');

    ctx.beginPath();
    ctx.moveTo(upperTipX, upperTipY);
    ctx.bezierCurveTo(34, -29 - openFactor * 5, 11, -39.5, -19, -35);
    ctx.lineTo(-35, -30);
    ctx.quadraticCurveTo(-40, 0, -35, 30);
    ctx.lineTo(-19, 35);
    ctx.bezierCurveTo(11, 39.5, 34, 29 + openFactor * 5, lowerTipX, lowerTipY);
    ctx.quadraticCurveTo(throatBackX, 15 + openFactor * 7, throatBackX, 0);
    ctx.quadraticCurveTo(throatBackX, -15 - openFactor * 7, upperTipX, upperTipY);
    ctx.closePath();

    ctx.fillStyle = headGrad;
    ctx.fill();
    ctx.strokeStyle = w.chasing ? 'rgba(255, 255, 255, 0.85)' : 'rgba(228, 228, 231, 0.58)';
    ctx.lineWidth = 1.75;
    ctx.stroke();

    // 頸側僅保留 3 道極簡鰓裂
    const gillStartX = Math.min(-6.5, throatBackX - 7.5);
    for (let g = 0; g < 3; g++) {
      const gx = gillStartX - g * 6.5;
      const span = 24 - g * 2.2;
      ctx.strokeStyle = 'rgba(6, 6, 8, 0.86)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(gx, -span);
      ctx.quadraticCurveTo(gx - 5.5, 0, gx, span);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(228, 228, 231, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(gx + 1.4, -span + 1);
      ctx.quadraticCurveTo(gx - 4.0, 0, gx + 1.4, span - 1);
      ctx.stroke();
    }

    // 巨大深淵口腔（僅描繪黑白厚實顎緣與內彎白尖牙，中央與前方完全中空透視）
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(upperTipX, upperTipY);
    ctx.quadraticCurveTo(throatBackX, -15 - openFactor * 7, throatBackX, 0);
    ctx.quadraticCurveTo(throatBackX, 15 + openFactor * 7, lowerTipX, lowerTipY);

    ctx.strokeStyle = 'rgba(12, 12, 14, 0.85)';
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.strokeStyle = 'rgba(244, 244, 245, 0.84)';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // 上顎長而銳利的純白尖牙（仿附圖內彎利齒，間距鮮明）
    const upperTeeth = 12;
    for (let u = 0; u < upperTeeth; u++) {
      const frac = (u + 0.45) / upperTeeth;
      const tX = throatBackX + (upperTipX - throatBackX) * Math.pow(frac, 0.85);
      const tY = -Math.sin(frac * Math.PI * 0.5) * Math.abs(upperTipY) * 0.95 - (1 - frac) * 2.2;
      const toothLen = (6.2 + (u % 2) * 1.6) * (0.72 + frac * 0.38);
      const halfBase = 1.45;

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(10, 10, 12, 0.72)';
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.moveTo(tX - halfBase, tY);
      ctx.quadraticCurveTo(tX - 0.8, tY + toothLen * 0.58, tX - 1.5, tY + toothLen);
      ctx.quadraticCurveTo(tX + 0.5, tY + toothLen * 0.48, tX + halfBase, tY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 下顎長而銳利的純白尖牙
    const lowerTeeth = 11;
    for (let l = 0; l < lowerTeeth; l++) {
      const frac = (l + 0.45) / lowerTeeth;
      const tX = throatBackX + (lowerTipX - throatBackX) * Math.pow(frac, 0.85);
      const tY = Math.sin(frac * Math.PI * 0.5) * Math.abs(lowerTipY) * 0.95 + (1 - frac) * 2.2;
      const toothLen = (5.8 + ((l + 1) % 2) * 1.5) * (0.72 + frac * 0.38);
      const halfBase = 1.4;

      ctx.fillStyle = '#f4f4f5';
      ctx.strokeStyle = 'rgba(10, 10, 12, 0.72)';
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.moveTo(tX - halfBase, tY);
      ctx.quadraticCurveTo(tX - 0.8, tY - toothLen * 0.58, tX - 1.4, tY - toothLen);
      ctx.quadraticCurveTo(tX + 0.5, tY - toothLen * 0.48, tX + halfBase, tY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  private drawMinnowFish(
    ctx: CanvasRenderingContext2D,
    w: MinnowEntity,
    offsetX: number,
    offsetY: number
  ): void {
    const sx = w.x - offsetX;
    const sy = w.y - offsetY;
    const sScale = w.sizeScale || 0.5;
    const tailWag = Math.sin(w.swimPhase || 0) * 0.34;
    const bodyWave = Math.sin((w.swimPhase || 0) * 0.75) * 0.06;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate((w.facingAngle || 0) + bodyWave);
    ctx.scale(sScale, sScale);

    const baseFill = w.shadeMix > 0.5 ? '#1c222c' : '#11161d';
    const trimStroke = 'rgba(226, 232, 240, 0.72)';
    const finFill = 'rgba(30, 38, 48, 0.78)';

    if (w.style === 'striped') {
      ctx.save();
      ctx.translate(-17, 0);
      ctx.rotate(tailWag * 0.85);
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.quadraticCurveTo(-5, -10, -11, -13);
      ctx.quadraticCurveTo(-8, -3, -8, 0);
      ctx.quadraticCurveTo(-8, 3, -11, 13);
      ctx.quadraticCurveTo(-5, 10, 2, 0);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(-4, -9.5);
      ctx.quadraticCurveTo(-2, -18.5, 4, -20.5);
      ctx.quadraticCurveTo(5, -13, 1, -9);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(2, -9.5);
      ctx.quadraticCurveTo(8, -14.5, 13.5, -10.5);
      ctx.lineTo(10, -7.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.quadraticCurveTo(10, -11.5, -2, -10.5);
      ctx.quadraticCurveTo(-12, -9.5, -17, -2.5);
      ctx.lineTo(-17, 2.5);
      ctx.quadraticCurveTo(-12, 9.5, -2, 10.5);
      ctx.quadraticCurveTo(10, 11.5, 18, 0);
      ctx.closePath();
      ctx.fillStyle = baseFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(241, 245, 249, 0.55)';
      ctx.lineWidth = 1.3;
      for (const barX of [9, 3, -4, -10]) {
        ctx.beginPath();
        ctx.moveTo(barX, -8.5);
        ctx.quadraticCurveTo(barX - 1.5, 0, barX, 8.5);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(5, 3);
      ctx.quadraticCurveTo(1, 11, -4, 14.5);
      ctx.quadraticCurveTo(-2, 8, 1, 3);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 0.95;
      ctx.stroke();
    } else if (w.style === 'finny') {
      ctx.save();
      ctx.translate(-15, 0);
      ctx.rotate(tailWag);
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.bezierCurveTo(-5, -8, -11, -14, -15, -11);
      ctx.bezierCurveTo(-11, -5, -9, -2, -10, 0);
      ctx.bezierCurveTo(-9, 2, -11, 5, -15, 11);
      ctx.bezierCurveTo(-11, 14, -5, 8, 2, 0);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.05;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(-5, -8.5);
      ctx.bezierCurveTo(-4, -17, -9, -21, -7, -23);
      ctx.bezierCurveTo(-1, -19, 4, -14, 6, -8.5);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.05;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(4, 7.5);
      ctx.bezierCurveTo(6, 14, 4, 19, 1, 21.5);
      ctx.bezierCurveTo(2, 16, 1, 11, -1, 7.5);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.05;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-4, 7.5);
      ctx.bezierCurveTo(-3, 14, -6, 18, -9, 19.5);
      ctx.bezierCurveTo(-7, 14, -7, 10, -8, 7.5);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 0.95;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.bezierCurveTo(11, -10, -2, -11, -15, -2.5);
      ctx.lineTo(-15, 2.5);
      ctx.bezierCurveTo(-2, 11, 11, 10, 16, 0);
      ctx.closePath();
      ctx.fillStyle = baseFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(241, 245, 249, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(6, 0, 7, -0.85, 0.85);
      ctx.stroke();
    } else {
      ctx.save();
      ctx.translate(-19, 0);
      ctx.rotate(tailWag * 0.75);
      ctx.beginPath();
      ctx.moveTo(2, -2.2);
      ctx.lineTo(-8, -7.5);
      ctx.quadraticCurveTo(-10, 0, -8, 7.5);
      ctx.lineTo(2, 2.2);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(-3, -6.5);
      ctx.quadraticCurveTo(0, -12.5, 4, -11.5);
      ctx.quadraticCurveTo(5, -8.5, 2, -6.2);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 0.95;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-11, -5.2);
      ctx.quadraticCurveTo(-9, -8.2, -7.5, -5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(21, 0);
      ctx.bezierCurveTo(13, -7.2, -3, -7.5, -19, -2.4);
      ctx.lineTo(-19, 2.4);
      ctx.bezierCurveTo(-3, 7.5, 13, 7.2, 21, 0);
      ctx.closePath();
      ctx.fillStyle = baseFill;
      ctx.fill();
      ctx.strokeStyle = trimStroke;
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(11.5, 0, 5.2, -1.1, 1.1);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(8, 2.5);
      ctx.quadraticCurveTo(4, 7.5, 1, 7.8);
      ctx.quadraticCurveTo(3, 4.5, 5, 2.2);
      ctx.closePath();
      ctx.fillStyle = finFill;
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(11.5, -2.4, 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#05070a';
    ctx.beginPath();
    ctx.arc(11.9, -2.4, 0.65, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  drawWildlife(
    ctx: CanvasRenderingContext2D,
    wildlife: WildlifeEntity[],
    offsetX: number,
    offsetY: number,
    globalTime: number
  ): void {
    for (const w of wildlife) {
      if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) continue;
      if (w.kind === 'minnow') {
        this.drawMinnowFish(ctx, w, offsetX, offsetY);
      } else if (w.kind === 'jellyfish') {
        this.drawRealisticJellyfish(ctx, w, offsetX, offsetY, globalTime);
      } else if (w.kind === 'mutant') {
        this.drawAbyssalMawFish(ctx, w, offsetX, offsetY, globalTime);
      } else if (w.kind === 'wormfish') {
        this.drawWormfish(ctx, w, offsetX, offsetY);
      } else if (w.kind === 'abyssleviathan') {
        this.drawAbyssLeviathan(ctx, w, offsetX, offsetY);
      }
    }
  }

  drawDiver(ctx: CanvasRenderingContext2D, diver: DiverState, offsetX: number, offsetY: number): void {
    const sx = diver.x - offsetX;
    const sy = diver.y - offsetY;
    ctx.save();
    ctx.translate(sx, sy);

    if (diver.invulnTimer > 0 && Math.floor(diver.invulnTimer * 16) % 2 === 0) {
      ctx.globalAlpha = 0.45;
    }

    ctx.rotate(diver.angle + (diver.bodyPitch || 0));
    const ampScale = 0.72 + (diver.finEffort || 0.4) * 0.52;
    const kick1 = Math.sin(diver.swimPhase) * 7.5 * ampScale;
    const kick2 = Math.sin(diver.swimPhase + Math.PI - 0.35) * 7.5 * ampScale;
    const armSwing = Math.cos(diver.swimPhase) * 4.2 * ampScale;
    const torsoPitch = Math.sin(diver.swimPhase * 0.5) * 0.04 * ampScale;

    const drawLegAndFin = (offsetYLeg: number, kickOffset: number, phaseShift: number): void => {
      const kneeBend = Math.cos(diver.swimPhase + phaseShift) * 2.4 * ampScale;
      const hipX = -9;
      const kneeX = -19.5;
      const kneeY = offsetYLeg * 1.12 + kickOffset * 0.48 + kneeBend;
      const ankleX = -29;
      const ankleY = offsetYLeg * 1.08 + kickOffset;
      const finFlap = Math.cos(diver.swimPhase + phaseShift + 0.5) * 0.24 * ampScale;
      const tipX = ankleX - Math.cos(finFlap) * 14.5;
      const tipY = ankleY - Math.sin(finFlap) * 14.5;
      const perpX = -Math.sin(finFlap);
      const perpY = Math.cos(finFlap);

      ctx.beginPath();
      ctx.moveTo(hipX, offsetYLeg - 2.3);
      ctx.quadraticCurveTo(kneeX, kneeY - 2.1, ankleX, ankleY - 1.8);
      ctx.quadraticCurveTo(
        (ankleX + tipX) * 0.5 + perpX * 4.2,
        (ankleY + tipY) * 0.5 + perpY * 4.2,
        tipX,
        tipY
      );
      ctx.quadraticCurveTo(
        (ankleX + tipX) * 0.5 - perpX * 3.6,
        (ankleY + tipY) * 0.5 - perpY * 3.6,
        ankleX,
        ankleY + 1.8
      );
      ctx.quadraticCurveTo(kneeX, kneeY + 2.1, hipX, offsetYLeg + 2.3);
      ctx.closePath();

      ctx.fillStyle = this.textures.suitPattern || '#060709';
      ctx.fill();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(243, 244, 246, 0.65)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(hipX, offsetYLeg - 1.4);
      ctx.quadraticCurveTo(kneeX, kneeY - 1.3, ankleX, ankleY - 1.1);
      ctx.lineTo(tipX + perpX * 1.4, tipY + perpY * 1.4);
      ctx.stroke();
    };

    drawLegAndFin(-3.6, kick1, 0);
    drawLegAndFin(3.6, kick2, Math.PI);

    ctx.save();
    ctx.rotate(torsoPitch);

    const suitGrad = ctx.createLinearGradient(0, -11, 0, 9);
    suitGrad.addColorStop(0, '#1e242d');
    suitGrad.addColorStop(0.5, '#090b0f');
    suitGrad.addColorStop(1, '#040507');

    ctx.beginPath();
    ctx.moveTo(-12, -6.5);
    ctx.bezierCurveTo(-13, -11.5, -2, -11.5, 2, -6.8);
    ctx.bezierCurveTo(6.5, -6.8, 9.5, -5.5, 10.5, 0);
    ctx.bezierCurveTo(9.5, 6.5, 3.5, 8.2, -3.5, 7.6);
    ctx.bezierCurveTo(-9.5, 7.0, -12.5, 2.5, -12, -6.5);
    ctx.closePath();

    ctx.fillStyle = this.textures.suitPattern || suitGrad;
    ctx.fill();

    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = suitGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(209, 213, 219, 0.34)';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(-7.5, -10.4);
    ctx.quadraticCurveTo(-8.5, -2, -7.5, 6.6);
    ctx.stroke();

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(1.5, -8.5);
    ctx.bezierCurveTo(6.5, -11.5, 9.5, -8.5, 8.5, -4.5);
    ctx.stroke();
    ctx.restore();

    const elbowX = -5.5 - Math.abs(armSwing) * 0.25;
    const elbowY = 10.5 + armSwing * 0.55;
    const handX = -12.5 - Math.abs(armSwing) * 0.35;
    const handY = 7.8 + armSwing;

    ctx.strokeStyle = '#060709';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2.5, 4.5);
    ctx.quadraticCurveTo(elbowX, elbowY, handX, handY);
    ctx.stroke();

    ctx.strokeStyle = '#f3f4f6';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(2.5, 5.8);
    ctx.quadraticCurveTo(elbowX, elbowY + 1.2, handX, handY + 1.2);
    ctx.stroke();

    const helmetGrad = ctx.createRadialGradient(12, -3, 1.5, 11, 0, 8.5);
    helmetGrad.addColorStop(0, '#4b5563');
    helmetGrad.addColorStop(0.55, '#111827');
    helmetGrad.addColorStop(1, '#030406');
    ctx.fillStyle = helmetGrad;
    ctx.strokeStyle = '#f3f4f6';
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.arc(11, 0, 8.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#d1d5db';
    ctx.beginPath();
    ctx.arc(10.5, -2.5, 3.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f9fafb';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(14.5, -5.8);
    ctx.quadraticCurveTo(17.5, -2.5, 16.5, 1.5);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(17.5, -2.2, 2.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  drawEffectsAndLighting(
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    params: {
      offsetX: number;
      offsetY: number;
      screenW: number;
      screenH: number;
      zoom: number;
      globalTime: number;
      diver: DiverState;
      rocks: RockNode[];
      wildlife: WildlifeEntity[];
      particles: Particle[];
      pulses: PulseWave[];
      abyssAudio: AbyssAudioEngine;
      swallowFadeAlpha?: number;
      suppressDeathFilter?: boolean;
      swallowFocusPoint?: { x: number; y: number } | null;
    }
  ): void {
    const {
      offsetX,
      offsetY,
      screenW,
      screenH,
      zoom,
      globalTime,
      diver,
      rocks,
      wildlife,
      particles,
      pulses,
      abyssAudio,
      swallowFadeAlpha = 0,
      suppressDeathFilter = false,
      swallowFocusPoint = null,
    } = params;

    for (const p of particles) {
      const px = (p.x - offsetX) * zoom;
      const py = (p.y - offsetY) * zoom;
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(px, py, p.size * zoom, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const pl of pulses) {
      const px = (pl.x - offsetX) * zoom;
      const py = (pl.y - offsetY) * zoom;
      ctx.strokeStyle = `rgba(243, 244, 246, ${pl.alpha})`;
      ctx.lineWidth = 2.2 * zoom;
      ctx.beginPath();
      ctx.arc(px, py, pl.r * zoom, 0, Math.PI * 2);
      ctx.stroke();
    }

    const maskW = Math.max(1, Math.floor(screenW));
    const maskH = Math.max(1, Math.floor(screenH));

    if (this.lightMaskCanvas.width !== maskW || this.lightMaskCanvas.height !== maskH) {
      this.lightMaskCanvas.width = maskW;
      this.lightMaskCanvas.height = maskH;
    }

    if (this.lightMaskCanvas.width > 0 && this.lightMaskCanvas.height > 0) {
      const activeBiome = getBiomeAt(diver.x, diver.y);
      const baseDarkness = activeBiome ? activeBiome.ambientDarkness : 0.93;
      const originX = diver.x + Math.cos(diver.angle) * 20;
      const originY = diver.y + Math.sin(diver.angle) * 20;
      const maxBeamLen = 385;
      const originSx = (originX - offsetX) * zoom;
      const originSy = (originY - offsetY) * zoom;
      const coneBoundary = this.computeHeadlampCone(originX, originY, diver.angle, maxBeamLen, rocks);

      this.lightMaskCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.lightMaskCtx.globalCompositeOperation = 'source-over';
      this.lightMaskCtx.fillStyle = `rgba(1, 2, 3, ${baseDarkness.toFixed(3)})`;
      this.lightMaskCtx.fillRect(0, 0, maskW, maskH);

      this.lightMaskCtx.save();
      this.lightMaskCtx.globalCompositeOperation = 'destination-out';

      const dsx = (diver.x - offsetX) * zoom;
      const dsy = (diver.y - offsetY) * zoom;
      const haloR = 132 * zoom;

      const ambientHalo = this.lightMaskCtx.createRadialGradient(dsx, dsy, 16 * zoom, dsx, dsy, haloR);
      ambientHalo.addColorStop(0, 'rgba(0, 0, 0, 1)');
      ambientHalo.addColorStop(0.55, 'rgba(0, 0, 0, 0.72)');
      ambientHalo.addColorStop(0.85, 'rgba(0, 0, 0, 0.28)');
      ambientHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      this.lightMaskCtx.fillStyle = ambientHalo;
      this.lightMaskCtx.beginPath();
      this.lightMaskCtx.arc(dsx, dsy, haloR, 0, Math.PI * 2);
      this.lightMaskCtx.fill();

      const maxBeamPx = maxBeamLen * zoom;
      const coneGrad = this.lightMaskCtx.createRadialGradient(
        originSx,
        originSy,
        8 * zoom,
        originSx,
        originSy,
        maxBeamPx
      );
      coneGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
      coneGrad.addColorStop(0.62, 'rgba(0, 0, 0, 0.94)');
      coneGrad.addColorStop(0.92, 'rgba(0, 0, 0, 0.44)');
      coneGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      this.lightMaskCtx.fillStyle = coneGrad;
      this.traceSmoothConePath(this.lightMaskCtx, originSx, originSy, coneBoundary, offsetX, offsetY, zoom);
      this.lightMaskCtx.fill();

      for (const w of wildlife) {
        const wsx = (w.x - offsetX) * zoom;
        const wsy = (w.y - offsetY) * zoom;
        if (wsx < -160 || wsx > screenW + 160 || wsy < -160 || wsy > screenH + 160) continue;
        if (w.kind === 'jellyfish') {
          const jr = 115 * zoom;
          const jGrad = this.lightMaskCtx.createRadialGradient(wsx, wsy, 8 * zoom, wsx, wsy, jr);
          jGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
          jGrad.addColorStop(0.64, 'rgba(0, 0, 0, 0.68)');
          jGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          this.lightMaskCtx.fillStyle = jGrad;
          this.lightMaskCtx.beginPath();
          this.lightMaskCtx.arc(wsx, wsy, jr, 0, Math.PI * 2);
          this.lightMaskCtx.fill();
        } else if (w.kind === 'mutant') {
          const er = 26 * zoom;
          const eGrad = this.lightMaskCtx.createRadialGradient(wsx, wsy, 1, wsx, wsy, er);
          eGrad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
          eGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          this.lightMaskCtx.fillStyle = eGrad;
          this.lightMaskCtx.beginPath();
          this.lightMaskCtx.arc(wsx, wsy, er, 0, Math.PI * 2);
          this.lightMaskCtx.fill();
        } else if (w.kind === 'abyssleviathan') {
          const isAwake = w.ambushState !== 'dormant';
          const lr = (isAwake ? 46 : 34) * zoom;
          const lGrad = this.lightMaskCtx.createRadialGradient(wsx, wsy, 4 * zoom, wsx, wsy, lr);
          lGrad.addColorStop(0, isAwake ? 'rgba(0, 0, 0, 0.11)' : 'rgba(0, 0, 0, 0.04)');
          lGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          this.lightMaskCtx.fillStyle = lGrad;
          this.lightMaskCtx.beginPath();
          this.lightMaskCtx.arc(wsx, wsy, lr, 0, Math.PI * 2);
          this.lightMaskCtx.fill();
        }
      }

      for (const rk of rocks) {
        if (getBiomeAt(rk.x, rk.y).id !== 'coral') continue;
        const rsx = (rk.x - offsetX) * zoom;
        const rsy = (rk.y - offsetY) * zoom;
        const glowR = (rk.radius * 2.1 + 26) * zoom;
        if (rsx < -glowR || rsx > screenW + glowR || rsy < -glowR || rsy > screenH + glowR) {
          continue;
        }
        const coralGlow = this.lightMaskCtx.createRadialGradient(rsx, rsy, rk.radius * 0.2 * zoom, rsx, rsy, glowR);
        coralGlow.addColorStop(0, 'rgba(0, 0, 0, 0.24)');
        coralGlow.addColorStop(0.6, 'rgba(0, 0, 0, 0.09)');
        coralGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        this.lightMaskCtx.fillStyle = coralGlow;
        this.lightMaskCtx.beginPath();
        this.lightMaskCtx.arc(rsx, rsy, glowR, 0, Math.PI * 2);
        this.lightMaskCtx.fill();
      }

      for (const pl of pulses) {
        const psx = (pl.x - offsetX) * zoom;
        const psy = (pl.y - offsetY) * zoom;
        const pr = (pl.r + 24) * zoom;
        const pGrad = this.lightMaskCtx.createRadialGradient(psx, psy, 10 * zoom, psx, psy, pr);
        pGrad.addColorStop(0, `rgba(0, 0, 0, ${pl.alpha})`);
        pGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        this.lightMaskCtx.fillStyle = pGrad;
        this.lightMaskCtx.beginPath();
        this.lightMaskCtx.arc(psx, psy, pr, 0, Math.PI * 2);
        this.lightMaskCtx.fill();
      }

      if (swallowFocusPoint) {
        const fsx = (swallowFocusPoint.x - offsetX) * zoom;
        const fsy = (swallowFocusPoint.y - offsetY) * zoom;
        const fr = 195 * zoom;
        const fGrad = this.lightMaskCtx.createRadialGradient(fsx, fsy, 24 * zoom, fsx, fsy, fr);
        fGrad.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
        fGrad.addColorStop(0.6, 'rgba(0, 0, 0, 0.72)');
        fGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        this.lightMaskCtx.fillStyle = fGrad;
        this.lightMaskCtx.beginPath();
        this.lightMaskCtx.arc(fsx, fsy, fr, 0, Math.PI * 2);
        this.lightMaskCtx.fill();
      }

      this.lightMaskCtx.restore();

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const dpr = canvas.width / Math.max(1, screenW);
      ctx.drawImage(this.lightMaskCanvas, 0, 0, maskW, maskH, 0, 0, maskW * dpr, maskH * dpr);
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const maxVisPx = maxBeamLen * zoom;
      const visConeGrad = ctx.createRadialGradient(originSx, originSy, 4 * zoom, originSx, originSy, maxVisPx);
      visConeGrad.addColorStop(0, 'rgba(240, 249, 255, 0.30)');
      visConeGrad.addColorStop(0.5, 'rgba(224, 242, 254, 0.12)');
      visConeGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = visConeGrad;
      this.traceSmoothConePath(ctx, originSx, originSy, coneBoundary, offsetX, offsetY, zoom);
      ctx.fill();
      ctx.restore();
    }

    if (this.lightMaskCanvas.width > 0 && this.lightMaskCanvas.height > 0) {
      const hpRatio = clamp(diver.hp / Math.max(1, diver.maxHp), 0, 1);
      const lowHpFactor = suppressDeathFilter ? 0 : clamp(1 - hpRatio, 0, 1);
      const blurPx = Math.pow(lowHpFactor, 1.35) * 6.5;
      canvas.style.filter = blurPx > 0.08 ? `blur(${blurPx.toFixed(2)}px)` : 'none';

      const innerR = Math.min(screenW, screenH) * (0.34 - lowHpFactor * 0.18);
      const outerR = Math.max(screenW, screenH) * (0.78 - lowHpFactor * 0.22);
      const vignette = ctx.createRadialGradient(
        screenW * 0.5,
        screenH * 0.5,
        Math.max(12, innerR),
        screenW * 0.5,
        screenH * 0.5,
        Math.max(80, outerR)
      );
      vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vignette.addColorStop(0.68, `rgba(0, 0, 0, ${(0.08 + lowHpFactor * 0.25).toFixed(3)})`);
      vignette.addColorStop(1, `rgba(0, 0, 0, ${(0.58 + lowHpFactor * 0.28).toFixed(3)})`);
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, screenW, screenH);

      if (lowHpFactor > 0.01) {
        let beatPulse = 0;
        if (abyssAudio.ctx && abyssAudio.lastHeartbeatTime >= 0) {
          const elapsed = abyssAudio.ctx.currentTime - abyssAudio.lastHeartbeatTime;
          if (elapsed >= 0 && elapsed < 0.36) {
            beatPulse = Math.sin((elapsed / 0.36) * Math.PI) * 0.12;
          }
        } else {
          beatPulse = (0.5 + 0.5 * Math.sin(globalTime * (4.5 + lowHpFactor * 5.0))) * 0.07;
        }

        const redEdgeAlpha = clamp(Math.pow(lowHpFactor, 1.15) * 0.52 + beatPulse * lowHpFactor, 0, 0.65);
        const redWashAlpha = clamp(Math.pow(lowHpFactor, 1.35) * 0.18 + beatPulse * 0.35 * lowHpFactor, 0, 0.28);

        const redGrad = ctx.createRadialGradient(
          screenW * 0.5,
          screenH * 0.5,
          Math.min(screenW, screenH) * (0.24 - lowHpFactor * 0.08),
          screenW * 0.5,
          screenH * 0.5,
          Math.max(screenW, screenH) * 0.72
        );
        redGrad.addColorStop(0, `rgba(153, 18, 28, ${redWashAlpha.toFixed(3)})`);
        redGrad.addColorStop(0.65, `rgba(165, 16, 26, ${(redEdgeAlpha * 0.55).toFixed(3)})`);
        redGrad.addColorStop(1, `rgba(140, 10, 20, ${redEdgeAlpha.toFixed(3)})`);
        ctx.fillStyle = redGrad;
        ctx.fillRect(0, 0, screenW, screenH);
      }
    }

    if (swallowFadeAlpha > 0.001) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const dpr = canvas.width / Math.max(1, screenW);
      ctx.fillStyle = `rgba(0, 0, 0, ${clamp(swallowFadeAlpha, 0, 1).toFixed(3)})`;
      ctx.fillRect(0, 0, screenW * dpr, screenH * dpr);
      ctx.restore();
    }
  }

  drawMinimap(
    miniCanvas: HTMLCanvasElement,
    miniWrap: HTMLElement | null,
    params: {
      isImmersionMode: boolean;
      isMapFullscreen: boolean;
      rocks: RockNode[];
      trashItems: TrashItem[];
      wildlife: WildlifeEntity[];
      diver: DiverState;
    }
  ): void {
    if (params.isImmersionMode) return;
    const miniCtx = miniCanvas.getContext('2d');
    if (!miniCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(120, miniCanvas.clientWidth || (miniWrap ? miniWrap.clientWidth - 12 : 164));
    const cssH = Math.max(90, miniCanvas.clientHeight || (miniWrap ? miniWrap.clientHeight - 12 : 120));
    const targetW = Math.floor(cssW * dpr);
    const targetH = Math.floor(cssH * dpr);

    if (miniCanvas.width !== targetW || miniCanvas.height !== targetH) {
      miniCanvas.width = targetW;
      miniCanvas.height = targetH;
    }

    miniCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    miniCtx.clearRect(0, 0, cssW, cssH);
    miniCtx.fillStyle = '#060709';
    miniCtx.fillRect(0, 0, cssW, cssH);

    const sx = cssW / WORLD.width;
    const sy = cssH / WORLD.height;

    const sampleStep = Math.max(40, Math.floor(WORLD.width / 80));
    for (let gx = 0; gx < WORLD.width; gx += sampleStep) {
      for (let gy = 0; gy < WORLD.height; gy += sampleStep) {
        const z = getBiomeAt(gx + sampleStep * 0.5, gy + sampleStep * 0.5);
        miniCtx.fillStyle = z.mapTint;
        miniCtx.fillRect(gx * sx, gy * sy, sampleStep * sx + 0.6, sampleStep * sy + 0.6);
      }
    }

    miniCtx.strokeStyle = 'rgba(229, 231, 235, 0.25)';
    miniCtx.lineWidth = params.isMapFullscreen ? 1.5 : 1;
    miniCtx.strokeRect(1, 1, cssW - 2, cssH - 2);

    miniCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    for (const rk of params.rocks) {
      miniCtx.beginPath();
      miniCtx.arc(
        rk.x * sx,
        rk.y * sy,
        Math.max(params.isMapFullscreen ? 2.2 : 1.3, rk.radius * sx),
        0,
        Math.PI * 2
      );
      miniCtx.fill();
    }

    miniCtx.fillStyle = 'rgba(209, 213, 219, 0.72)';
    const trashDotR = params.isMapFullscreen ? 3.2 : 1.7;
    const relicImg = this.resources?.getImage('relicIcon');
    for (const t of params.trashItems) {
      if (params.isMapFullscreen && relicImg?.complete) {
        miniCtx.drawImage(relicImg, t.x * sx - 5, t.y * sy - 5, 10, 10);
      } else {
        miniCtx.beginPath();
        miniCtx.arc(t.x * sx, t.y * sy, trashDotR, 0, Math.PI * 2);
        miniCtx.fill();
      }
    }

    for (const w of params.wildlife) {
      if (w.kind === 'minnow') {
        miniCtx.fillStyle = 'rgba(203, 213, 225, 0.28)';
        miniCtx.beginPath();
        miniCtx.arc(w.x * sx, w.y * sy, params.isMapFullscreen ? 1.5 : 0.85, 0, Math.PI * 2);
        miniCtx.fill();
      } else if (w.kind === 'jellyfish') {
        // 水母圖示：介於小魚 (0.85/1.5) 與變異魚／魚蟲 (1.7/3.2+) 之間的小巧鐘傘造型
        const jx = w.x * sx;
        const jy = w.y * sy;
        const jr = params.isMapFullscreen ? 2.25 : 1.25;

        miniCtx.fillStyle = 'rgba(186, 230, 253, 0.78)';
        miniCtx.beginPath();
        miniCtx.arc(jx, jy, jr, Math.PI, 0);
        miniCtx.closePath();
        miniCtx.fill();

        miniCtx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
        miniCtx.lineWidth = params.isMapFullscreen ? 0.85 : 0.55;
        miniCtx.beginPath();
        miniCtx.moveTo(jx - jr * 0.45, jy);
        miniCtx.lineTo(jx - jr * 0.45, jy + jr * 0.85);
        miniCtx.moveTo(jx + jr * 0.45, jy);
        miniCtx.lineTo(jx + jr * 0.45, jy + jr * 0.85);
        miniCtx.stroke();
      } else if (w.kind === 'mutant' || w.kind === 'wormfish') {
        const isThreatening = Boolean(w.alert || w.hunting);
        miniCtx.fillStyle = isThreatening ? '#ffffff' : 'rgba(229, 231, 235, 0.62)';
        miniCtx.beginPath();
        miniCtx.arc(
          w.x * sx,
          w.y * sy,
          params.isMapFullscreen ? (isThreatening ? 4.8 : 3.2) : isThreatening ? 2.6 : 1.7,
          0,
          Math.PI * 2
        );
        miniCtx.fill();
      } else if (w.kind === 'abyssleviathan') {
        // 小地圖與全屏海圖皆以醒目紅點標示深淵巨魚位置
        const lx = w.x * sx;
        const ly = w.y * sy;
        const haloR = params.isMapFullscreen ? 11.5 : 5.8;
        const dotR = params.isMapFullscreen ? 6.2 : 3.3;

        miniCtx.fillStyle = 'rgba(239, 68, 68, 0.34)';
        miniCtx.beginPath();
        miniCtx.arc(lx, ly, haloR, 0, Math.PI * 2);
        miniCtx.fill();

        miniCtx.fillStyle = '#ef4444';
        miniCtx.strokeStyle = '#fecaca';
        miniCtx.lineWidth = params.isMapFullscreen ? 1.4 : 0.8;
        miniCtx.beginPath();
        miniCtx.arc(lx, ly, dotR, 0, Math.PI * 2);
        miniCtx.fill();
        miniCtx.stroke();

        if (params.isMapFullscreen) {
          miniCtx.fillStyle = '#fca5a5';
          miniCtx.font = '600 11px "Noto Sans TC", sans-serif';
          miniCtx.fillText('深淵巨魚', lx + 10, ly + 4);
        }
      }
    }

    const px = params.diver.x * sx;
    const py = params.diver.y * sy;
    const arrowScale = params.isMapFullscreen ? 1.75 : 1;
    miniCtx.save();
    miniCtx.translate(px, py);
    miniCtx.rotate(params.diver.angle);
    miniCtx.fillStyle = '#ffffff';
    miniCtx.beginPath();
    miniCtx.moveTo(6 * arrowScale, 0);
    miniCtx.lineTo(-4.5 * arrowScale, -3.6 * arrowScale);
    miniCtx.lineTo(-2.5 * arrowScale, 0);
    miniCtx.lineTo(-4.5 * arrowScale, 3.6 * arrowScale);
    miniCtx.closePath();
    miniCtx.fill();
    miniCtx.restore();

    // 若全屏海圖展開，於左上角顯示已載入的潛水員徽章資源與字體標示
    if (params.isMapFullscreen) {
      const emblem = this.resources?.getImage('diverEmblem');
      if (emblem?.complete) {
        miniCtx.save();
        miniCtx.globalAlpha = 0.88;
        miniCtx.drawImage(emblem, 14, 14, 30, 30);
        miniCtx.fillStyle = '#e5e7eb';
        miniCtx.font = '600 13px "Noto Serif TC", Georgia, serif';
        miniCtx.fillText('SILT 深淵海圖', 52, 34);
        miniCtx.restore();
      }
    }
  }

  /**
   * 繪製極簡 SILT 美學開始畫面：
   *   - 深海背景、光柱、極簡海底輪廓與懸浮微塵
   *   - 海洋中漫遊的小魚與微光水母
   *   - 左下角潛水員（頭盔面向滑鼠方向轉動並投射頭燈光錐）
   *   - 黑暗光罩與開始遊戲漸黑轉場遮罩
   */
  drawStartScreen(
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    params: {
      screenW: number;
      screenH: number;
      globalTime: number;
      diverX: number;
      diverY: number;
      diverScale: number;
      bodyAngle: number;
      headAngle: number;
      swimPhase: number;
      motes: AmbientMote[];
      creatures: WildlifeEntity[];
      fadeAlpha: number;
      lampOriginX: number;
      lampOriginY: number;
    }
  ): void {
    const {
      screenW,
      screenH,
      globalTime,
      diverX,
      diverY,
      diverScale,
      bodyAngle,
      headAngle,
      swimPhase,
      motes,
      creatures,
      fadeAlpha,
      lampOriginX,
      lampOriginY,
    } = params;

    ctx.save();
    // 1. 極簡深海背景漸層
    const bgGrad = ctx.createLinearGradient(0, 0, 0, screenH);
    bgGrad.addColorStop(0, '#070b10');
    bgGrad.addColorStop(0.55, '#040609');
    bgGrad.addColorStop(1, '#020304');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, screenW, screenH);

    // 2. 極簡上方微弱斜射光柱
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rayCount = 4;
    for (let i = 0; i < rayCount; i++) {
      const topX = screenW * (0.2 + i * 0.22) + Math.sin(globalTime * 0.35 + i * 1.4) * 32;
      const botX = topX + screenW * 0.14;
      const topW = 38 + (i % 2) * 20;
      const botW = 135 + (i % 2) * 40;
      const alpha = 0.032 + 0.015 * Math.sin(globalTime * 0.5 + i);
      const rayGrad = ctx.createLinearGradient(topX, 0, botX, screenH * 0.85);
      rayGrad.addColorStop(0, `rgba(226, 232, 240, ${alpha.toFixed(3)})`);
      rayGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(topX - topW, 0);
      ctx.lineTo(topX + topW, 0);
      ctx.lineTo(botX + botW, screenH * 0.88);
      ctx.lineTo(botX - botW, screenH * 0.88);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 3. 極簡海底剪影山脊（左下角潛水員腳下延伸至右側）
    ctx.fillStyle = '#020203';
    ctx.beginPath();
    ctx.moveTo(0, screenH);
    ctx.lineTo(0, screenH * 0.88);
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const rx = t * screenW;
      const ridge =
        screenH * 0.9 -
        Math.sin(t * Math.PI * 1.6 + 0.4) * 18 -
        Math.cos(t * Math.PI * 4.2) * 8 -
        (t < 0.25 ? (0.25 - t) * 48 : 0);
      ctx.lineTo(rx, ridge);
    }
    ctx.lineTo(screenW, screenH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(229, 231, 235, 0.10)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 4. 懸浮深海微塵
    for (const m of motes) {
      ctx.fillStyle = `rgba(226, 232, 240, ${m.alpha})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. 海洋漫遊生物（無害小魚與微光水母）
    this.drawWildlife(ctx, creatures, 0, 0, globalTime);

    // 6. 左下角潛水員（頭部面向滑鼠）
    this.drawStartScreenDiver(ctx, diverX, diverY, diverScale, bodyAngle, headAngle, swimPhase);

    // 7. 極簡光影黑暗遮罩與頭燈光束
    const maskW = Math.max(1, Math.floor(screenW));
    const maskH = Math.max(1, Math.floor(screenH));
    if (this.lightMaskCanvas.width !== maskW || this.lightMaskCanvas.height !== maskH) {
      this.lightMaskCanvas.width = maskW;
      this.lightMaskCanvas.height = maskH;
    }

    const beamLen = Math.max(460, Math.hypot(screenW, screenH) * 0.86);
    const halfCone = 0.27;
    const beamLeftX = lampOriginX + Math.cos(headAngle - halfCone) * beamLen;
    const beamLeftY = lampOriginY + Math.sin(headAngle - halfCone) * beamLen;
    const beamRightX = lampOriginX + Math.cos(headAngle + halfCone) * beamLen;
    const beamRightY = lampOriginY + Math.sin(headAngle + halfCone) * beamLen;

    this.lightMaskCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.lightMaskCtx.globalCompositeOperation = 'source-over';
    this.lightMaskCtx.fillStyle = 'rgba(2, 3, 5, 0.78)';
    this.lightMaskCtx.fillRect(0, 0, maskW, maskH);

    this.lightMaskCtx.save();
    this.lightMaskCtx.globalCompositeOperation = 'destination-out';

    // 潛水員周圍微弱光暈
    const haloR = 148 * diverScale;
    const haloGrad = this.lightMaskCtx.createRadialGradient(
      diverX,
      diverY,
      16,
      diverX,
      diverY,
      haloR
    );
    haloGrad.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
    haloGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.62)');
    haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    this.lightMaskCtx.fillStyle = haloGrad;
    this.lightMaskCtx.beginPath();
    this.lightMaskCtx.arc(diverX, diverY, haloR, 0, Math.PI * 2);
    this.lightMaskCtx.fill();

    // 頭燈主光錐穿透黑暗遮罩
    const coneMaskGrad = this.lightMaskCtx.createRadialGradient(
      lampOriginX,
      lampOriginY,
      6,
      lampOriginX,
      lampOriginY,
      beamLen
    );
    coneMaskGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    coneMaskGrad.addColorStop(0.58, 'rgba(0, 0, 0, 0.95)');
    coneMaskGrad.addColorStop(0.88, 'rgba(0, 0, 0, 0.45)');
    coneMaskGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    this.lightMaskCtx.fillStyle = coneMaskGrad;
    this.lightMaskCtx.beginPath();
    this.lightMaskCtx.moveTo(lampOriginX, lampOriginY);
    this.lightMaskCtx.lineTo(beamLeftX, beamLeftY);
    this.lightMaskCtx.arc(
      lampOriginX,
      lampOriginY,
      beamLen,
      headAngle - halfCone,
      headAngle + halfCone
    );
    this.lightMaskCtx.closePath();
    this.lightMaskCtx.fill();

    // 水母微光
    for (const c of creatures) {
      if (c.kind !== 'jellyfish') continue;
      const jr = 96;
      const jGrad = this.lightMaskCtx.createRadialGradient(c.x, c.y, 6, c.x, c.y, jr);
      jGrad.addColorStop(0, 'rgba(0, 0, 0, 0.9)');
      jGrad.addColorStop(0.6, 'rgba(0, 0, 0, 0.48)');
      jGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      this.lightMaskCtx.fillStyle = jGrad;
      this.lightMaskCtx.beginPath();
      this.lightMaskCtx.arc(c.x, c.y, jr, 0, Math.PI * 2);
      this.lightMaskCtx.fill();
    }
    this.lightMaskCtx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = canvas.width / Math.max(1, screenW);
    ctx.drawImage(this.lightMaskCanvas, 0, 0, maskW, maskH, 0, 0, maskW * dpr, maskH * dpr);
    ctx.restore();

    // 8. 頭燈柔光體積光束 (screen)
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const visBeamGrad = ctx.createRadialGradient(
      lampOriginX,
      lampOriginY,
      4,
      lampOriginX,
      lampOriginY,
      beamLen * 0.92
    );
    visBeamGrad.addColorStop(0, 'rgba(241, 245, 249, 0.34)');
    visBeamGrad.addColorStop(0.45, 'rgba(224, 242, 254, 0.14)');
    visBeamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = visBeamGrad;
    ctx.beginPath();
    ctx.moveTo(lampOriginX, lampOriginY);
    ctx.lineTo(beamLeftX, beamLeftY);
    ctx.arc(
      lampOriginX,
      lampOriginY,
      beamLen * 0.92,
      headAngle - halfCone,
      headAngle + halfCone
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 9. 開始遊戲時的漸黑轉場遮罩
    if (fadeAlpha > 0.001) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(0, 0, 0, ${clamp(fadeAlpha, 0, 1).toFixed(3)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawStartScreenDiver(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    bodyAngle: number,
    headAngle: number,
    swimPhase: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    ctx.save();
    ctx.rotate(bodyAngle);
    const kick1 = Math.sin(swimPhase) * 5.2;
    const kick2 = Math.sin(swimPhase + Math.PI - 0.35) * 5.2;
    const armSwing = Math.cos(swimPhase) * 2.8;

    const drawLeg = (offsetYLeg: number, kickOffset: number, phaseShift: number): void => {
      const kneeBend = Math.cos(swimPhase + phaseShift) * 1.8;
      const hipX = -9;
      const kneeX = -19.5;
      const kneeY = offsetYLeg * 1.12 + kickOffset * 0.48 + kneeBend;
      const ankleX = -29;
      const ankleY = offsetYLeg * 1.08 + kickOffset;
      const finFlap = Math.cos(swimPhase + phaseShift + 0.5) * 0.2;
      const tipX = ankleX - Math.cos(finFlap) * 14.5;
      const tipY = ankleY - Math.sin(finFlap) * 14.5;
      const perpX = -Math.sin(finFlap);
      const perpY = Math.cos(finFlap);

      ctx.beginPath();
      ctx.moveTo(hipX, offsetYLeg - 2.3);
      ctx.quadraticCurveTo(kneeX, kneeY - 2.1, ankleX, ankleY - 1.8);
      ctx.quadraticCurveTo(
        (ankleX + tipX) * 0.5 + perpX * 4.2,
        (ankleY + tipY) * 0.5 + perpY * 4.2,
        tipX,
        tipY
      );
      ctx.quadraticCurveTo(
        (ankleX + tipX) * 0.5 - perpX * 3.6,
        (ankleY + tipY) * 0.5 - perpY * 3.6,
        ankleX,
        ankleY + 1.8
      );
      ctx.quadraticCurveTo(kneeX, kneeY + 2.1, hipX, offsetYLeg + 2.3);
      ctx.closePath();
      ctx.fillStyle = this.textures.suitPattern || '#060709';
      ctx.fill();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1.15;
      ctx.stroke();
    };

    drawLeg(-3.6, kick1, 0);
    drawLeg(3.6, kick2, Math.PI);

    // 潛水服軀幹
    ctx.beginPath();
    ctx.moveTo(-12, -6.5);
    ctx.bezierCurveTo(-13, -11.5, -2, -11.5, 2, -6.8);
    ctx.bezierCurveTo(6.5, -6.8, 9.5, -5.5, 10.5, 0);
    ctx.bezierCurveTo(9.5, 6.5, 3.5, 8.2, -3.5, 7.6);
    ctx.bezierCurveTo(-9.5, 7.0, -12.5, 2.5, -12, -6.5);
    ctx.closePath();
    ctx.fillStyle = this.textures.suitPattern || '#080a0e';
    ctx.fill();
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // 手臂
    const elbowX = -5.5 - Math.abs(armSwing) * 0.2;
    const elbowY = 10.5 + armSwing * 0.5;
    const handX = -12.5 - Math.abs(armSwing) * 0.3;
    const handY = 7.8 + armSwing;
    ctx.strokeStyle = '#060709';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2.5, 4.5);
    ctx.quadraticCurveTo(elbowX, elbowY, handX, handY);
    ctx.stroke();
    ctx.strokeStyle = '#f3f4f6';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(2.5, 5.8);
    ctx.quadraticCurveTo(elbowX, elbowY + 1.2, handX, handY + 1.2);
    ctx.stroke();

    // 頭盔繞頸部樞紐轉向滑鼠方向
    ctx.translate(11, 0);
    let neckRel = headAngle - bodyAngle;
    while (neckRel > Math.PI) neckRel -= Math.PI * 2;
    while (neckRel < -Math.PI) neckRel += Math.PI * 2;
    ctx.rotate(neckRel);

    const helmetGrad = ctx.createRadialGradient(1, -3, 1.5, 0, 0, 8.5);
    helmetGrad.addColorStop(0, '#4b5563');
    helmetGrad.addColorStop(0.55, '#111827');
    helmetGrad.addColorStop(1, '#030406');
    ctx.fillStyle = helmetGrad;
    ctx.strokeStyle = '#f3f4f6';
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.arc(0, 0, 8.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#d1d5db';
    ctx.beginPath();
    ctx.arc(-0.5, -2.5, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f9fafb';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(3.5, -5.8);
    ctx.quadraticCurveTo(6.5, -2.5, 5.5, 1.5);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(7.2, -0.5, 2.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }
}
