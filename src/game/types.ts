export type BiomeId = 'coral' | 'shallow' | 'deep' | 'cavern';

export interface ZoneBoundary {
  id: BiomeId;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  getBoundaryY?: (wx: number) => number;
  waterColor: string;
  ambientDarkness: number;
  mapTint: string;
}

export interface BiomeZone {
  id: BiomeId;
  name: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  bgColor: string;
  ambientDarkness: number;
  mapTint: string;
}

export interface RockVertex {
  angle: number;
  r: number;
  x: number;
  y: number;
}

export interface SporeStalk {
  angle: number;
  len: number;
  tipR: number;
  phase: number;
}

export interface SporeCluster {
  anchorX: number;
  anchorY: number;
  stalks: SporeStalk[];
}

export interface RockBridge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  halfW: number;
  midX: number;
  midY: number;
  midRadius: number;
}

export interface RockNode {
  x: number;
  y: number;
  radius: number;
  chainId?: number;
  nodeIndex?: number;
  vertices: RockVertex[];
  sporeClusters: SporeCluster[];
  bridgeFromPrev?: RockBridge | null;
  isBridgeCollider?: boolean;
}

export interface CoralStructure {
  x: number;
  y: number;
  branches: number;
  scale: number;
  phase: number;
}

export interface CavernPillar {
  x: number;
  y: number;
  r: number;
  phase: number;
}

export interface BackgroundRelic {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
}

export interface AmbientMote {
  x: number;
  y: number;
  r: number;
  alpha: number;
  driftPhase: number;
  speedY: number;
}

export type TrashKind = 'can' | 'bag' | 'bottle' | 'net';

export interface TrashItem {
  kind: TrashKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rot: number;
  vRot: number;
  glintPhase: number;
  fixedInHabitat?: boolean;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface JellyfishTentacle {
  normX: number;
  length: number;
  segments: number;
  phase: number;
  frilled: boolean;
}

export interface BaseWildlife {
  kind: 'jellyfish' | 'mutant' | 'wormfish' | 'abyssleviathan' | 'minnow';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  sizeScale: number;
  facingAngle: number;
  stunTimer?: number;
  sawPlayer?: boolean;
  targetPreyId?: string | null;
  alert?: boolean;
  hunting?: boolean;
  preyEatenThisMinute?: number;
  preyWindowTimer?: number;
}

export interface JellyfishEntity extends BaseWildlife {
  kind: 'jellyfish';
  targetAngle: number;
  pulsePhase: number;
  pulseSpeed: number;
  wanderTimer: number;
  bellStretch: number;
  tentacles: JellyfishTentacle[];
  spotSeed: number;
  podId?: string;
}

export interface MutantFishEntity extends BaseWildlife {
  kind: 'mutant';
  homeX: number;
  homeY: number;
  territoryRadius: number;
  prevChaseAngle: number;
  straightChaseTimer: number;
  tailPhase: number;
  jawOpen: number;
  alert: boolean;
  sawPlayer: boolean;
  stunTimer: number;
  lungeTimer: number;
  telegraphTimer: number;
  biteAnimTimer: number;
  biteSnap: number;
  postBitePauseTimer: number;
  attackCooldown: number;
  bodySway: number;
  spinePhase: number;
  lurePhase: number;
  preyEatenThisMinute: number;
  preyWindowTimer: number;
  targetPreyId: string | null;
  spineTrail: Point2D[];
}

export interface WormfishEntity extends BaseWildlife {
  kind: 'wormfish';
  homeX: number;
  homeY: number;
  speedFactor: number;
  staminaScale: number;
  wanderAngle: number;
  wanderChangeTimer: number;
  wrigglePhase: number;
  stamina: number;
  maxStamina: number;
  hunting: boolean;
  exhaustedTimer: number;
  stunTimer: number;
  preyEatenThisMinute: number;
  preyWindowTimer: number;
  targetPreyId: string | null;
  trail: Point2D[];
}

export type LeviathanAmbushState = 'dormant' | 'stalking' | 'windup' | 'swallow' | 'recover';

export interface AbyssLeviathanEntity extends BaseWildlife {
  kind: 'abyssleviathan';
  homeX: number;
  homeY: number;
  wanderAngle: number;
  wanderTimer: number;
  tailPhase: number;
  mawOpen: number;
  chasing: boolean;
  ambushState: LeviathanAmbushState;
  ambushTimer: number;
  surgeCooldown: number;
  surgeTimer: number;
  attackCooldown: number;
  stunTimer: number;
  spineTrail: Point2D[];
}

export type MinnowStyle = 'streamlined' | 'striped' | 'finny';

export interface MinnowEntity extends BaseWildlife {
  kind: 'minnow';
  id: string;
  style: MinnowStyle;
  homeX: number;
  homeY: number;
  wanderAngle: number;
  turnTimer: number;
  swimPhase: number;
  swimFreq: number;
  shadeMix: number;
  schoolTimer?: number;
  schoolActive?: boolean;
}

export type WildlifeEntity =
  | JellyfishEntity
  | MutantFishEntity
  | WormfishEntity
  | AbyssLeviathanEntity
  | MinnowEntity;

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface PulseWave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

export interface DiverState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  exhausted: boolean;
  sprintCooldown: number;
  pulseCooldown: number;
  invulnTimer: number;
  timeSinceLastHit: number;
  swimPhase: number;
  finEffort: number;
  bodyPitch: number;
  buoyancyPhase: number;
  beamWavePhase: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetZoom: number;
  baseZoom: number;
  shake: number;
}

export enum GameLifecyclePhase {
  LOADING = 'LOADING',
  START_SCREEN = 'START_SCREEN',
  PLAYING = 'PLAYING',
  DAY_TRANSITION = 'DAY_TRANSITION',
  ENDED = 'ENDED',
}

export interface HudSnapshot {
  phase: GameLifecyclePhase;
  biomeName: string;
  day: number;
  clock: string;
  ecoPct: number;
  cleanedTrashCount: number;
  totalInitialTrash: number;
  yesterdayCleanedCount: number;
  staminaPct: number;
  exhausted: boolean;
  entityCount: number;
  counts: {
    minnow: number;
    jellyfish: number;
    mutant: number;
    wormfish: number;
    leviathan: number;
  };
  audioEnabled: boolean;
  isImmersionMode: boolean;
  isMapFullscreen: boolean;
  startScreenFadeAlpha: number;
  isStartingGame: boolean;
  resourceProgress: {
    ready: boolean;
    percent: number;
    currentKey: string;
  };
  dayTransition: {
    active: boolean;
    title: string;
    subtitle: string;
  };
  endModal: {
    open: boolean;
    isVictory: boolean;
    title: string;
    subtitle: string;
  };
}

export type SpawnType =
  | 'jellyfish'
  | 'mutant'
  | 'wormfish'
  | 'abyssleviathan'
  | 'minnow'
  | 'trash';

export interface SandboxAPI {
  spawn: (type: SpawnType, x?: number, y?: number) => void;
  pulse: () => void;
  resetWorld: () => void;
  getState: () => {
    day: number;
    clock: string;
    yesterdayCleanedCount: number;
    diver: {
      x: number;
      y: number;
      hp: number;
      stamina: number;
    };
    cleanedTrashCount: number;
    totalInitialTrash: number;
    remainingTrash: number;
    wildlifeCount: number;
  };
}
