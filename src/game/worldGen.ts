import {
  AbyssLeviathanEntity,
  AmbientMote,
  BackgroundRelic,
  BiomeZone,
  CavernPillar,
  CoralStructure,
  JellyfishEntity,
  JellyfishTentacle,
  MinnowEntity,
  MinnowStyle,
  MutantFishEntity,
  Point2D,
  RockNode,
  TrashItem,
  TrashKind,
  WildlifeEntity,
  WormfishEntity,
  ZoneBoundary,
} from './types';

export const WORLD = { width: 9680, height: 6400 };
export const FIXED_WORLD_SEED = 20261205;
export const WORLD_STORAGE_KEY = 'silt_abyss_fixed_world_v8';
export const DAY_CYCLE_SECONDS = 120;
export const TIME_FLOW_MULTIPLIER = 1;

export const ZONE_BOUNDARIES: Record<'coral' | 'shallow' | 'deep' | 'cavern', ZoneBoundary> = {
  coral: {
    id: 'coral',
    name: '珊瑚礁區',
    minX: 0,
    maxX: WORLD.width,
    minY: 0,
    maxY: WORLD.height * 0.22,
    getBoundaryY(wx: number): number {
      return WORLD.height * 0.2 + Math.sin(wx * 0.0028) * 48 + Math.cos(wx * 0.0065) * 18;
    },
    waterColor: '#1a1912',
    ambientDarkness: 0.72,
    mapTint: 'rgba(235, 212, 130, 0.24)',
  },
  shallow: {
    id: 'shallow',
    name: '淺海區',
    minX: 0,
    maxX: 4928,
    minY: WORLD.height * 0.18,
    maxY: WORLD.height * 0.62,
    waterColor: '#0c1a24',
    ambientDarkness: 0.66,
    mapTint: 'rgba(92, 224, 240, 0.24)',
  },
  deep: {
    id: 'deep',
    name: '深海區',
    minX: 0,
    maxX: 5104,
    minY: WORLD.height * 0.54,
    maxY: WORLD.height,
    waterColor: '#040b18',
    ambientDarkness: 0.92,
    mapTint: 'rgba(14, 116, 214, 0.28)',
  },
  cavern: {
    id: 'cavern',
    name: '洞穴區',
    minX: 4576,
    maxX: WORLD.width,
    minY: WORLD.height * 0.44,
    maxY: WORLD.height,
    waterColor: '#140c07',
    ambientDarkness: 0.96,
    mapTint: 'rgba(158, 102, 58, 0.30)',
  },
};

export const BIOME_ZONES: BiomeZone[] = [
  {
    id: 'shallow',
    name: '淺海區',
    cx: 2992,
    cy: WORLD.height * 0.36,
    rx: 2464,
    ry: WORLD.height * 0.18,
    bgColor: ZONE_BOUNDARIES.shallow.waterColor,
    ambientDarkness: ZONE_BOUNDARIES.shallow.ambientDarkness,
    mapTint: ZONE_BOUNDARIES.shallow.mapTint,
  },
  {
    id: 'coral',
    name: '珊瑚礁區',
    cx: WORLD.width * 0.5,
    cy: WORLD.height * 0.1,
    rx: WORLD.width * 0.5,
    ry: WORLD.height * 0.11,
    bgColor: ZONE_BOUNDARIES.coral.waterColor,
    ambientDarkness: ZONE_BOUNDARIES.coral.ambientDarkness,
    mapTint: ZONE_BOUNDARIES.coral.mapTint,
  },
  {
    id: 'deep',
    name: '深海區',
    cx: 2376,
    cy: WORLD.height * 0.78,
    rx: 2464,
    ry: WORLD.height * 0.24,
    bgColor: ZONE_BOUNDARIES.deep.waterColor,
    ambientDarkness: ZONE_BOUNDARIES.deep.ambientDarkness,
    mapTint: ZONE_BOUNDARIES.deep.mapTint,
  },
  {
    id: 'cavern',
    name: '洞穴區',
    cx: 7260,
    cy: WORLD.height * 0.74,
    rx: 2740,
    ry: WORLD.height * 0.26,
    bgColor: ZONE_BOUNDARIES.cavern.waterColor,
    ambientDarkness: ZONE_BOUNDARIES.cavern.ambientDarkness,
    mapTint: ZONE_BOUNDARIES.cavern.mapTint,
  },
];

export const CAVERN_DEEPEST_ANCHOR = {
  x: 7920,
  y: WORLD.height * 0.79,
  patrolRadius: 1850,
  leashRadius: 2150,
};

export const CAVERN_ANCHOR = {
  x: 7380,
  y: WORLD.height * 0.74,
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function normalizeAngle(angle: number): number {
  let a = Number.isFinite(angle) ? angle : 0;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function getBiomeAt(wx: number, wy: number): ZoneBoundary {
  const coralY = ZONE_BOUNDARIES.coral.getBoundaryY!(wx);
  const cavernSplitX = 4840 + Math.sin(wy * 0.0032) * 85;
  const midSplitY = WORLD.height * 0.56 + Math.cos(wx * 0.0024) * 65;

  if (wy < coralY) return ZONE_BOUNDARIES.coral;
  if (wx >= cavernSplitX && wy >= midSplitY * 0.82) return ZONE_BOUNDARIES.cavern;
  if (wy < midSplitY) return ZONE_BOUNDARIES.shallow;
  return ZONE_BOUNDARIES.deep;
}

export function clampToDeepBiome(x: number, y: number): Point2D {
  return {
    x: clamp(x, 140, 4224),
    y: clamp(y, WORLD.height * 0.62, WORLD.height - 140),
  };
}

export function clampToCavernBiome(x: number, y: number): Point2D {
  return {
    x: clamp(x, 5456, WORLD.width - 140),
    y: clamp(y, WORLD.height * 0.56, WORLD.height - 140),
  };
}

export function clampToDeepestCavern(
  x: number,
  y: number,
  maxDistFromAnchor = CAVERN_DEEPEST_ANCHOR.leashRadius
): Point2D {
  const baseX = clamp(
    Number.isFinite(x) ? x : CAVERN_DEEPEST_ANCHOR.x,
    5120,
    WORLD.width - 180
  );
  const baseY = clamp(
    Number.isFinite(y) ? y : CAVERN_DEEPEST_ANCHOR.y,
    WORLD.height * 0.54,
    WORLD.height - 180
  );
  const dx = baseX - CAVERN_DEEPEST_ANCHOR.x;
  const dy = baseY - CAVERN_DEEPEST_ANCHOR.y;
  const dist = Math.hypot(dx, dy);
  if (dist > maxDistFromAnchor && dist > 0.001) {
    return {
      x: CAVERN_DEEPEST_ANCHOR.x + (dx / dist) * maxDistFromAnchor,
      y: CAVERN_DEEPEST_ANCHOR.y + (dy / dist) * maxDistFromAnchor,
    };
  }
  return { x: baseX, y: baseY };
}

export interface WorldSnapshot {
  seed: number;
  rocks: RockNode[];
  reefChains: RockNode[][];
  coralStructures: CoralStructure[];
  cavernPillars: CavernPillar[];
  backgroundRelics: BackgroundRelic[];
  ambientMotes: AmbientMote[];
  trashItems: TrashItem[];
  wildlife: WildlifeEntity[];
  totalInitialTrash: number;
}

export interface WorldStateData {
  rocks: RockNode[];
  reefChains: RockNode[][];
  coralStructures: CoralStructure[];
  cavernPillars: CavernPillar[];
  backgroundRelics: BackgroundRelic[];
  ambientMotes: AmbientMote[];
  trashItems: TrashItem[];
  wildlife: WildlifeEntity[];
  totalInitialTrash: number;
}

let worldRngState = FIXED_WORLD_SEED >>> 0;
let savedWorldSnapshot: WorldSnapshot | null = null;

function setWorldSeed(seed = FIXED_WORLD_SEED): void {
  const normalized = (Number.isFinite(seed) ? Math.floor(seed) : FIXED_WORLD_SEED) >>> 0;
  worldRngState = normalized || FIXED_WORLD_SEED;
}

function seededRandom(): number {
  let t = (worldRngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function seededRange(min: number, max: number): number {
  return min + seededRandom() * (max - min);
}

export function createJellyfish(
  x?: number,
  y?: number,
  podId?: string,
  angleOverride?: number
): JellyfishEntity {
  const safeX = Number.isFinite(x) ? (x as number) : randRange(180, WORLD.width - 180);
  const safeY = Number.isFinite(y) ? (y as number) : randRange(180, WORLD.height - 180);
  const angle = Number.isFinite(angleOverride) ? (angleOverride as number) : randRange(0, Math.PI * 2);
  const sizeScale = randRange(0.42, 0.96);
  const tentacleCount = Math.round(randRange(8, 14));
  const tentacles: JellyfishTentacle[] = [];
  for (let i = 0; i < tentacleCount; i++) {
    const norm = tentacleCount > 1 ? (i / (tentacleCount - 1)) * 2 - 1 : 0;
    tentacles.push({
      normX: norm,
      length: randRange(24, 58) * (0.82 + sizeScale * 0.25),
      segments: 7,
      phase: randRange(0, Math.PI * 2),
      frilled: Math.abs(norm) < 0.46,
    });
  }

  return {
    kind: 'jellyfish',
    x: safeX,
    y: safeY,
    vx: Math.cos(angle) * 18,
    vy: Math.sin(angle) * 18,
    radius: 18 * sizeScale,
    sizeScale,
    facingAngle: angle,
    targetAngle: angle,
    pulsePhase: randRange(0, Math.PI * 2),
    pulseSpeed: randRange(2.65, 3.55),
    wanderTimer: randRange(2.4, 4.8),
    bellStretch: 0,
    tentacles,
    spotSeed: randRange(0, 100),
    podId,
  };
}

export function createMutantFish(x?: number, y?: number): MutantFishEntity {
  const safeX = Number.isFinite(x) ? (x as number) : randRange(220, WORLD.width - 220);
  const safeY = Number.isFinite(y) ? (y as number) : randRange(220, WORLD.height - 220);
  const angle = randRange(0, Math.PI * 2);
  const sizeScale = randRange(0.88, 1.24);
  const spineCount = 12;
  const spineTrail: Point2D[] = [];
  for (let i = 0; i < spineCount; i++) {
    spineTrail.push({
      x: safeX - Math.cos(angle) * i * 7.5 * sizeScale,
      y: safeY - Math.sin(angle) * i * 7.5 * sizeScale,
    });
  }

  return {
    kind: 'mutant',
    x: safeX,
    y: safeY,
    homeX: safeX,
    homeY: safeY,
    territoryRadius: 370,
    vx: Math.cos(angle) * 55,
    vy: Math.sin(angle) * 55,
    radius: 26 * sizeScale,
    sizeScale,
    facingAngle: angle,
    prevChaseAngle: angle,
    straightChaseTimer: 0,
    tailPhase: randRange(0, Math.PI * 2),
    jawOpen: 0,
    alert: false,
    sawPlayer: false,
    stunTimer: 0,
    lungeTimer: 0,
    telegraphTimer: 0,
    biteAnimTimer: 0,
    biteSnap: 0,
    postBitePauseTimer: 0,
    attackCooldown: 0,
    bodySway: 0,
    spinePhase: randRange(0, Math.PI * 2),
    lurePhase: randRange(0, Math.PI * 2),
    preyEatenThisMinute: 0,
    preyWindowTimer: 60,
    targetPreyId: null,
    spineTrail,
  };
}

export function createWormfish(x?: number, y?: number): WormfishEntity {
  const worldW = WORLD.width;
  const worldH = WORLD.height;
  const safeX = Number.isFinite(x) ? clamp(x as number, 120, worldW - 120) : randRange(180, worldW - 180);
  const safeY = Number.isFinite(y) ? clamp(y as number, 120, worldH - 120) : randRange(180, worldH - 180);
  const rawAngle = randRange(0, Math.PI * 2);
  const angle = Number.isFinite(rawAngle) ? rawAngle : 0;
  const sizeScale = randRange(0.46, 1.02);
  const speedFactor = clamp(1.42 - (sizeScale - 0.46) * 0.92, 0.84, 1.44);
  const staminaScale = clamp(0.42 + ((sizeScale - 0.46) / 0.56) * 0.96, 0.42, 1.38);
  const maxStamina = Math.round(100 * staminaScale);
  const segCount = 16;
  const trail: Point2D[] = [];
  const perpAngle = angle + Math.PI * 0.5;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const cosP = Math.cos(perpAngle);
  const sinP = Math.sin(perpAngle);
  const segSpacing = 9.0 * sizeScale;

  for (let i = 0; i < segCount; i++) {
    const curveOffset = Math.sin(i * 0.48) * 5.2 * sizeScale;
    const px = safeX - cosA * i * segSpacing + cosP * curveOffset;
    const py = safeY - sinA * i * segSpacing + sinP * curveOffset;
    trail.push({
      x: Number.isFinite(px) ? px : safeX,
      y: Number.isFinite(py) ? py : safeY,
    });
  }

  const initialSpeed = 72 * speedFactor;
  const vx = cosA * initialSpeed;
  const vy = sinA * initialSpeed;
  const wanderTimer = randRange(1.4, 3.0);
  const wriggleStart = randRange(0, Math.PI * 2);

  return {
    kind: 'wormfish',
    x: safeX,
    y: safeY,
    homeX: safeX,
    homeY: safeY,
    vx: Number.isFinite(vx) ? vx : 0,
    vy: Number.isFinite(vy) ? vy : 0,
    radius: 16 * sizeScale,
    sizeScale,
    speedFactor,
    staminaScale,
    facingAngle: angle,
    wanderAngle: angle,
    wanderChangeTimer: Number.isFinite(wanderTimer) ? wanderTimer : 2.0,
    wrigglePhase: Number.isFinite(wriggleStart) ? wriggleStart : 0,
    stamina: maxStamina,
    maxStamina,
    hunting: false,
    exhaustedTimer: 0,
    stunTimer: 0,
    preyEatenThisMinute: 0,
    preyWindowTimer: 60,
    targetPreyId: null,
    trail,
  };
}

export function createAbyssLeviathan(x?: number, y?: number): AbyssLeviathanEntity {
  const clamped = clampToDeepestCavern(
    Number.isFinite(x) ? (x as number) : CAVERN_DEEPEST_ANCHOR.x,
    Number.isFinite(y) ? (y as number) : CAVERN_DEEPEST_ANCHOR.y,
    CAVERN_DEEPEST_ANCHOR.patrolRadius
  );
  // 預設朝向洞穴入口方向潛伏靜止等待獵物靠近
  const angle = -2.42;
  const sizeScale = randRange(2.35, 2.65);
  const segCount = 14;
  const spineTrail: Point2D[] = [];
  for (let i = 0; i < segCount; i++) {
    spineTrail.push({
      x: clamped.x - Math.cos(angle) * i * 17.5 * sizeScale,
      y: clamped.y - Math.sin(angle) * i * 17.5 * sizeScale,
    });
  }

  return {
    kind: 'abyssleviathan',
    x: clamped.x,
    y: clamped.y,
    homeX: clamped.x,
    homeY: clamped.y,
    vx: Math.cos(angle) * 20,
    vy: Math.sin(angle) * 20,
    radius: 44 * sizeScale,
    sizeScale,
    facingAngle: angle,
    wanderAngle: angle,
    wanderTimer: randRange(2.4, 4.2),
    tailPhase: randRange(0, Math.PI * 2),
    mawOpen: 0.1,
    chasing: false,
    ambushState: 'dormant',
    ambushTimer: 0,
    surgeCooldown: 0,
    surgeTimer: 0,
    attackCooldown: 0,
    stunTimer: 0,
    spineTrail,
  };
}

export function createMinnow(
  x: number | undefined,
  y: number | undefined,
  styleOverride: MinnowStyle | null,
  globalTime: number,
  angleOverride?: number,
  schoolActive = true
): MinnowEntity {
  const safeX = Number.isFinite(x)
    ? clamp(x as number, 240, WORLD.width - 240)
    : randRange(260, WORLD.width - 260);
  const safeY = Number.isFinite(y)
    ? clamp(y as number, 240, WORLD.height - 240)
    : randRange(260, WORLD.height - 260);
  const styles: MinnowStyle[] = ['streamlined', 'striped', 'finny'];
  const style = styleOverride || styles[Math.floor(Math.random() * styles.length)];
  const sizeScale = randRange(0.34, 0.72);
  const angle = Number.isFinite(angleOverride) ? (angleOverride as number) : randRange(0, Math.PI * 2);
  const baseSpeed = randRange(48, 96) * (1.18 - sizeScale * 0.35);

  return {
    kind: 'minnow',
    id: `minnow_${globalTime}_${Math.random().toString(36).slice(2, 8)}`,
    style,
    x: safeX,
    y: safeY,
    homeX: safeX,
    homeY: safeY,
    vx: Math.cos(angle) * baseSpeed,
    vy: Math.sin(angle) * baseSpeed,
    radius: Math.max(3.5, 8.5 * sizeScale),
    sizeScale,
    facingAngle: angle,
    wanderAngle: angle,
    turnTimer: randRange(0.8, 2.4),
    swimPhase: randRange(0, Math.PI * 2),
    swimFreq: randRange(9.5, 14.5),
    shadeMix: randRange(0, 1),
    schoolTimer: randRange(8, 22),
    schoolActive,
  };
}

export function createTrashItem(x?: number, y?: number): TrashItem {
  const kinds: TrashKind[] = ['can', 'bag', 'bottle', 'net'];
  const kind = kinds[Math.floor(Math.random() * kinds.length)];
  const safeX = Number.isFinite(x) ? (x as number) : randRange(130, WORLD.width - 130);
  const safeY = Number.isFinite(y) ? (y as number) : randRange(130, WORLD.height - 130);
  const angle = randRange(0, Math.PI * 2);
  return {
    kind,
    x: safeX,
    y: safeY,
    vx: Math.cos(angle) * randRange(5, 14),
    vy: Math.sin(angle) * randRange(5, 14),
    radius: kind === 'net' ? 18 : 13,
    rot: randRange(0, Math.PI * 2),
    vRot: randRange(-0.7, 0.7),
    glintPhase: randRange(0, Math.PI * 2),
  };
}

export function pickSafeWorldPos(
  diverX: number,
  diverY: number,
  rocks: RockNode[],
  wildlife: WildlifeEntity[],
  minDistFromSpawn: number,
  minDistFromThreats = 0,
  margin = 160
): Point2D {
  let bestX = WORLD.width * 0.5;
  let bestY = WORLD.height * 0.5;
  let bestScore = -Infinity;

  for (let attempt = 0; attempt < 36; attempt++) {
    const cx = randRange(margin, WORLD.width - margin);
    const cy = randRange(margin, WORLD.height - margin);
    const dSpawn = Math.hypot(cx - diverX, cy - diverY);

    let minRockGap = Infinity;
    for (const rk of rocks) {
      const gap = Math.hypot(cx - rk.x, cy - rk.y) - rk.radius;
      if (gap < minRockGap) minRockGap = gap;
    }

    let minThreatDist = Infinity;
    for (const w of wildlife) {
      if (w.kind === 'mutant' || w.kind === 'wormfish' || w.kind === 'abyssleviathan') {
        const td = Math.hypot(cx - w.x, cy - w.y);
        if (td < minThreatDist) minThreatDist = td;
      }
    }

    if (dSpawn >= minDistFromSpawn && minRockGap >= 64 && minThreatDist >= minDistFromThreats) {
      return { x: cx, y: cy };
    }

    const score =
      Math.min(0, dSpawn - minDistFromSpawn) * 3 +
      Math.min(0, minRockGap - 64) * 2 +
      Math.min(0, minThreatDist - minDistFromThreats) * 2 +
      minRockGap * 0.25 +
      dSpawn * 0.1;
    if (score > bestScore) {
      bestScore = score;
      bestX = cx;
      bestY = cy;
    }
  }

  return { x: bestX, y: bestY };
}

function serializeWorldSnapshot(state: WorldStateData): WorldSnapshot {
  return {
    seed: FIXED_WORLD_SEED,
    rocks: state.rocks.map((rk) => ({
      x: rk.x,
      y: rk.y,
      radius: rk.radius,
      chainId: rk.chainId,
      nodeIndex: rk.nodeIndex,
      vertices: rk.vertices,
      sporeClusters: rk.sporeClusters,
      bridgeFromPrev: rk.bridgeFromPrev,
      isBridgeCollider: Boolean(rk.isBridgeCollider),
    })),
    reefChains: state.reefChains,
    coralStructures: state.coralStructures,
    cavernPillars: state.cavernPillars,
    backgroundRelics: state.backgroundRelics,
    ambientMotes: state.ambientMotes,
    trashItems: state.trashItems.map((t) => ({ ...t })),
    wildlife: state.wildlife.map((w) => {
      if (w.kind === 'wormfish') {
        return { ...w, trail: w.trail.map((pt) => ({ ...pt })) };
      }
      if (w.kind === 'mutant' || w.kind === 'abyssleviathan') {
        return { ...w, spineTrail: w.spineTrail.map((pt) => ({ ...pt })) };
      }
      if (w.kind === 'jellyfish') {
        return { ...w, tentacles: w.tentacles.map((ten) => ({ ...ten })) };
      }
      return { ...w };
    }),
    totalInitialTrash: state.totalInitialTrash,
  };
}

function restoreWorldSnapshot(snap: WorldSnapshot): WorldStateData | null {
  if (!snap || !Array.isArray(snap.rocks) || !Array.isArray(snap.trashItems) || !Array.isArray(snap.wildlife)) {
    return null;
  }
  const rocks: RockNode[] = snap.rocks.map((rk) => ({
    ...rk,
    vertices: Array.isArray(rk.vertices) ? rk.vertices.map((v) => ({ ...v })) : [],
    sporeClusters: Array.isArray(rk.sporeClusters) ? rk.sporeClusters.map((c) => ({ ...c })) : [],
    bridgeFromPrev: rk.bridgeFromPrev ? { ...rk.bridgeFromPrev } : null,
  }));
  const reefChains: RockNode[][] = Array.isArray(snap.reefChains)
    ? snap.reefChains.map((chain) =>
        chain.map((node) => {
          const matched = rocks.find(
            (r) => !r.isBridgeCollider && r.chainId === node.chainId && r.nodeIndex === node.nodeIndex
          );
          return matched || { ...node };
        })
      )
    : [];
  const trashItems = snap.trashItems.map((t) => ({ ...t }));
  return {
    rocks,
    reefChains,
    coralStructures: Array.isArray(snap.coralStructures) ? snap.coralStructures.map((c) => ({ ...c })) : [],
    cavernPillars: Array.isArray(snap.cavernPillars) ? snap.cavernPillars.map((p) => ({ ...p })) : [],
    backgroundRelics: Array.isArray(snap.backgroundRelics) ? snap.backgroundRelics.map((r) => ({ ...r })) : [],
    ambientMotes: Array.isArray(snap.ambientMotes) ? snap.ambientMotes.map((m) => ({ ...m })) : [],
    trashItems,
    wildlife: snap.wildlife.map((w) => {
      if (w.kind === 'wormfish') {
        return { ...w, trail: Array.isArray(w.trail) ? w.trail.map((pt) => ({ ...pt })) : [] };
      }
      if (w.kind === 'mutant') {
        return {
          ...w,
          spineTrail: Array.isArray(w.spineTrail) ? w.spineTrail.map((pt) => ({ ...pt })) : [],
        };
      }
      if (w.kind === 'abyssleviathan') {
        return {
          ...w,
          ambushState: w.ambushState ?? 'dormant',
          ambushTimer: Number.isFinite(w.ambushTimer) ? w.ambushTimer : 0,
          spineTrail: Array.isArray(w.spineTrail) ? w.spineTrail.map((pt) => ({ ...pt })) : [],
        };
      }
      if (w.kind === 'jellyfish') {
        return {
          ...w,
          tentacles: Array.isArray(w.tentacles) ? w.tentacles.map((ten) => ({ ...ten })) : [],
        };
      }
      return { ...w };
    }),
    totalInitialTrash:
      Number.isFinite(snap.totalInitialTrash) && snap.totalInitialTrash > 0
        ? snap.totalInitialTrash
        : Math.max(1, trashItems.length),
  };
}

function saveFixedWorldRecord(state: WorldStateData): void {
  const snap = serializeWorldSnapshot(state);
  savedWorldSnapshot = snap;
  try {
    if (window.localStorage) {
      window.localStorage.setItem(WORLD_STORAGE_KEY, JSON.stringify(snap));
    }
  } catch {
    // 忽略儲存空間限制
  }
}

function loadSavedWorldRecord(): WorldSnapshot | null {
  if (savedWorldSnapshot) return savedWorldSnapshot;
  try {
    if (window.localStorage) {
      const raw = window.localStorage.getItem(WORLD_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as WorldSnapshot;
        if (parsed && parsed.seed === FIXED_WORLD_SEED && Array.isArray(parsed.rocks)) {
          savedWorldSnapshot = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // 忽略無效或受限資料
  }
  return null;
}

export function generateOrRestoreWorld(
  spawnX: number,
  spawnY: number,
  globalTime: number,
  forceRegenerate = false
): WorldStateData {
  const existingRecord = !forceRegenerate ? loadSavedWorldRecord() : null;
  if (existingRecord) {
    const restored = restoreWorldSnapshot(existingRecord);
    if (restored) {
      return restored;
    }
  }

  setWorldSeed(FIXED_WORLD_SEED);
  const rocks: RockNode[] = [];
  const reefChains: RockNode[][] = [];
  const coralStructures: CoralStructure[] = [];
  const cavernPillars: CavernPillar[] = [];
  const backgroundRelics: BackgroundRelic[] = [];
  const ambientMotes: AmbientMote[] = [];
  const trashItems: TrashItem[] = [];
  const wildlife: WildlifeEntity[] = [];

  const chainCount = 50;
  const placedNodes: RockNode[] = [];
  const minPassageClearance = 96;
  const safeSpawnRadius = 340;

  function createReefNode(
    candX: number,
    candY: number,
    radius: number,
    chainId: number,
    nodeIndex: number,
    seedOffset = 0
  ): RockNode {
    const vertices = [];
    const pts = 18;
    for (let k = 0; k < pts; k++) {
      const a = (k / pts) * Math.PI * 2;
      const rMod = radius * (0.82 + 0.18 * Math.sin(k * 2.1 + candX * 0.02 + seedOffset));
      vertices.push({
        angle: a,
        r: rMod,
        x: Math.cos(a) * rMod,
        y: Math.sin(a) * rMod,
      });
    }

    const sporeClusters = [];
    const clusterCount = Math.floor(seededRange(2, 4));
    for (let cl = 0; cl < clusterCount; cl++) {
      const baseAngle = seededRange(-Math.PI * 0.96, Math.PI * 0.28);
      const stalks = [];
      const stalkNum = Math.floor(seededRange(7, 13));
      for (let s = 0; s < stalkNum; s++) {
        const spread = seededRange(-0.58, 0.58);
        const len = seededRange(18, 42);
        stalks.push({
          angle: baseAngle + spread,
          len,
          tipR: seededRange(1.6, 3.0),
          phase: seededRange(0, Math.PI * 2),
        });
      }
      sporeClusters.push({
        anchorX: Math.cos(baseAngle) * (radius * 0.78),
        anchorY: Math.sin(baseAngle) * (radius * 0.78),
        stalks,
      });
    }

    return {
      x: candX,
      y: candY,
      radius,
      chainId,
      nodeIndex,
      vertices,
      sporeClusters,
      bridgeFromPrev: null,
    };
  }

  const presetObstacleGroups = [
    ...Array.from({ length: 28 }, (_, idx) => {
      const px = clamp(
        160 + ((idx % 14) / 13) * (WORLD.width - 320) + seededRange(-140, 140),
        130,
        WORLD.width - 130
      );
      const py = clamp(seededRange(75, WORLD.height * 0.185), 75, WORLD.height * 0.19);
      return { x: px, y: py, r: seededRange(26, 62), chainId: 100 + idx };
    }),
    { x: 968, y: WORLD.height * 0.56, r: 128, chainId: 201 },
    { x: 2728, y: WORLD.height * 0.62, r: 105, chainId: 202 },
    { x: 5544, y: WORLD.height * 0.55, r: 112, chainId: 203 },
    { x: 6776, y: WORLD.height * 0.56, r: 118, chainId: 204 },
    { x: 5368, y: WORLD.height * 0.86, r: 135, chainId: 205 },
    { x: 6600, y: WORLD.height * 0.72, r: 145, chainId: 206 },
    { x: 8420, y: WORLD.height * 0.56, r: 126, chainId: 207 },
    { x: 9040, y: WORLD.height * 0.68, r: 138, chainId: 208 },
    { x: 8960, y: WORLD.height * 0.88, r: 132, chainId: 209 },
    { x: 5980, y: WORLD.height * 0.72, r: 118, chainId: 210 },
  ];

  for (const preset of presetObstacleGroups) {
    const distStart = Math.hypot(preset.x - spawnX, preset.y - spawnY);
    const distDeepest = Math.hypot(preset.x - CAVERN_DEEPEST_ANCHOR.x, preset.y - CAVERN_DEEPEST_ANCHOR.y);
    if (distStart < safeSpawnRadius + preset.r || distDeepest < 420 + preset.r) continue;
    const node = createReefNode(preset.x, preset.y, preset.r, preset.chainId, 0, preset.chainId);
    placedNodes.push(node);
    rocks.push(node);
    reefChains.push([node]);
    if (getBiomeAt(preset.x, preset.y).id === 'coral') {
      coralStructures.push({
        x: preset.x + seededRange(-24, 24),
        y: preset.y + seededRange(-24, 24),
        branches: Math.floor(seededRange(4, 7)),
        scale: seededRange(0.95, 1.55),
        phase: seededRange(0, Math.PI * 2),
      });
    }
  }

  for (let c = 0; c < chainCount; c++) {
    let curX = seededRange(180, WORLD.width - 180);
    let curY = seededRange(180, WORLD.height - 180);

    const isCavernChain = c < 20;
    if (isCavernChain) {
      curX = seededRange(4920, WORLD.width - 200);
      curY = seededRange(WORLD.height * 0.48, WORLD.height - 200);
    }

    if (Math.hypot(curX - spawnX, curY - spawnY) < safeSpawnRadius + 120) {
      curX += curX < spawnX ? -420 : 420;
      curY += curY < spawnY ? -260 : 260;
      curX = clamp(curX, 160, WORLD.width - 160);
      curY = clamp(curY, 160, WORLD.height - 160);
    }

    const nodeCount = isCavernChain
      ? Math.floor(seededRange(7, 12))
      : Math.floor(seededRange(4, 7));
    let heading = seededRange(0, Math.PI * 2);
    const chainNodes: RockNode[] = [];

    for (let n = 0; n < nodeCount; n++) {
      const radius = isCavernChain ? seededRange(54, 98) : seededRange(48, 92);

      let candX = clamp(curX, 120, WORLD.width - 120);
      let candY = clamp(curY, 120, WORLD.height - 120);
      const dxStart = candX - spawnX;
      const dyStart = candY - spawnY;
      const distStart = Math.hypot(dxStart, dyStart);
      const minSafeRockDist = safeSpawnRadius + radius;
      if (distStart < minSafeRockDist) {
        const pushAng = distStart > 0.001 ? Math.atan2(dyStart, dxStart) : heading;
        candX = clamp(spawnX + Math.cos(pushAng) * minSafeRockDist, 120, WORLD.width - 120);
        candY = clamp(spawnY + Math.sin(pushAng) * minSafeRockDist, 120, WORLD.height - 120);
      }

      // 預留洞穴最深處寬廣水域給體型放大的深淵巨魚活動
      const dxDeepest = candX - CAVERN_DEEPEST_ANCHOR.x;
      const dyDeepest = candY - CAVERN_DEEPEST_ANCHOR.y;
      const distDeepest = Math.hypot(dxDeepest, dyDeepest);
      const minDeepestClearance = 440 + radius;
      if (distDeepest < minDeepestClearance) {
        const pushDeepAng = distDeepest > 0.001 ? Math.atan2(dyDeepest, dxDeepest) : heading;
        candX = clamp(CAVERN_DEEPEST_ANCHOR.x + Math.cos(pushDeepAng) * minDeepestClearance, 120, WORLD.width - 120);
        candY = clamp(CAVERN_DEEPEST_ANCHOR.y + Math.sin(pushDeepAng) * minDeepestClearance, 120, WORLD.height - 120);
      }

      const candBiome = getBiomeAt(candX, candY);
      if (!isCavernChain && candBiome.id === 'shallow' && seededRandom() < 0.65) {
        heading = normalizeAngle(heading + seededRange(-0.85, 0.85));
        const skipStep = radius * seededRange(1.05, 1.45) + seededRange(24, 48);
        curX = candX + Math.cos(heading) * skipStep;
        curY = candY + Math.sin(heading) * skipStep;
        continue;
      }

      const effectiveClearance = isCavernChain ? 54 : minPassageClearance;
      for (const other of placedNodes) {
        if (other.chainId === c) continue;
        const dx = candX - other.x;
        const dy = candY - other.y;
        const dist = Math.hypot(dx, dy);
        const desiredMinDist = radius + other.radius + effectiveClearance;
        if (dist > 0.001 && dist < desiredMinDist) {
          const push = (desiredMinDist - dist) * 0.72;
          candX = clamp(candX + (dx / dist) * push, 120, WORLD.width - 120);
          candY = clamp(candY + (dy / dist) * push, 120, WORLD.height - 120);
        }
      }

      const node = createReefNode(candX, candY, radius, c, n, c * 1.4);

      if (chainNodes.length > 0) {
        const prev = chainNodes[chainNodes.length - 1];
        const dx = node.x - prev.x;
        const dy = node.y - prev.y;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 0.001 ? dx / dist : 1;
        const ny = dist > 0.001 ? dy / dist : 0;
        const px = -ny;
        const py = nx;
        const midBend = seededRange(-18, 18);
        const bridgeHalfW =
          Math.min(prev.radius, node.radius) *
          (isCavernChain ? seededRange(0.86, 1.02) : seededRange(0.76, 0.92));

        node.bridgeFromPrev = {
          x1: prev.x + nx * (prev.radius * 0.15),
          y1: prev.y + ny * (prev.radius * 0.15),
          x2: node.x - nx * (node.radius * 0.15),
          y2: node.y - ny * (node.radius * 0.15),
          cx: (prev.x + node.x) * 0.5 + px * midBend,
          cy: (prev.y + node.y) * 0.5 + py * midBend,
          halfW: bridgeHalfW,
          midX: (prev.x + node.x) * 0.5 + px * midBend,
          midY: (prev.y + node.y) * 0.5 + py * midBend,
          midRadius: bridgeHalfW * 0.95,
        };

        rocks.push({
          x: node.bridgeFromPrev.midX,
          y: node.bridgeFromPrev.midY,
          radius: node.bridgeFromPrev.midRadius,
          vertices: [],
          sporeClusters: [],
          isBridgeCollider: true,
        });
      }

      chainNodes.push(node);
      placedNodes.push(node);
      rocks.push(node);

      const nodeBiome = getBiomeAt(candX, candY);
      if (nodeBiome.id === 'coral' && seededRandom() < 0.88) {
        coralStructures.push({
          x: candX + seededRange(-28, 28),
          y: candY + seededRange(-28, 28),
          branches: Math.floor(seededRange(4, 7)),
          scale: seededRange(0.85, 1.5),
          phase: seededRange(0, Math.PI * 2),
        });
      } else if (nodeBiome.id === 'cavern' && seededRandom() < 0.85) {
        cavernPillars.push({
          x: candX + seededRange(-34, 34),
          y: candY + seededRange(-34, 34),
          r: seededRange(20, 38),
          phase: seededRange(0, Math.PI * 2),
        });
      }

      heading = normalizeAngle(
        heading + (isCavernChain ? seededRange(-0.55, 0.55) : seededRange(-0.85, 0.85))
      );
      const stepDist = isCavernChain
        ? radius * seededRange(0.76, 1.02) + seededRange(8, 18)
        : radius * seededRange(0.92, 1.28) + seededRange(18, 36);
      curX = candX + Math.cos(heading) * stepDist;
      curY = candY + Math.sin(heading) * stepDist;
    }

    reefChains.push(chainNodes);
  }

  for (let r = 0; r < 70; r++) {
    backgroundRelics.push({
      x: seededRange(180, WORLD.width - 180),
      y: seededRange(180, WORLD.height - 180),
      w: seededRange(64, 156),
      h: seededRange(30, 84),
      rot: seededRange(-0.45, 0.45),
    });
  }

  for (let m = 0; m < 620; m++) {
    ambientMotes.push({
      x: seededRange(0, WORLD.width),
      y: seededRange(0, WORLD.height),
      r: seededRange(0.7, 2.3),
      alpha: seededRange(0.12, 0.5),
      driftPhase: seededRange(0, Math.PI * 2),
      speedY: seededRange(-14, -4),
    });
  }

  // 每種生物初始數量提升約 10%
  const mutantCount = 20;
  const mutantMinSpacing = 350;
  const placedMutantCoords: Point2D[] = [];
  const gridCols = 5;
  const gridRows = 4;

  for (let k = 0; k < mutantCount; k++) {
    const col = k % gridCols;
    const row = Math.floor(k / gridCols);
    const cellMinX = 180 + (col / gridCols) * (4224 - 220);
    const cellMaxX = 180 + ((col + 1) / gridCols) * (4224 - 220);
    const cellMinY = WORLD.height * 0.6 + (row / gridRows) * (WORLD.height * 0.4 - 200);
    const cellMaxY = WORLD.height * 0.6 + ((row + 1) / gridRows) * (WORLD.height * 0.4 - 200);

    let bestX = (cellMinX + cellMaxX) * 0.5;
    let bestY = (cellMinY + cellMaxY) * 0.5;
    let bestMinDist = -1;

    for (let attempt = 0; attempt < 24; attempt++) {
      const jitterX = seededRange(-55, 55);
      const jitterY = seededRange(-45, 45);
      let candX = clamp(seededRange(cellMinX, cellMaxX) + jitterX, 180, 4224);
      let candY = clamp(seededRange(cellMinY, cellMaxY) + jitterY, WORLD.height * 0.6, WORLD.height - 180);

      if (Math.hypot(candX - spawnX, candY - spawnY) < 920) {
        const ang = (k / mutantCount) * Math.PI * 2 + seededRange(-0.25, 0.25);
        candX = clamp(spawnX + Math.cos(ang) * 1160, 180, 4224);
        candY = clamp(spawnY + Math.sin(ang) * 1160, WORLD.height * 0.6, WORLD.height - 180);
      }

      let nearestDist = Infinity;
      for (const pt of placedMutantCoords) {
        const d = Math.hypot(candX - pt.x, candY - pt.y);
        if (d < nearestDist) nearestDist = d;
      }

      if (nearestDist >= mutantMinSpacing) {
        bestX = candX;
        bestY = candY;
        bestMinDist = nearestDist;
        break;
      }
      if (nearestDist > bestMinDist) {
        bestMinDist = nearestDist;
        bestX = candX;
        bestY = candY;
      }
    }

    const deepHome = clampToDeepBiome(bestX, bestY);
    placedMutantCoords.push({ x: deepHome.x, y: deepHome.y });
    const created = createMutantFish(deepHome.x, deepHome.y);
    created.homeX = deepHome.x;
    created.homeY = deepHome.y;
    created.territoryRadius = 260;
    const outwardAngle = normalizeAngle(
      Math.atan2(deepHome.y - spawnY, deepHome.x - spawnX) + seededRange(-0.45, 0.45)
    );
    created.facingAngle = outwardAngle;
    created.prevChaseAngle = outwardAngle;
    created.vx = Math.cos(outwardAngle) * 55;
    created.vy = Math.sin(outwardAngle) * 55;
    wildlife.push(created);
  }

  for (let w = 0; w < 11; w++) {
    const zoneTarget = BIOME_ZONES[3];
    let wx = clamp(
      zoneTarget.cx + seededRange(-zoneTarget.rx * 0.62, zoneTarget.rx * 0.62),
      5456,
      WORLD.width - 240
    );
    let wy = clamp(
      zoneTarget.cy + seededRange(-zoneTarget.ry * 0.55, zoneTarget.ry * 0.55),
      WORLD.height * 0.6,
      WORLD.height - 240
    );
    if (Math.hypot(wx - spawnX, wy - spawnY) < 980) {
      const ang = (w / 11) * Math.PI * 2 + 0.4;
      wx = clamp(spawnX + Math.cos(ang) * 1240, 5456, WORLD.width - 240);
      wy = clamp(spawnY + Math.sin(ang) * 1240, WORLD.height * 0.6, WORLD.height - 240);
    }
    if (Math.hypot(wx - CAVERN_DEEPEST_ANCHOR.x, wy - CAVERN_DEEPEST_ANCHOR.y) < 560) {
      const awayLeviAng = Math.atan2(wy - CAVERN_DEEPEST_ANCHOR.y, wx - CAVERN_DEEPEST_ANCHOR.x);
      wx = clamp(CAVERN_DEEPEST_ANCHOR.x + Math.cos(awayLeviAng) * 620, 5456, WORLD.width - 240);
      wy = clamp(CAVERN_DEEPEST_ANCHOR.y + Math.sin(awayLeviAng) * 620, WORLD.height * 0.6, WORLD.height - 240);
    }
    const cavernHome = clampToCavernBiome(wx, wy);
    const created = createWormfish(cavernHome.x, cavernHome.y);
    created.homeX = cavernHome.x;
    const outwardAngle = normalizeAngle(
      Math.atan2(cavernHome.y - spawnY, cavernHome.x - spawnX) + seededRange(-0.45, 0.45)
    );
    created.facingAngle = outwardAngle;
    created.wanderAngle = outwardAngle;
    created.vx = Math.cos(outwardAngle) * 65;
    created.vy = Math.sin(outwardAngle) * 65;
    wildlife.push(created);
  }

  // 深淵巨魚維持僅一隻，潛伏於擴張後的洞穴最深處棲地
  wildlife.push(createAbyssLeviathan(CAVERN_DEEPEST_ANCHOR.x, CAVERN_DEEPEST_ANCHOR.y));

  // 微光水母初始數量 +10%（40 -> 44 隻），維持 50% 成群（22 隻成雙/三隻）與 50% 單獨漂浮（22 隻）
  const jellyGroupSizes = [
    2, 2, 2, 2, 2, 2, 2, 2,
    3, 3,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  ];
  for (let g = 0; g < jellyGroupSizes.length; g++) {
    const groupSize = jellyGroupSizes[g];
    const centerPos = pickSafeWorldPos(spawnX, spawnY, rocks, wildlife, 440, 160, 220);
    const podId = groupSize > 1 ? `jelly_pod_${g}` : undefined;
    const sharedHeading = seededRange(0, Math.PI * 2);
    for (let m = 0; m < groupSize; m++) {
      const offsetAng = (m / Math.max(1, groupSize)) * Math.PI * 2 + seededRange(-0.3, 0.3);
      const offsetDist = groupSize > 1 ? seededRange(42, 84) : 0;
      const jx = clamp(centerPos.x + Math.cos(offsetAng) * offsetDist, 180, WORLD.width - 180);
      const jy = clamp(centerPos.y + Math.sin(offsetAng) * offsetDist, 180, WORLD.height - 180);
      wildlife.push(
        createJellyfish(jx, jy, podId, normalizeAngle(sharedHeading + seededRange(-0.22, 0.22)))
      );
    }
  }

  const styles: MinnowStyle[] = ['streamlined', 'striped', 'finny'];
  const minInitialFishDistFromSpawn = 760;
  // 小魚初始數量 +10%（320 -> 352 隻），維持魚群約 30%（106 隻成群）與 70%（246 隻）單獨游動
  const schoolCenters = [
    { x: WORLD.width * 0.22, y: WORLD.height * 0.12, count: 18 },
    { x: WORLD.width * 0.68, y: WORLD.height * 0.12, count: 17 },
    { x: WORLD.width * 0.16, y: WORLD.height * 0.36, count: 19 },
    { x: WORLD.width * 0.78, y: WORLD.height * 0.34, count: 16 },
    { x: WORLD.width * 0.24, y: WORLD.height * 0.76, count: 18 },
    { x: WORLD.width * 0.68, y: WORLD.height * 0.63, count: 18 },
  ];

  for (let sIdx = 0; sIdx < schoolCenters.length; sIdx++) {
    const sc = schoolCenters[sIdx];
    const groupHeading = seededRange(0, Math.PI * 2);
    const groupStyle = styles[sIdx % styles.length];
    for (let m = 0; m < sc.count; m++) {
      const spreadR = seededRange(14, 95);
      const ang = seededRange(0, Math.PI * 2);
      let fx = clamp(sc.x + Math.cos(ang) * spreadR, 260, WORLD.width - 260);
      let fy = clamp(sc.y + Math.sin(ang) * spreadR, 260, WORLD.height - 260);

      const dSpawn = Math.hypot(fx - spawnX, fy - spawnY);
      if (dSpawn < minInitialFishDistFromSpawn) {
        const awayAng = dSpawn > 0.01 ? Math.atan2(fy - spawnY, fx - spawnX) : ang;
        fx = clamp(
          spawnX + Math.cos(awayAng) * (minInitialFishDistFromSpawn + seededRange(40, 260)),
          260,
          WORLD.width - 260
        );
        fy = clamp(
          spawnY + Math.sin(awayAng) * (minInitialFishDistFromSpawn + seededRange(40, 260)),
          260,
          WORLD.height - 260
        );
      }

      const st = m % 4 === 0 ? styles[(m + sIdx) % styles.length] : groupStyle;
      wildlife.push(
        createMinnow(
          fx,
          fy,
          st,
          globalTime,
          normalizeAngle(groupHeading + seededRange(-0.3, 0.3)),
          true
        )
      );
    }
  }

  // 其餘約 70%（246 隻）為分散單獨游動的小魚
  for (let solo = 0; solo < 246; solo++) {
    const sPos = pickSafeWorldPos(spawnX, spawnY, rocks, wildlife, 540, 140, 280);
    const st = styles[solo % styles.length];
    wildlife.push(createMinnow(sPos.x, sPos.y, st, globalTime, undefined, false));
  }

  const initialTrash = 72;
  for (let i = 0; i < initialTrash; i++) {
    const tPos = pickSafeWorldPos(spawnX, spawnY, rocks, wildlife, 200, 320, 160);
    trashItems.push(createTrashItem(tPos.x, tPos.y));
  }

  // 在深淵巨魚棲地固定刷新一個垃圾（靜止懸浮於棲地深處）
  trashItems.push({
    kind: 'net',
    x: CAVERN_DEEPEST_ANCHOR.x - 165,
    y: CAVERN_DEEPEST_ANCHOR.y - 115,
    vx: 0,
    vy: 0,
    radius: 18,
    rot: 0.35,
    vRot: 0.25,
    glintPhase: 0,
    fixedInHabitat: true,
  });

  const state: WorldStateData = {
    rocks,
    reefChains,
    coralStructures,
    cavernPillars,
    backgroundRelics,
    ambientMotes,
    trashItems,
    wildlife,
    totalInitialTrash: trashItems.length,
  };
  saveFixedWorldRecord(state);
  return state;
}
