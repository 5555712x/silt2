/**
 * ============================================================================
 * 核心遊戲引擎 (SiltGameEngine)
 * ----------------------------------------------------------------------------
 * 負責統籌以下三大核心架構：
 *   1. 遊戲狀態管理 (GameLifecyclePhase)：LOADING -> PLAYING <-> DAY_TRANSITION -> ENDED
 *   2. 輸入處理機制 (InputManager)：統一鍵盤、指標與視窗失焦保護
 *   3. 主遊戲迴圈 (Game Loop)：以 requestAnimationFrame 驅動固定上限 dt 的更新與繪製管線
 * ============================================================================
 */

import { AbyssAudioEngine } from './audio';
import { InputManager } from './inputManager';
import { AbyssRenderer } from './renderer';
import {
  DEFAULT_GAME_MANIFEST,
  ResourceLoadProgress,
  ResourceManager,
} from './resourceManager';
import {
  AbyssLeviathanEntity,
  AmbientMote,
  BackgroundRelic,
  CameraState,
  CavernPillar,
  CoralStructure,
  DiverState,
  GameLifecyclePhase,
  HudSnapshot,
  JellyfishEntity,
  MinnowEntity,
  MinnowStyle,
  Particle,
  PulseWave,
  RockNode,
  SandboxAPI,
  SpawnType,
  TrashItem,
  WildlifeEntity,
} from './types';
import {
  CAVERN_ANCHOR,
  CAVERN_DEEPEST_ANCHOR,
  clamp,
  clampToCavernBiome,
  clampToDeepBiome,
  clampToDeepestCavern,
  createAbyssLeviathan,
  createJellyfish,
  createMinnow,
  createMutantFish,
  createTrashItem,
  createWormfish,
  DAY_CYCLE_SECONDS,
  generateOrRestoreWorld,
  getBiomeAt,
  normalizeAngle,
  pickSafeWorldPos,
  randRange,
  TIME_FLOW_MULTIPLIER,
  WORLD,
} from './worldGen';

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onLog: (line: string) => void;
  onImmersionToast: (show: boolean, text?: string) => void;
  onBottomStaminaDirect?: (pct: number, exhausted: boolean) => void;
  onStartScreenLightUpdate?: (lampX: number, lampY: number, headAngle: number) => void;
}

export class SiltGameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private miniCanvas: HTMLCanvasElement;
  private miniWrap: HTMLElement | null;
  private callbacks: EngineCallbacks;

  readonly abyssAudio = new AbyssAudioEngine();
  readonly resources = new ResourceManager();
  private renderer: AbyssRenderer;
  private input: InputManager;

  // 遊戲生命週期狀態機
  private phase: GameLifecyclePhase = GameLifecyclePhase.LOADING;
  private currentBiomeName = '珊瑚微光區';
  private resourceProgress: { ready: boolean; percent: number; currentKey: string } = {
    ready: false,
    percent: 0,
    currentKey: 'initializing',
  };
  private isDestroyed = false;

  // 世界實體與環境集合
  private rocks: RockNode[] = [];
  private reefChains: RockNode[][] = [];
  private coralStructures: CoralStructure[] = [];
  private cavernPillars: CavernPillar[] = [];
  private backgroundRelics: BackgroundRelic[] = [];
  private ambientMotes: AmbientMote[] = [];
  private trashItems: TrashItem[] = [];
  private wildlife: WildlifeEntity[] = [];
  private particles: Particle[] = [];
  private pulses: PulseWave[] = [];

  private cleanedTrashCount = 0;
  private totalInitialTrash = 1;
  private gameEnded = false;
  private globalTime = 0;
  private minnowRespawnTimer = 60;

  private currentDay = 1;
  private dayElapsedSeconds = 0;
  private yesterdayCleanedCount = 0;
  private todayCleanedCount = 0;
  private isDayTransitioning = false;
  private dayTransitionTimer: number | null = null;
  private dayTransitionHideTimer: number | null = null;
  private immersionToastTimer: number | null = null;

  private isImmersionMode = false;
  private isMapFullscreen = false;
  private dayTransitionState = { active: false, title: 'DAY 2', subtitle: '' };
  private endModalState = { open: false, isVictory: false, title: '', subtitle: '' };

  // 開始介面演出與漸黑轉場狀態
  private startScreenMotes: AmbientMote[] = [];
  private startScreenCreatures: WildlifeEntity[] = [];
  private startDiverHeadAngle = -0.36;
  private startDiverBodyAngle = -0.16;
  private startDiverSwimPhase = 0;
  private isStartingGame = false;
  private startFadeAlpha = 0;
  private gameplayFadeInAlpha = 0;

  // 深淵巨魚吞噬演出狀態（先閉合巨口 -> 畫面漸漸變黑 -> 再顯示 DEAD）
  private isSwallowDying = false;
  private swallowDeathTimer = 0;
  private swallowFadeAlpha = 0;
  private swallowFocusPoint: { x: number; y: number } | null = null;
  private swallowLeviathan: AbyssLeviathanEntity | null = null;

  // 深淵巨魚領域低鳴冷卻狀態（不可在短期內重複觸發）
  private wasInLeviathanDomain = false;
  private leviathanDomainGroanCooldown = 0;
  private isDiverSprinting = false;

  private diver: DiverState = {
    x: 4224,
    y: WORLD.height * 0.34,
    vx: 0,
    vy: 0,
    radius: 15,
    angle: -0.45,
    hp: 100,
    maxHp: 100,
    stamina: 100,
    maxStamina: 100,
    exhausted: false,
    sprintCooldown: 0,
    pulseCooldown: 0,
    invulnTimer: 0,
    timeSinceLastHit: 15,
    swimPhase: 0,
    finEffort: 0.4,
    bodyPitch: 0,
    buoyancyPhase: 0,
    beamWavePhase: 0,
  };

  private camera: CameraState = {
    x: 4224,
    y: WORLD.height * 0.34,
    zoom: 1.48,
    targetZoom: 1.48,
    baseZoom: 1.48,
    shake: 0,
  };

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private lastHudSyncTime = 0;

  constructor(
    canvas: HTMLCanvasElement,
    miniCanvas: HTMLCanvasElement,
    miniWrap: HTMLElement | null,
    callbacks: EngineCallbacks
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('無法取得主畫布 2D Context');
    }
    this.ctx = context;
    this.miniCanvas = miniCanvas;
    this.miniWrap = miniWrap;
    this.callbacks = callbacks;

    this.renderer = new AbyssRenderer(this.resources);
    this.input = new InputManager(this.canvas, {
      onFirstUserGesture: () => {
        if (!this.abyssAudio.initialized) {
          this.abyssAudio.init();
        }
      },
      onToggleImmersion: () => {
        if (this.phase === GameLifecyclePhase.PLAYING || this.phase === GameLifecyclePhase.ENDED) {
          this.setImmersionMode();
        }
      },
      onToggleMap: () => {
        if (this.phase === GameLifecyclePhase.PLAYING) {
          this.toggleMapFullscreen();
        }
      },
      onCloseMap: () => {
        if (this.isMapFullscreen) {
          this.toggleMapFullscreen(false);
        }
      },
      onTriggerPulse: () => {
        if (!this.gameEnded && this.phase === GameLifecyclePhase.PLAYING) {
          this.triggerPulse(false);
        }
      },
      onTripleTapCanvas: () => {
        if (this.phase === GameLifecyclePhase.PLAYING && !this.gameEnded) {
          this.setImmersionMode();
        }
      },
    });

    this.abyssAudio.setCallbacks({
      onLog: (msg) => this.logApi(msg),
      onStatusChange: () => this.emitHud(true),
    });
  }

  /**
   * 啟動遊戲引擎：
   *   1. 初始化畫布尺寸與輸入監聽
   *   2. 透過 ResourceManager 非同步載入圖片、音效與字體資源
   *   3. 同步程序化紋理、生成深淵世界並進入 PLAYING 狀態啟動主迴圈
   */
  async start(): Promise<void> {
    this.isDestroyed = false;
    this.phase = GameLifecyclePhase.LOADING;
    this.resizeCanvas();
    window.addEventListener('resize', this.handleResize);
    this.input.bind();
    (window as unknown as { sandboxAPI?: SandboxAPI }).sandboxAPI = this.getSandboxAPI();
    this.emitHud(true);

    await this.resources.loadAll(
      DEFAULT_GAME_MANIFEST,
      this.abyssAudio.ctx,
      (progress: ResourceLoadProgress) => {
        if (this.isDestroyed) return;
        this.resourceProgress = {
          ready: progress.category === 'complete',
          percent: progress.percent,
          currentKey: progress.currentKey,
        };
        this.emitHud(true);
      }
    );

    if (this.isDestroyed) return;

    this.renderer.syncResources(this.resources, this.ctx);
    this.initStartScreenScene();
    this.initWorld(false, false);
    this.phase = GameLifecyclePhase.START_SCREEN;
    this.resourceProgress = { ready: true, percent: 100, currentKey: 'ready' };
    this.emitHud(true);

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  startGameFromMenu(): void {
    if (this.phase !== GameLifecyclePhase.START_SCREEN || this.isStartingGame) return;
    if (!this.abyssAudio.initialized) {
      this.abyssAudio.init();
    }
    this.isStartingGame = true;
    this.startFadeAlpha = 0;
    this.emitHud(true);
  }

  /**
   * 釋放引擎佔用的動畫影格、計時器、輸入監聽、音效與資源快取。
   */
  destroy(): void {
    this.isDestroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.dayTransitionTimer !== null) {
      clearTimeout(this.dayTransitionTimer);
      this.dayTransitionTimer = null;
    }
    if (this.dayTransitionHideTimer !== null) {
      clearTimeout(this.dayTransitionHideTimer);
      this.dayTransitionHideTimer = null;
    }
    if (this.immersionToastTimer !== null) {
      clearTimeout(this.immersionToastTimer);
      this.immersionToastTimer = null;
    }
    document.body.classList.remove('immersion-mode');
    window.removeEventListener('resize', this.handleResize);
    this.input.unbind();
    this.resources.dispose();
    this.abyssAudio.destroy();
  }

  getSandboxAPI(): SandboxAPI {
    return {
      spawn: (type: SpawnType, x?: number, y?: number) => this.spawnEntity(type, x, y),
      pulse: () => {
        if (this.gameEnded || this.phase !== GameLifecyclePhase.PLAYING) return;
        this.triggerPulse(true);
        this.logApi('釋放靈光脈衝震懾深淵生物');
      },
      resetWorld: () => this.resetWorld(),
      getState: () => ({
        day: this.currentDay,
        clock: this.getFormattedGameClock(),
        yesterdayCleanedCount: this.yesterdayCleanedCount,
        diver: {
          x: Math.round(this.diver.x),
          y: Math.round(this.diver.y),
          hp: Math.round(this.diver.hp),
          stamina: Math.round(this.diver.stamina),
        },
        cleanedTrashCount: this.cleanedTrashCount,
        totalInitialTrash: this.totalInitialTrash,
        remainingTrash: this.trashItems.length,
        wildlifeCount: this.wildlife.length,
      }),
    };
  }

  toggleAudio(): void {
    this.abyssAudio.toggle();
    this.emitHud(true);
  }

  spawnEntity(type: SpawnType, x?: number, y?: number): void {
    const pos = pickSafeWorldPos(this.diver.x, this.diver.y, this.rocks, this.wildlife, 180, 120, 150);
    const sx = Number.isFinite(x) ? (x as number) : pos.x;
    const sy = Number.isFinite(y) ? (y as number) : pos.y;

    if (type === 'jellyfish') {
      this.wildlife.push(createJellyfish(sx, sy));
      this.logApi(`生成微光水母於 (${Math.round(sx)}, ${Math.round(sy)})`);
    } else if (type === 'mutant') {
      const deepPos = clampToDeepBiome(sx, sy);
      this.wildlife.push(createMutantFish(deepPos.x, deepPos.y));
      this.logApi(`生成巨顎變異魚於深海區 (${Math.round(deepPos.x)}, ${Math.round(deepPos.y)})`);
    } else if (type === 'wormfish') {
      const cavernPos = clampToCavernBiome(sx, sy);
      this.wildlife.push(createWormfish(cavernPos.x, cavernPos.y));
      this.logApi(`生成電鰻蟲魚於洞穴區 (${Math.round(cavernPos.x)}, ${Math.round(cavernPos.y)})`);
    } else if (type === 'abyssleviathan') {
      const deepCavernPos = clampToDeepestCavern(sx, sy, CAVERN_DEEPEST_ANCHOR.patrolRadius);
      this.wildlife.push(createAbyssLeviathan(deepCavernPos.x, deepCavernPos.y));
      this.logApi(`生成深淵巨魚於洞穴最深處 (${Math.round(deepCavernPos.x)}, ${Math.round(deepCavernPos.y)})`);
    } else if (type === 'minnow') {
      const styles: MinnowStyle[] = ['streamlined', 'striped', 'finny'];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const dist = randRange(10, 46);
        this.addMinnowWithCap(
          clamp(sx + Math.cos(ang) * dist, 70, WORLD.width - 70),
          clamp(sy + Math.sin(ang) * dist, 70, WORLD.height - 70),
          styles[i % styles.length]
        );
      }
      this.logApi(`生成無害小魚群 8 尾於 (${Math.round(sx)}, ${Math.round(sy)})`);
    } else if (type === 'trash') {
      this.trashItems.push(createTrashItem(sx, sy));
      this.totalInitialTrash += 1;
      this.logApi(`生成沉沒殘骸於 (${Math.round(sx)}, ${Math.round(sy)})`);
    }
    this.emitHud(true);
  }

  resetWorld(): void {
    this.currentDay = 1;
    this.dayElapsedSeconds = 0;
    this.yesterdayCleanedCount = 0;
    this.todayCleanedCount = 0;
    this.isDayTransitioning = false;
    if (this.dayTransitionTimer !== null) {
      clearTimeout(this.dayTransitionTimer);
      this.dayTransitionTimer = null;
    }
    if (this.dayTransitionHideTimer !== null) {
      clearTimeout(this.dayTransitionHideTimer);
      this.dayTransitionHideTimer = null;
    }
    this.dayTransitionState = { active: false, title: 'DAY 1', subtitle: '' };
    this.initWorld(false, false);
    this.phase = GameLifecyclePhase.PLAYING;
    this.logApi('深淵世界已重置（DAY 1 · 00:00）');
    this.emitHud(true);
  }

  private getFormattedGameClock(): string {
    const progress = clamp(this.dayElapsedSeconds / DAY_CYCLE_SECONDS, 0, 1);
    const totalMinutes = Math.min(360, Math.floor(progress * 360));
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }

  private logApi(msg: string): void {
    this.callbacks.onLog(`[${this.getFormattedGameClock()}] ${msg}`);
  }

  private addMinnowWithCap(
    x: number,
    y: number,
    styleOverride: MinnowStyle | null = null,
    angleOverride?: number,
    schoolActive?: boolean
  ): void {
    let minnowCount = 0;
    for (const item of this.wildlife) {
      if (item && item.kind === 'minnow') minnowCount += 1;
    }
    if (minnowCount >= 520) {
      const oldestIdx = this.wildlife.findIndex((item) => item && item.kind === 'minnow');
      if (oldestIdx >= 0) this.wildlife.splice(oldestIdx, 1);
    }
    this.wildlife.push(createMinnow(x, y, styleOverride, this.globalTime, angleOverride, schoolActive));
  }

  private spawnParticles(x: number, y: number, color = '#e5e7eb', count = 8, maxSpeed = 80): void {
    for (let i = 0; i < count; i++) {
      const ang = randRange(0, Math.PI * 2);
      const spd = randRange(12, maxSpeed);
      const maxLife = randRange(0.35, 0.85);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: randRange(1.2, 3.2),
        color,
        life: maxLife,
        maxLife,
      });
    }
  }

  private initWorld(forceRegenerate = false, preserveTrash = false): void {
    const spawnX = 4224;
    const spawnY = WORLD.height * 0.34;

    this.particles = [];
    this.pulses = [];
    if (!preserveTrash) {
      this.cleanedTrashCount = 0;
      this.todayCleanedCount = 0;
    }
    this.gameEnded = false;
    this.renderer.resetLightingCache();
    this.minnowRespawnTimer = 60;

    const worldData = generateOrRestoreWorld(spawnX, spawnY, this.globalTime, forceRegenerate);
    this.rocks = worldData.rocks;
    this.reefChains = worldData.reefChains;
    this.coralStructures = worldData.coralStructures;
    this.cavernPillars = worldData.cavernPillars;
    this.backgroundRelics = worldData.backgroundRelics;
    this.ambientMotes = worldData.ambientMotes;
    if (!preserveTrash || forceRegenerate || this.trashItems.length === 0) {
      this.trashItems = worldData.trashItems;
      this.totalInitialTrash = worldData.totalInitialTrash;
    }
    this.wildlife = worldData.wildlife;

    this.diver.x = spawnX;
    this.diver.y = spawnY;
    this.diver.vx = 0;
    this.diver.vy = 0;
    this.diver.hp = this.diver.maxHp;
    this.diver.stamina = this.diver.maxStamina;
    this.diver.exhausted = false;
    this.diver.invulnTimer = 1.2;
    this.diver.timeSinceLastHit = 15;
    this.camera.x = this.diver.x;
    this.camera.y = this.diver.y;
    this.camera.shake = 0;
    this.canvas.style.filter = 'none';
    this.currentBiomeName = getBiomeAt(this.diver.x, this.diver.y).name;

    this.endModalState = { open: false, isVictory: false, title: '', subtitle: '' };
    this.isSwallowDying = false;
    this.swallowDeathTimer = 0;
    this.swallowFadeAlpha = 0;
    this.swallowFocusPoint = null;
    this.swallowLeviathan = null;
    this.wasInLeviathanDomain = false;
    this.leviathanDomainGroanCooldown = 0;
  }

  toggleImmersionMode(forceState: boolean | null = null): void {
    if (this.phase !== GameLifecyclePhase.PLAYING && this.phase !== GameLifecyclePhase.ENDED) return;
    this.setImmersionMode(forceState);
  }

  private setImmersionMode(forceState: boolean | null = null): void {
    const nextState = typeof forceState === 'boolean' ? forceState : !this.isImmersionMode;
    this.isImmersionMode = nextState;

    if (this.isImmersionMode && this.isMapFullscreen) {
      this.isMapFullscreen = false;
    }

    document.body.classList.toggle('immersion-mode', this.isImmersionMode);

    if (this.immersionToastTimer !== null) {
      clearTimeout(this.immersionToastTimer);
      this.immersionToastTimer = null;
    }
    if (!this.isImmersionMode) {
      this.callbacks.onImmersionToast(true, '已退出沉浸模式（按 O 再次進入）');
      this.immersionToastTimer = window.setTimeout(() => {
        this.callbacks.onImmersionToast(false);
      }, 1800);
    } else {
      this.callbacks.onImmersionToast(false);
    }

    this.logApi(this.isImmersionMode ? '已進入沉浸模式（僅顯示體力條，按 O 退出）' : '已退出沉浸模式');
    this.emitHud(true);
  }

  toggleMapFullscreen(forceState: boolean | null = null): void {
    if (this.phase !== GameLifecyclePhase.PLAYING || this.isImmersionMode) return;
    this.isMapFullscreen = typeof forceState === 'boolean' ? forceState : !this.isMapFullscreen;
    this.emitHud(true);
    requestAnimationFrame(() => {
      this.renderer.drawMinimap(this.miniCanvas, this.miniWrap, {
        isImmersionMode: this.isImmersionMode,
        isMapFullscreen: this.isMapFullscreen,
        rocks: this.rocks,
        trashItems: this.trashItems,
        wildlife: this.wildlife,
        diver: this.diver,
      });
    });
  }

  private finishGame(reasonText: string, isVictory = false): void {
    if (this.gameEnded) return;
    this.gameEnded = true;
    this.phase = GameLifecyclePhase.ENDED;
    const ecoPct = clamp(Math.round((this.cleanedTrashCount / this.totalInitialTrash) * 100), 0, 100);

    if (!isVictory) {
      this.endModalState = {
        open: true,
        isVictory: false,
        title: 'DEAD',
        subtitle: `${reasonText}　回收 ${this.cleanedTrashCount} 件殘骸（淨化度 ${ecoPct}%）`,
      };
    } else {
      this.endModalState = {
        open: true,
        isVictory: true,
        title: reasonText,
        subtitle: `你在深淵中回收了 ${this.cleanedTrashCount} 件殘骸，黯海淨化度達到 ${ecoPct}%。`,
      };
    }
    this.emitHud(true);
  }

  private damageDiver(amount: number, sourceX: number, sourceY: number): void {
    if (this.diver.invulnTimer > 0 || this.gameEnded || this.isSwallowDying) return;
    this.abyssAudio.playHitSound();
    this.abyssAudio.playBiteSound(false);
    this.diver.hp = Math.max(0, this.diver.hp - amount);
    this.diver.invulnTimer = 0.72;
    this.diver.timeSinceLastHit = 0;
    this.camera.shake = 12;
    const knockAngle = Math.atan2(this.diver.y - sourceY, this.diver.x - sourceX);
    this.diver.vx += Math.cos(knockAngle) * 245;
    this.diver.vy += Math.sin(knockAngle) * 245;
    this.spawnParticles(this.diver.x, this.diver.y, '#e5e7eb', 18, 160);

    if (this.diver.hp <= 0) {
      this.diver.hp = 0;
      this.finishGame('生命歸零，遊戲結束', false);
    }
  }

  private triggerPulse(fromApi = false): void {
    if (this.gameEnded || this.isSwallowDying) return;
    if (!fromApi && this.diver.pulseCooldown > 0) return;
    const pulseCost = 24;
    if (!fromApi && this.diver.stamina < pulseCost) {
      this.logApi('體力不足，無法釋放靈光脈衝');
      return;
    }
    if (!fromApi) {
      this.diver.pulseCooldown = 1.6;
      this.diver.stamina = Math.max(0, this.diver.stamina - pulseCost);
    }
    this.abyssAudio.playPulseSound();
    this.pulses.push({
      x: this.diver.x,
      y: this.diver.y,
      r: 16,
      maxR: 265,
      alpha: 0.9,
    });

    for (const w of this.wildlife) {
      if (!w || !Number.isFinite(w.x) || !Number.isFinite(w.y)) continue;
      const d = Math.hypot(w.x - this.diver.x, w.y - this.diver.y);
      if (d < 265) {
        if (w.kind === 'mutant' || w.kind === 'wormfish') {
          w.stunTimer = 1.5;
          w.hunting = false;
          w.alert = false;
          const pushAngle = Math.atan2(w.y - this.diver.y, w.x - this.diver.x);
          w.vx += Math.cos(pushAngle) * 195;
          w.vy += Math.sin(pushAngle) * 195;
        } else if (w.kind === 'abyssleviathan') {
          w.stunTimer = 1.6;
          w.chasing = false;
          w.ambushState = 'recover';
          w.ambushTimer = 1.4;
          w.surgeTimer = 0;
          const pushAngle = Math.atan2(w.y - this.diver.y, w.x - this.diver.x);
          w.vx += Math.cos(pushAngle) * 160;
          w.vy += Math.sin(pushAngle) * 160;
        }
      }
    }
  }

  /**
   * 礁石碰撞解析：採用雙迴圈（2-pass）位置分離，避免夾在多個相鄰礁石與橋接節點之間產生抖動。
   */
  private resolveRockCollisions(
    entity: { x: number; y: number; vx: number; vy: number },
    radius: number,
    onRockHit: ((rk: RockNode, impactSpeed: number, nx: number, ny: number) => void) | null = null
  ): void {
    for (let pass = 0; pass < 2; pass++) {
      for (const rk of this.rocks) {
        const dx = entity.x - rk.x;
        const dy = entity.y - rk.y;
        const dist = Math.hypot(dx, dy);
        const minDist = radius + rk.radius;
        if (dist > 0.0001 && dist < minDist) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          entity.x += nx * overlap;
          entity.y += ny * overlap;
          const vn = entity.vx * nx + entity.vy * ny;
          if (vn < 0) {
            const impactSpeed = Math.abs(vn);
            if (pass === 0 && onRockHit) {
              onRockHit(rk, impactSpeed, nx, ny);
            }
            entity.vx -= vn * nx * 1.15;
            entity.vy -= vn * ny * 1.15;
          }
        }
      }
    }
    entity.x = clamp(entity.x, radius + 24, WORLD.width - radius - 24);
    entity.y = clamp(entity.y, radius + 24, WORLD.height - radius - 24);
  }

  /**
   * 深淵巨魚追擊時撞擊岩石：直接震碎該岩石節點並移除相連橋接碰撞，伴隨水下碎裂音效與碎石粒子。
   */
  private shatterRockNode(hitRock: RockNode): void {
    const removeBridgeColliderNear = (midX: number, midY: number) => {
      for (let i = this.rocks.length - 1; i >= 0; i--) {
        const cand = this.rocks[i];
        if (cand.isBridgeCollider && Math.hypot(cand.x - midX, cand.y - midY) < 14) {
          this.rocks.splice(i, 1);
        }
      }
    };

    const rockIdx = this.rocks.indexOf(hitRock);
    if (rockIdx >= 0) {
      this.rocks.splice(rockIdx, 1);
    }

    if (hitRock.isBridgeCollider) {
      for (const chain of this.reefChains) {
        for (const node of chain) {
          if (
            node.bridgeFromPrev &&
            Math.hypot(node.bridgeFromPrev.midX - hitRock.x, node.bridgeFromPrev.midY - hitRock.y) < 14
          ) {
            node.bridgeFromPrev = null;
          }
        }
      }
    } else {
      for (const chain of this.reefChains) {
        const idx = chain.findIndex(
          (node) =>
            node === hitRock ||
            (hitRock.chainId !== undefined &&
              hitRock.nodeIndex !== undefined &&
              node.chainId === hitRock.chainId &&
              node.nodeIndex === hitRock.nodeIndex)
        );
        if (idx >= 0) {
          const targetNode = chain[idx];
          if (targetNode.bridgeFromPrev) {
            removeBridgeColliderNear(targetNode.bridgeFromPrev.midX, targetNode.bridgeFromPrev.midY);
            targetNode.bridgeFromPrev = null;
          }
          if (idx + 1 < chain.length && chain[idx + 1].bridgeFromPrev) {
            const nextBridge = chain[idx + 1].bridgeFromPrev!;
            removeBridgeColliderNear(nextBridge.midX, nextBridge.midY);
            chain[idx + 1].bridgeFromPrev = null;
          }
          chain.splice(idx, 1);
          break;
        }
      }
    }

    this.spawnParticles(hitRock.x, hitRock.y, '#475569', 22, 195);
    this.spawnParticles(hitRock.x, hitRock.y, '#1e293b', 18, 155);
    this.spawnParticles(hitRock.x, hitRock.y, '#e2e8f0', 10, 115);
    this.camera.shake = Math.max(this.camera.shake, 11);

    const distToDiver = Math.hypot(hitRock.x - this.diver.x, hitRock.y - this.diver.y);
    const atten = clamp(1 - distToDiver / 1450, 0.25, 1);
    this.abyssAudio.playUnderwaterRockShatterSound(atten);
  }

  /**
   * 更新潛水員物理、體力、自癒計時與所處生態區偵測。
   */
  private updateDiver(dt: number): void {
    if (this.gameEnded || this.isSwallowDying) return;
    this.diver.sprintCooldown = Math.max(0, this.diver.sprintCooldown - dt);
    this.diver.pulseCooldown = Math.max(0, this.diver.pulseCooldown - dt);
    this.diver.invulnTimer = Math.max(0, this.diver.invulnTimer - dt);
    this.diver.timeSinceLastHit += dt;

    const healDelay = 15;
    const healPerSecond = 1.6;
    if (this.diver.timeSinceLastHit >= healDelay && this.diver.hp > 0 && this.diver.hp < this.diver.maxHp) {
      this.diver.hp = Math.min(this.diver.maxHp, this.diver.hp + healPerSecond * dt);
    }

    this.diver.beamWavePhase += dt * 4.2;
    this.diver.buoyancyPhase += dt * 2.1;

    const moveVec = this.input.getMoveVector();
    let ix = moveVec.x;
    let iy = moveVec.y;
    let inputLen = moveVec.active ? 1 : 0;
    let pointerWantsSprint = false;

    // 滑鼠／指標長按時，若未按下方向鍵，人物會持續朝游標所在世界座標方向游動；拉得較遠時自動衝刺
    if (!moveVec.active && this.input.pointer.isDown && this.input.pointer.active && !this.isMapFullscreen) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const screenW = this.canvas.width / dpr;
      const screenH = this.canvas.height / dpr;
      const zoom = this.camera.zoom || 1;
      const worldViewW = screenW / zoom;
      const worldViewH = screenH / zoom;

      let offsetX = this.camera.x - worldViewW * 0.5;
      let offsetY = this.camera.y - worldViewH * 0.5;
      if (worldViewW >= WORLD.width) offsetX = (WORLD.width - worldViewW) * 0.5;
      else offsetX = clamp(offsetX, 0, WORLD.width - worldViewW);
      if (worldViewH >= WORLD.height) offsetY = (WORLD.height - worldViewH) * 0.5;
      else offsetY = clamp(offsetY, 0, WORLD.height - worldViewH);

      const rect = this.canvas.getBoundingClientRect();
      const relX = this.input.pointer.x - rect.left;
      const relY = this.input.pointer.y - rect.top;
      const targetWorldX = offsetX + relX / zoom;
      const targetWorldY = offsetY + relY / zoom;

      const pdx = targetWorldX - this.diver.x;
      const pdy = targetWorldY - this.diver.y;
      const pDist = Math.hypot(pdx, pdy);
      if (pDist > 12) {
        ix = pdx / pDist;
        iy = pdy / pDist;
        inputLen = 1;
        // 游標距離潛水員至少 3 個完整潛水員身長（約 195 世界單位）才觸發衝刺
        const minPointerSprintDist = 195;
        if (pDist >= minPointerSprintDist) {
          pointerWantsSprint = true;
        }
      }
    }

    const wantsSprintKey = Boolean((this.input.isSprinting() || pointerWantsSprint) && inputLen > 0);
    if (this.diver.stamina <= 0.01) {
      this.diver.exhausted = true;
    } else if (this.diver.stamina >= this.diver.maxStamina * 0.25) {
      this.diver.exhausted = false;
    }

    const isSprinting = wantsSprintKey && !this.diver.exhausted && this.diver.stamina > 0;
    this.isDiverSprinting = isSprinting;
    if (isSprinting) {
      this.diver.stamina = Math.max(0, this.diver.stamina - 28 * dt);
    } else {
      const regenRate = inputLen > 0 ? 11 : 22;
      this.diver.stamina = Math.min(this.diver.maxStamina, this.diver.stamina + regenRate * dt);
    }

    const hpRatio = clamp(this.diver.hp / Math.max(1, this.diver.maxHp), 0, 1);
    const lowHpZoom = (1 - hpRatio) * 0.42;
    const sprintShrinkZoom = isSprinting ? 0.24 : 0;
    this.camera.targetZoom = clamp((this.camera.baseZoom || 1.48) + sprintShrinkZoom + lowHpZoom, 1.15, 2.35);

    this.currentBiomeName = getBiomeAt(this.diver.x, this.diver.y).name;

    const accel = isSprinting ? 680 : this.diver.exhausted ? 275 : 430;
    const maxSpeed = isSprinting ? 330 : this.diver.exhausted ? 135 : 215;

    if (isSprinting && Math.random() < 0.5) {
      this.spawnParticles(
        this.diver.x - Math.cos(this.diver.angle) * 14,
        this.diver.y - Math.sin(this.diver.angle) * 14,
        'rgba(243, 244, 246, 0.75)',
        1,
        38
      );
    }

    const buoyancyForceY = Math.cos(this.diver.buoyancyPhase) * 18;
    const activeAccel = inputLen > 0 ? accel : 0;
    this.diver.vx += ix * activeAccel * dt;
    this.diver.vy += (iy * activeAccel + buoyancyForceY) * dt;

    const damping = Math.pow(0.08, dt);
    this.diver.vx *= damping;
    this.diver.vy *= damping;

    const speed = Math.hypot(this.diver.vx, this.diver.vy);
    if (speed > maxSpeed) {
      this.diver.vx = (this.diver.vx / speed) * maxSpeed;
      this.diver.vy = (this.diver.vy / speed) * maxSpeed;
    }

    this.diver.x += this.diver.vx * dt;
    this.diver.y += this.diver.vy * dt;
    this.resolveRockCollisions(this.diver, this.diver.radius);

    const targetEffort = clamp(speed / maxSpeed + (isSprinting ? 0.45 : 0), 0.15, 1.35);
    this.diver.finEffort += (targetEffort - this.diver.finEffort) * Math.min(1, dt * 8);

    if (speed > 14) {
      const targetAngle = Math.atan2(this.diver.vy, this.diver.vx);
      const turnDelta = normalizeAngle(targetAngle - this.diver.angle);
      this.diver.angle = normalizeAngle(
        this.diver.angle + turnDelta * Math.min(1, dt * (isSprinting ? 13.5 : 10.5))
      );
      this.diver.swimPhase += dt * (isSprinting ? 17.5 : 8.5 + this.diver.finEffort * 4.5);
      this.diver.bodyPitch += (clamp(turnDelta * 0.35, -0.22, 0.22) - this.diver.bodyPitch) * Math.min(1, dt * 10);
    } else {
      this.diver.swimPhase += dt * 3.4;
      this.diver.bodyPitch +=
        (Math.sin(this.diver.buoyancyPhase) * 0.06 - this.diver.bodyPitch) * Math.min(1, dt * 6);
    }
  }

  private updateTrash(dt: number): void {
    for (let i = this.trashItems.length - 1; i >= 0; i--) {
      const t = this.trashItems[i];
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      t.rot += t.vRot * dt;
      t.glintPhase += dt * 3.5;
      this.resolveRockCollisions(t, t.radius);

      const d = Math.hypot(t.x - this.diver.x, t.y - this.diver.y);
      if (d < 95 && !this.gameEnded && !this.isSwallowDying) {
        const pull = (95 - d) / 95;
        t.x += ((this.diver.x - t.x) / Math.max(1, d)) * 185 * pull * dt;
        t.y += ((this.diver.y - t.y) / Math.max(1, d)) * 185 * pull * dt;
      }
      if (d < this.diver.radius + t.radius + 6 && !this.gameEnded && !this.isSwallowDying) {
        this.cleanedTrashCount += 1;
        this.todayCleanedCount += 1;
        this.abyssAudio.playPickupSound();
        this.diver.stamina = Math.min(this.diver.maxStamina, this.diver.stamina + 12);
        this.spawnParticles(t.x, t.y, '#f9fafb', 12, 95);
        this.trashItems.splice(i, 1);

        if (this.trashItems.length === 0) {
          this.finishGame('黯海重現微光', true);
        }
      }
    }
  }

  private updateWildlife(dt: number): void {
    for (const w of this.wildlife) {
      if (w.kind === 'mutant' || w.kind === 'wormfish') {
        w.preyWindowTimer = (w.preyWindowTimer ?? 60) - dt;
        if (w.preyWindowTimer <= 0) {
          w.preyWindowTimer = 60;
          w.preyEatenThisMinute = 0;
        }
      }
    }

    this.minnowRespawnTimer -= dt;
    if (this.minnowRespawnTimer <= 0) {
      this.minnowRespawnTimer = 60;
      const styles: MinnowStyle[] = ['streamlined', 'striped', 'finny'];
      // 維持魚群比例佔補充魚隻約 30%（1 群 15 隻成群 + 35 隻分散單獨游動）
      const pos = pickSafeWorldPos(this.diver.x, this.diver.y, this.rocks, this.wildlife, 620, 300, 100);
      const cx = clamp(pos.x, 320, WORLD.width - 320);
      const cy = clamp(pos.y, 320, WORLD.height - 320);
      const schoolHeading = randRange(0, Math.PI * 2);
      const baseStyle = styles[Math.floor(Math.random() * styles.length)];
      for (let r = 0; r < 15; r++) {
        const ang = randRange(0, Math.PI * 2);
        const dist = randRange(10, 82);
        this.addMinnowWithCap(
          clamp(cx + Math.cos(ang) * dist, 280, WORLD.width - 280),
          clamp(cy + Math.sin(ang) * dist, 280, WORLD.height - 280),
          Math.random() < 0.8 ? baseStyle : styles[r % styles.length],
          normalizeAngle(schoolHeading + randRange(-0.28, 0.28)),
          true
        );
      }
      for (let s = 0; s < 35; s++) {
        const soloPos = pickSafeWorldPos(this.diver.x, this.diver.y, this.rocks, this.wildlife, 620, 300, 100);
        this.addMinnowWithCap(
          clamp(soloPos.x, 280, WORLD.width - 280),
          clamp(soloPos.y, 280, WORLD.height - 280),
          styles[s % styles.length],
          undefined,
          false
        );
      }
    }

    const leviathans: AbyssLeviathanEntity[] = [];
    const jellyPods = new Map<string, JellyfishEntity[]>();
    const MINNOW_CELL = 220;
    const minnowGrid = new Map<string, MinnowEntity[]>();

    for (const item of this.wildlife) {
      if (!item) continue;
      if (item.kind === 'abyssleviathan') {
        leviathans.push(item);
      } else if (item.kind === 'jellyfish' && item.podId) {
        let podList = jellyPods.get(item.podId);
        if (!podList) {
          podList = [];
          jellyPods.set(item.podId, podList);
        }
        podList.push(item);
      } else if (item.kind === 'minnow') {
        const gx = Math.floor(item.x / MINNOW_CELL);
        const gy = Math.floor(item.y / MINNOW_CELL);
        const key = `${gx},${gy}`;
        let bucket = minnowGrid.get(key);
        if (!bucket) {
          bucket = [];
          minnowGrid.set(key, bucket);
        }
        bucket.push(item);
      }
    }

    const isNearAbyssLeviathan = (px: number, py: number, extraMargin = 260): boolean => {
      for (const levi of leviathans) {
        if (Math.hypot(px - levi.x, py - levi.y) < levi.radius + extraMargin) {
          return true;
        }
      }
      return false;
    };

    const acquireOrChaseMinnow = (predator: WildlifeEntity, maxRange: number) => {
      if (predator.sawPlayer) {
        predator.targetPreyId = null;
        return null;
      }

      const isMutant = predator.kind === 'mutant';
      const homeX = predator.kind === 'mutant' || predator.kind === 'wormfish' ? predator.homeX : predator.x;
      const homeY = predator.kind === 'mutant' || predator.kind === 'wormfish' ? predator.homeY : predator.y;
      const maxHuntFromHome = isMutant ? (predator.territoryRadius || 340) + 55 : 360;
      const requiredBiomeId = isMutant ? 'deep' : 'cavern';

      const isPreyWithinTerritory = (fishObj: WildlifeEntity): boolean => {
        if (isNearAbyssLeviathan(fishObj.x, fishObj.y, 290)) return false;
        const dFromHomeToFish = Math.hypot(fishObj.x - homeX, fishObj.y - homeY);
        if (dFromHomeToFish > maxHuntFromHome) return false;
        const fishBiome = getBiomeAt(fishObj.x, fishObj.y);
        return fishBiome.id === requiredBiomeId;
      };

      if (predator.targetPreyId) {
        const lockedIdx = this.wildlife.findIndex(
          (item) => item && item.kind === 'minnow' && item.id === predator.targetPreyId
        );
        if (lockedIdx >= 0) {
          const lockedFish = this.wildlife[lockedIdx];
          const dLocked = Math.hypot(lockedFish.x - predator.x, lockedFish.y - predator.y);
          if (dLocked <= maxRange * 1.25 && isPreyWithinTerritory(lockedFish)) {
            return { index: lockedIdx, fish: lockedFish, dist: dLocked };
          }
        }
        predator.targetPreyId = null;
      }

      let bestIdx = -1;
      let bestDist = maxRange;
      for (let idx = 0; idx < this.wildlife.length; idx++) {
        const cand = this.wildlife[idx];
        if (!cand || cand.kind !== 'minnow') continue;
        if (!isPreyWithinTerritory(cand)) continue;
        const d = Math.hypot(cand.x - predator.x, cand.y - predator.y);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
      if (bestIdx >= 0) {
        const chosen = this.wildlife[bestIdx];
        if (chosen.kind === 'minnow') {
          predator.targetPreyId = chosen.id;
          return { index: bestIdx, fish: chosen, dist: bestDist };
        }
      }
      return null;
    };

    for (let wIdx = this.wildlife.length - 1; wIdx >= 0; wIdx--) {
      const w = this.wildlife[wIdx];
      if (!w) continue;
      if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) {
        w.x = this.diver.x;
        w.y = this.diver.y;
      }
      if (!Number.isFinite(w.vx)) w.vx = 0;
      if (!Number.isFinite(w.vy)) w.vy = 0;

      if (w.stunTimer && w.stunTimer > 0) {
        w.stunTimer = Math.max(0, w.stunTimer - dt);
        if (w.kind === 'mutant') {
          w.telegraphTimer = 0;
          w.lungeTimer = 0;
          w.jawOpen += (0 - w.jawOpen) * Math.min(1, dt * 10);
        } else if (w.kind === 'abyssleviathan') {
          w.chasing = false;
          w.surgeTimer = 0;
          w.mawOpen += (0.14 - w.mawOpen) * Math.min(1, dt * 8);
        }
        w.x += w.vx * dt;
        w.y += w.vy * dt;
        w.vx *= Math.pow(0.28, dt);
        w.vy *= Math.pow(0.28, dt);
        this.resolveRockCollisions(w, w.radius);
        continue;
      }

      if (w.kind === 'jellyfish') {
        const sizeScale = w.sizeScale || 1;
        w.pulsePhase += dt * (w.pulseSpeed || 3.15);
        const rawWave = Math.sin(w.pulsePhase);
        const contraction = Math.max(0, rawWave);
        const expansion = Math.max(0, -rawWave);
        w.bellStretch += (contraction - expansion * 0.42 - w.bellStretch) * Math.min(1, dt * 8.5);

        const edgeMargin = 140;
        const minBound = w.radius + 48;
        const maxBoundX = WORLD.width - w.radius - 48;
        const maxBoundY = WORLD.height - w.radius - 48;
        let nearEdgeX = 0;
        let nearEdgeY = 0;
        if (w.x < minBound + edgeMargin) nearEdgeX = (minBound + edgeMargin - w.x) / edgeMargin;
        else if (w.x > maxBoundX - edgeMargin) nearEdgeX = -(w.x - (maxBoundX - edgeMargin)) / edgeMargin;
        if (w.y < minBound + edgeMargin) nearEdgeY = (minBound + edgeMargin - w.y) / edgeMargin;
        else if (w.y > maxBoundY - edgeMargin) nearEdgeY = -(w.y - (maxBoundY - edgeMargin)) / edgeMargin;

        const isNearEdge = Math.abs(nearEdgeX) > 0.05 || Math.abs(nearEdgeY) > 0.05;
        if (isNearEdge) {
          const inwardAngle = Math.atan2(nearEdgeY, nearEdgeX);
          const blend = clamp(Math.max(Math.abs(nearEdgeX), Math.abs(nearEdgeY)), 0, 1);
          w.targetAngle = normalizeAngle(
            (w.targetAngle ?? w.facingAngle) +
              normalizeAngle(inwardAngle - (w.targetAngle ?? w.facingAngle)) * Math.min(1, dt * (2.5 + blend * 4.5))
          );
          w.wanderTimer = Math.max(w.wanderTimer, 0.8);
        } else {
          w.wanderTimer -= dt;
          if (w.wanderTimer <= 0) {
            w.wanderTimer = randRange(2.8, 5.2);
            w.targetAngle = normalizeAngle((w.targetAngle ?? w.facingAngle) + randRange(-0.36, 0.36));
          }
        }

        // 同群水母三兩成對共游：保持距離、微弱向心與方向同步
        let podSteerX = 0;
        let podSteerY = 0;
        const peers = w.podId ? jellyPods.get(w.podId) : undefined;
        if (peers && peers.length > 1) {
          let sumX = 0;
          let sumY = 0;
          let sumCos = 0;
          let sumSin = 0;
          let peerCount = 0;
          for (const other of peers) {
            if (other === w) continue;
            const dx = other.x - w.x;
            const dy = other.y - w.y;
            const d = Math.hypot(dx, dy);
            sumX += other.x;
            sumY += other.y;
            sumCos += Math.cos(other.targetAngle ?? other.facingAngle);
            sumSin += Math.sin(other.targetAngle ?? other.facingAngle);
            peerCount += 1;
            if (d > 0.001 && d < 46) {
              const push = (46 - d) / 46;
              podSteerX -= (dx / d) * 32 * push;
              podSteerY -= (dy / d) * 32 * push;
            }
          }
          if (peerCount > 0) {
            const avgX = sumX / peerCount;
            const avgY = sumY / peerCount;
            const toCenterX = avgX - w.x;
            const toCenterY = avgY - w.y;
            const centerDist = Math.hypot(toCenterX, toCenterY);
            if (centerDist > 74 && centerDist < 420) {
              const pull = clamp((centerDist - 74) / 140, 0, 1);
              podSteerX += (toCenterX / centerDist) * 28 * pull;
              podSteerY += (toCenterY / centerDist) * 28 * pull;
            }
            if (!isNearEdge) {
              const podHeading = Math.atan2(sumSin, sumCos);
              const alignAngle =
                centerDist > 125
                  ? Math.atan2(toCenterY, toCenterX)
                  : podHeading;
              w.targetAngle = normalizeAngle(
                (w.targetAngle ?? w.facingAngle) +
                  normalizeAngle(alignAngle - (w.targetAngle ?? w.facingAngle)) *
                    Math.min(1, dt * (centerDist > 125 ? 1.4 : 0.9))
              );
            }
          }
        }

        const curSpeed = Math.hypot(w.vx, w.vy);
        const momentumAngle = curSpeed > 4 ? Math.atan2(w.vy, w.vx) : w.facingAngle;
        const turnDiff = normalizeAngle((w.targetAngle ?? w.facingAngle) - w.facingAngle);
        const turnRate = isNearEdge ? 3.2 : 1.25;
        w.facingAngle = normalizeAngle(w.facingAngle + turnDiff * Math.min(1, dt * turnRate));

        const gentleSteer = isNearEdge ? 0 : Math.sin(w.pulsePhase * 0.5) * 0.05;
        const steerAngle = normalizeAngle(
          (isNearEdge
            ? w.facingAngle * 0.88 + momentumAngle * 0.12
            : w.facingAngle * 0.72 + momentumAngle * 0.28) + gentleSteer
        );
        const speedScale = clamp(1.16 - (sizeScale - 0.42) * 0.34, 0.84, 1.18);
        const thrustAccel = (14 + Math.pow(contraction, 1.8) * 92) * speedScale;
        w.vx += (Math.cos(steerAngle) * thrustAccel + podSteerX) * dt;
        w.vy += (Math.sin(steerAngle) * thrustAccel + expansion * 18 + nearEdgeY * 55 * dt * 60 + podSteerY) * dt;
        if (Math.abs(nearEdgeX) > 0.05) {
          w.vx += nearEdgeX * 55 * dt;
        }

        const waterDrag = Math.pow(0.46, dt);
        w.vx *= waterDrag;
        w.vy *= waterDrag;

        const spdNow = Math.hypot(w.vx, w.vy);
        const maxJellySpd = 56 * speedScale;
        if (spdNow > maxJellySpd) {
          w.vx = (w.vx / spdNow) * maxJellySpd;
          w.vy = (w.vy / spdNow) * maxJellySpd;
        }

        w.x += w.vx * dt;
        w.y += w.vy * dt;
        this.resolveRockCollisions(w, w.radius);

        if (w.x <= minBound && w.vx < 0) w.vx = Math.abs(w.vx) * 0.5 + 16;
        if (w.x >= maxBoundX && w.vx > 0) w.vx = -(Math.abs(w.vx) * 0.5 + 16);
        if (w.y <= minBound && w.vy < 0) w.vy = Math.abs(w.vy) * 0.5 + 16;
        if (w.y >= maxBoundY && w.vy > 0) w.vy = -(Math.abs(w.vy) * 0.5 + 16);
      } else if (w.kind === 'mutant') {
        const sScale = w.sizeScale || 1;
        w.lungeTimer = Math.max(0, (w.lungeTimer || 0) - dt);
        w.telegraphTimer = Math.max(0, (w.telegraphTimer || 0) - dt);
        w.biteAnimTimer = Math.max(0, (w.biteAnimTimer || 0) - dt);
        w.postBitePauseTimer = Math.max(0, (w.postBitePauseTimer || 0) - dt);
        w.attackCooldown = Math.max(0, (w.attackCooldown || 0) - dt);

        const windupDuration = 0.3;
        const isBiting = w.biteAnimTimer > 0;
        const isPostBitePause = !isBiting && w.postBitePauseTimer > 0;
        const isWindup = !isBiting && !isPostBitePause && w.telegraphTimer > 0;

        if (isBiting) {
          const biteProgress = clamp(1 - w.biteAnimTimer / 0.24, 0, 1);
          w.biteSnap =
            biteProgress < 0.7
              ? 1 - (biteProgress / 0.7) * 0.15
              : Math.max(0, 1 - ((biteProgress - 0.7) / 0.3) * 1.4);
          if (w.biteAnimTimer <= dt * 1.05 && w.postBitePauseTimer <= 0) {
            w.vx *= 0.72;
            w.vy *= 0.72;
            w.postBitePauseTimer = 0.68;
            w.attackCooldown = 0.52;
            w.lungeTimer = 0;
          }
        } else {
          w.biteSnap += (0 - w.biteSnap) * Math.min(1, dt * 12);
        }

        const speedFactor = isPostBitePause ? 8.5 : isBiting ? 31.0 : w.alert ? 22.0 : 10.2;
        w.tailPhase += dt * speedFactor;
        w.spinePhase += dt * (speedFactor * 0.68);
        w.lurePhase = (w.lurePhase || 0) + dt * (w.alert ? 5.6 : 2.2);

        const distToPlayer = Math.hypot(this.diver.x - w.x, this.diver.y - w.y);
        const distFromHome = Math.hypot(w.x - w.homeX, w.y - w.homeY);
        const territoryRadius = w.territoryRadius || 370;
        const playerBiome = getBiomeAt(this.diver.x, this.diver.y);
        const fishBiome = getBiomeAt(w.x, w.y);
        const homeBiome = getBiomeAt(w.homeX, w.homeY);
        const playerInCoral = playerBiome.id === 'coral';
        const playerInDeep = playerBiome.id === 'deep';
        const playerInTerritory = Math.hypot(this.diver.x - w.homeX, this.diver.y - w.homeY) <= territoryRadius;
        const mutantVisionRange = 390;

        const canEngageInTerritory =
          !this.gameEnded &&
          !playerInCoral &&
          playerInDeep &&
          homeBiome.id === 'deep' &&
          ((w.alert && (isBiting || isPostBitePause || isWindup)) ||
            (playerInTerritory &&
              fishBiome.id === 'deep' &&
              distToPlayer <= mutantVisionRange &&
              distFromHome <= territoryRadius + 65));

        w.sawPlayer = Boolean(canEngageInTerritory);
        if (w.sawPlayer) {
          w.targetPreyId = null;
        }

        let chasingPreyDist = Infinity;

        if (canEngageInTerritory) {
          w.alert = true;
          const chaseAngle = Math.atan2(this.diver.y - w.y, this.diver.x - w.x);
          const prevAngle = typeof w.prevChaseAngle === 'number' ? w.prevChaseAngle : chaseAngle;
          const chaseAngleDelta = Math.abs(normalizeAngle(chaseAngle - prevAngle));
          const facingAlign = Math.cos(normalizeAngle(chaseAngle - w.facingAngle));
          w.prevChaseAngle = chaseAngle;

          const playerLikelyEvading =
            distToPlayer > 68 &&
            (chaseAngleDelta > dt * 1.65 ||
              facingAlign < 0.72 ||
              (distToPlayer < 135 && facingAlign < 0.85));

          if (playerLikelyEvading) {
            w.straightChaseTimer = 0;
          } else {
            w.straightChaseTimer = (w.straightChaseTimer || 0) + dt;
          }

          if (isPostBitePause) {
            const pauseDrag = Math.pow(0.75, dt * 10);
            w.vx *= pauseDrag;
            w.vy *= pauseDrag;
          } else if (isBiting) {
            const biteAimAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(chaseAngle - w.facingAngle) * Math.min(1, dt * 10.5)
            );
            w.facingAngle = biteAimAngle;
            const quickSnapThrust = 710;
            w.vx += Math.cos(biteAimAngle) * quickSnapThrust * dt;
            w.vy += Math.sin(biteAimAngle) * quickSnapThrust * dt;
          } else if (isWindup) {
            // 衝刺前約 0.3 秒蓄力瞄準與張顎
            w.vx *= Math.pow(0.42, dt);
            w.vy *= Math.pow(0.42, dt);
            w.facingAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(chaseAngle - w.facingAngle) * Math.min(1, dt * 15)
            );
            if (w.telegraphTimer <= dt * 1.05) {
              w.telegraphTimer = 0;
              w.biteAnimTimer = 0.24;
              w.lungeTimer = 0.24;
              w.vx = Math.cos(w.facingAngle) * 335;
              w.vy = Math.sin(w.facingAngle) * 335;
            }
          } else {
            const strikeEngageDist = 128;
            const minStraightChaseTime = 0.16;
            const isPointBlank = distToPlayer <= w.radius + this.diver.radius + 26 && w.attackCooldown <= 0;
            const canQuickBite =
              isPointBlank ||
              (!playerLikelyEvading &&
                (w.straightChaseTimer || 0) >= minStraightChaseTime &&
                distToPlayer <= strikeEngageDist &&
                w.attackCooldown <= 0 &&
                facingAlign > 0.68);

            if (canQuickBite) {
              w.telegraphTimer = windupDuration;
              w.straightChaseTimer = 0;
            }
            const turnBoost = playerLikelyEvading ? 1.28 : 1.08;
            const thrust = 465 * turnBoost;
            w.vx += Math.cos(chaseAngle) * thrust * dt;
            w.vy += Math.sin(chaseAngle) * thrust * dt;

            const moveAngle = Math.hypot(w.vx, w.vy) > 12 ? Math.atan2(w.vy, w.vx) : chaseAngle;
            const desiredTurnAngle = normalizeAngle(
              chaseAngle + normalizeAngle(moveAngle - chaseAngle) * (playerLikelyEvading ? 0.35 : 0.65)
            );
            const chaseTurnRate = playerLikelyEvading ? 11.0 : 8.2;
            w.facingAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(desiredTurnAngle - w.facingAngle) * Math.min(1, dt * chaseTurnRate)
            );
          }
        } else {
          w.alert = false;
          w.telegraphTimer = 0;
          w.straightChaseTimer = 0;
          const mutantQuota = 20;
          const eatenCount = w.preyEatenThisMinute || 0;
          const preyInfo =
            eatenCount < mutantQuota && distFromHome <= territoryRadius + 40
              ? acquireOrChaseMinnow(w, 300)
              : null;

          if (preyInfo) {
            const prey = preyInfo.fish;
            chasingPreyDist = preyInfo.dist;
            const toPreyAngle = Math.atan2(prey.y - w.y, prey.x - w.x);
            w.facingAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(toPreyAngle - w.facingAngle) * Math.min(1, dt * 11.5)
            );
            w.vx += Math.cos(toPreyAngle) * 380 * dt;
            w.vy += Math.sin(toPreyAngle) * 380 * dt;

            if (preyInfo.dist <= w.radius + prey.radius + 12) {
              w.preyEatenThisMinute = eatenCount + 1;
              w.targetPreyId = null;
              w.biteAnimTimer = 0.16;
              this.spawnParticles(prey.x, prey.y, '#e2e8f0', 7, 75);
              const preyIdx = this.wildlife.indexOf(prey);
              if (preyIdx >= 0) {
                this.wildlife.splice(preyIdx, 1);
                if (preyIdx < wIdx) wIdx -= 1;
              }
            }
          } else {
            w.targetPreyId = null;
            const toHomeX = w.homeX - w.x;
            const toHomeY = w.homeY - w.y;
            const homeAngle = Math.atan2(toHomeY, toHomeX);
            const returnPull = distFromHome > 24 ? 115 : 35;
            const gentleSway = distFromHome > 45 ? Math.sin(w.spinePhase * 0.35) * 0.22 : 0;
            w.vx += Math.cos(homeAngle + gentleSway) * returnPull * dt;
            w.vy += Math.sin(homeAngle + gentleSway) * returnPull * dt;
            const patrolSpd = Math.hypot(w.vx, w.vy);
            if (patrolSpd > 8) {
              const patrolAng = Math.atan2(w.vy, w.vx);
              w.facingAngle = normalizeAngle(
                w.facingAngle + normalizeAngle(patrolAng - w.facingAngle) * Math.min(1, dt * 4.5)
              );
            }
          }
        }

        // 沒追擊時嘴巴閉上 (0)；追擊時張開；衝刺前 0.3 秒內逐步張到最大，衝刺期間越張越大再咬合
        let targetJaw = 0;
        let jawLerpSpeed = 9.5;
        if (isWindup) {
          const windupProgress = clamp(1 - w.telegraphTimer / windupDuration, 0, 1);
          targetJaw = 0.68 + windupProgress * (1.52 - 0.68);
          jawLerpSpeed = 24;
        } else if (isBiting) {
          const biteProgress = clamp(1 - w.biteAnimTimer / 0.24, 0, 1);
          if (biteProgress < 0.72) {
            // 衝刺撲咬前半段嘴巴繼續張到極限 (1.52 -> 1.60)
            targetJaw = 1.52 + (biteProgress / 0.72) * 0.08;
            jawLerpSpeed = 32;
          } else {
            // 撲咬結束瞬間猛然咬合
            targetJaw = 0.06;
            jawLerpSpeed = 36;
          }
        } else if (isPostBitePause) {
          targetJaw = w.alert ? 0.42 + Math.sin(this.globalTime * 10) * 0.06 : 0;
          jawLerpSpeed = 12;
        } else if (w.alert) {
          const closeProximity = clamp(1 - Math.max(0, distToPlayer - 110) / 220, 0, 1);
          targetJaw = clamp(0.46 + closeProximity * 0.34 + Math.sin(w.tailPhase * 0.8) * 0.05, 0.42, 0.84);
          jawLerpSpeed = 12;
        } else if (Number.isFinite(chasingPreyDist)) {
          targetJaw = chasingPreyDist < 72 ? 1.18 : 0.56;
          jawLerpSpeed = 12;
        }
        w.jawOpen += (targetJaw - w.jawOpen) * Math.min(1, dt * jawLerpSpeed);

        const inertiaDrag = isPostBitePause
          ? Math.pow(0.75, dt * 10)
          : isBiting
            ? Math.pow(0.68, dt)
            : w.alert
              ? Math.pow(0.38, dt)
              : Math.pow(0.26, dt);
        w.vx *= inertiaDrag;
        w.vy *= inertiaDrag;

        const spd = Math.hypot(w.vx, w.vy);
        const maxSpd = isPostBitePause ? 385 : isBiting ? 385 : w.alert ? 335 : 92;
        if (spd > maxSpd) {
          w.vx = (w.vx / spd) * maxSpd;
          w.vy = (w.vy / spd) * maxSpd;
        }

        w.x += w.vx * dt;
        w.y += w.vy * dt;
        const highSpeedThreshold = 155;
        this.resolveRockCollisions(w, w.radius, (_rk, impactSpeed, nx, ny) => {
          if (w.alert && impactSpeed >= highSpeedThreshold) {
            const speedRatio = clamp((impactSpeed - highSpeedThreshold) / 140 + 0.55, 0.55, 1.35);
            const distToDiver = Math.hypot(this.diver.x - w.x, this.diver.y - w.y);
            const maxShakeDist = 880;
            const distFactor = clamp(1 - distToDiver / maxShakeDist, 0, 1);
            const shapedDistFactor = Math.pow(distFactor, 1.35);

            if (shapedDistFactor > 0.01) {
              const shakeAmp = 22 * shapedDistFactor * speedRatio;
              this.camera.shake = Math.max(this.camera.shake, shakeAmp);
              this.abyssAudio.playRockImpactSound(distFactor, speedRatio);
            }

            w.lungeTimer = 0;
            w.biteAnimTimer = 0;
            w.postBitePauseTimer = 0.65;
            w.vx = nx * (impactSpeed * 0.45);
            w.vy = ny * (impactSpeed * 0.45);
            this.spawnParticles(w.x - nx * w.radius, w.y - ny * w.radius, '#f3f4f6', 14, 145);
          }
        });

        if (!Array.isArray(w.spineTrail) || w.spineTrail.length === 0) {
          w.spineTrail = [];
          for (let i = 0; i < 12; i++) {
            w.spineTrail.push({
              x: w.x - Math.cos(w.facingAngle) * i * 7.5 * sScale,
              y: w.y - Math.sin(w.facingAngle) * i * 7.5 * sScale,
            });
          }
        } else {
          w.spineTrail[0].x = w.x;
          w.spineTrail[0].y = w.y;
          const segDist = 7.2 * sScale;
          const waveAmp = (w.alert ? 3.4 : 2.1) * sScale;
          for (let i = 1; i < w.spineTrail.length; i++) {
            const prev = w.spineTrail[i - 1];
            const curr = w.spineTrail[i];
            const dx = curr.x - prev.x;
            const dy = curr.y - prev.y;
            const len = Math.hypot(dx, dy) || 0.001;
            const dirX = dx / len;
            const dirY = dy / len;
            const perpX = -dirY;
            const perpY = dirX;
            const undulate = Math.sin(w.spinePhase - i * 0.65) * waveAmp;
            const targetX = prev.x + dirX * segDist + perpX * undulate * 0.25;
            const targetY = prev.y + dirY * segDist + perpY * undulate * 0.25;
            curr.x += (targetX - curr.x) * Math.min(1, dt * 18);
            curr.y += (targetY - curr.y) * Math.min(1, dt * 18);
          }
        }

        if (!this.gameEnded) {
          const hitReach = w.radius + this.diver.radius + 18;
          const mouthX = w.x + Math.cos(w.facingAngle) * (w.radius * 0.65);
          const mouthY = w.y + Math.sin(w.facingAngle) * (w.radius * 0.65);
          const distToMouth = Math.hypot(this.diver.x - mouthX, this.diver.y - mouthY);
          if (isBiting && (distToPlayer < hitReach || distToMouth < this.diver.radius + 24)) {
            this.damageDiver(15, w.x, w.y);
            w.biteAnimTimer = 0;
            w.postBitePauseTimer = 0.78;
            w.attackCooldown = 0.65;
          } else if (distToPlayer < w.radius + this.diver.radius - 2 && w.attackCooldown <= 0) {
            this.damageDiver(12, w.x, w.y);
            w.biteAnimTimer = 0;
            w.postBitePauseTimer = 0.72;
            w.attackCooldown = 0.75;
          }
        }
      } else if (w.kind === 'wormfish') {
        const sizeScale = w.sizeScale || 0.74;
        const speedFactor = w.speedFactor || clamp(1.42 - (sizeScale - 0.46) * 0.92, 0.84, 1.44);
        const staminaScale = w.staminaScale || clamp(0.42 + ((sizeScale - 0.46) / 0.56) * 0.96, 0.42, 1.38);
        const maxStamina = w.maxStamina || Math.max(35, Math.round(100 * staminaScale));
        w.maxStamina = maxStamina;

        w.wrigglePhase += dt * (w.hunting ? 16.0 * Math.sqrt(speedFactor) : 8.4 * Math.sqrt(speedFactor));
        w.wanderChangeTimer -= dt;

        if (w.exhaustedTimer > 0) {
          w.exhaustedTimer = Math.max(0, w.exhaustedTimer - dt);
          w.hunting = false;
          w.stamina = Math.min(maxStamina, w.stamina + (12 + 8 * staminaScale) * dt);
        }

        const dxP = this.diver.x - w.x;
        const dyP = this.diver.y - w.y;
        const distToPlayer = Math.hypot(dxP, dyP);
        const angleToPlayer = Math.atan2(dyP, dxP);
        const angleDiff = Math.abs(normalizeAngle(angleToPlayer - w.facingAngle));
        const playerBiome = getBiomeAt(this.diver.x, this.diver.y);
        const wormBiome = getBiomeAt(w.x, w.y);
        const playerInCoral = playerBiome.id === 'coral';

        if (playerInCoral && w.hunting) {
          w.hunting = false;
        }

        const wormVisionMultiplier = 1.5;
        const inPoorVision =
          !this.gameEnded &&
          !playerInCoral &&
          w.exhaustedTimer <= 0 &&
          (distToPlayer < 72 * wormVisionMultiplier ||
            (distToPlayer < 118 * wormVisionMultiplier && angleDiff < 0.38));

        w.sawPlayer = Boolean(inPoorVision || w.hunting);
        if (w.sawPlayer) {
          w.targetPreyId = null;
        }

        if (inPoorVision) {
          w.hunting = true;
        }

        let accelX = 0;
        let accelY = 0;
        let turnRate = 5.2;
        const isActivelyChasing = w.hunting && !playerInCoral && w.exhaustedTimer <= 0 && !this.gameEnded;

        if (isActivelyChasing) {
          const drainRate = 6.4 / Math.pow(staminaScale, 0.72);
          w.stamina = Math.max(0, w.stamina - drainRate * dt);
          const staminaRatio = w.stamina / Math.max(1, maxStamina);
          const chaseSpeed = (staminaRatio > 0.25 ? 235 : 182) * speedFactor;
          const desiredVx = Math.cos(angleToPlayer) * chaseSpeed;
          const desiredVy = Math.sin(angleToPlayer) * chaseSpeed;
          const accelForce = (w.exhaustedTimer > 0 ? 180 : 420) * speedFactor;
          const toDesiredX = desiredVx - w.vx;
          const toDesiredY = desiredVy - w.vy;
          const diffLen = Math.hypot(toDesiredX, toDesiredY) || 1;
          accelX = (toDesiredX / diffLen) * Math.min(accelForce, diffLen * 6.5);
          accelY = (toDesiredY / diffLen) * Math.min(accelForce, diffLen * 6.5);
          turnRate = 7.4 * (0.85 + speedFactor * 0.16);

          if (w.stamina <= 0) {
            if (Math.random() < 0.82) {
              w.hunting = false;
              w.exhaustedTimer = randRange(3.6, 5.8) * (1.22 - staminaScale * 0.25);
            } else {
              w.stamina = maxStamina * 0.2;
            }
          }
        } else {
          const wormQuota = 5;
          const wormEaten = w.preyEatenThisMinute || 0;
          const distFromWormHome = Math.hypot(w.x - (w.homeX ?? w.x), w.y - (w.homeY ?? w.y));
          const wormPrey =
            !w.sawPlayer && wormEaten < wormQuota && wormBiome.id === 'cavern' && distFromWormHome <= 360
              ? acquireOrChaseMinnow(w, 220)
              : null;

          if (wormPrey) {
            const prey = wormPrey.fish;
            const toPreyAngle = Math.atan2(prey.y - w.y, prey.x - w.x);
            w.wanderAngle = toPreyAngle;
            w.facingAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(toPreyAngle - w.facingAngle) * Math.min(1, dt * 9.5)
            );
            const eatChaseSpd = 185 * speedFactor;
            const desiredVx = Math.cos(toPreyAngle) * eatChaseSpd;
            const desiredVy = Math.sin(toPreyAngle) * eatChaseSpd;
            const toDesiredX = desiredVx - w.vx;
            const toDesiredY = desiredVy - w.vy;
            const diffLen = Math.hypot(toDesiredX, toDesiredY) || 1;
            accelX = (toDesiredX / diffLen) * Math.min(360 * speedFactor, diffLen * 6.2);
            accelY = (toDesiredY / diffLen) * Math.min(360 * speedFactor, diffLen * 6.2);
            turnRate = 8.0;

            if (wormPrey.dist <= w.radius + prey.radius + 9) {
              w.preyEatenThisMinute = wormEaten + 1;
              w.targetPreyId = null;
              this.spawnParticles(prey.x, prey.y, '#cbd5e1', 6, 65);
              const preyIdx = this.wildlife.indexOf(prey);
              if (preyIdx >= 0) {
                this.wildlife.splice(preyIdx, 1);
                if (preyIdx < wIdx) wIdx -= 1;
              }
            }
          } else {
            w.targetPreyId = null;
            const returnAnchorX = Number.isFinite(w.homeX) ? w.homeX : CAVERN_ANCHOR.x;
            const returnAnchorY = Number.isFinite(w.homeY) ? w.homeY : CAVERN_ANCHOR.y;
            if (wormBiome.id !== 'cavern') {
              const toCavernAngle = Math.atan2(returnAnchorY - w.y, returnAnchorX - w.x);
              w.wanderAngle = normalizeAngle(
                w.wanderAngle + normalizeAngle(toCavernAngle - w.wanderAngle) * Math.min(1, dt * 3.8)
              );
            } else if (w.wanderChangeTimer <= 0) {
              w.wanderChangeTimer = randRange(1.5, 3.2);
              const candAngle = normalizeAngle(w.wanderAngle + randRange(-1.15, 1.15));
              const lookAheadX = w.x + Math.cos(candAngle) * 140;
              const lookAheadY = w.y + Math.sin(candAngle) * 140;
              if (getBiomeAt(lookAheadX, lookAheadY).id === 'cavern') {
                w.wanderAngle = candAngle;
              } else {
                w.wanderAngle = Math.atan2(returnAnchorY - w.y, returnAnchorX - w.x);
              }
            }

            const wanderSpeed = (w.exhaustedTimer > 0 ? 52 : 92) * speedFactor;
            const wriggleOffset = Math.sin(w.wrigglePhase * 0.45) * 0.32;
            const desiredVx = Math.cos(w.wanderAngle + wriggleOffset) * wanderSpeed;
            const desiredVy = Math.sin(w.wanderAngle + wriggleOffset) * wanderSpeed;
            const accelForce = 210 * speedFactor;
            const toDesiredX = desiredVx - w.vx;
            const toDesiredY = desiredVy - w.vy;
            const diffLen = Math.hypot(toDesiredX, toDesiredY) || 1;
            accelX = (toDesiredX / diffLen) * Math.min(accelForce, diffLen * 4.5);
            accelY = (toDesiredY / diffLen) * Math.min(accelForce, diffLen * 4.5);

            if (wormBiome.id !== 'cavern') {
              const pullDx = returnAnchorX - w.x;
              const pullDy = returnAnchorY - w.y;
              const pullDist = Math.hypot(pullDx, pullDy) || 1;
              accelX += (pullDx / pullDist) * 260;
              accelY += (pullDy / pullDist) * 260;
            }
            turnRate = 4.4;
          }
        }

        // 魚蟲平常會主動避免靠近深淵巨魚與水母（對水母敏感度提升 50%）；但一旦發現並追擊玩家，便會無視恐懼繼續追殺
        let wormFleeingLeviathan = false;
        const wormSeesOrChasesPlayer = isActivelyChasing || Boolean(w.sawPlayer);
        for (const levi of leviathans) {
          const dxL = w.x - levi.x;
          const dyL = w.y - levi.y;
          const dLevi = Math.hypot(dxL, dyL);
          if (!wormSeesOrChasesPlayer) {
            const avoidRadius = levi.radius + 540;
            if (dLevi > 0.001 && dLevi < avoidRadius) {
              const panic = Math.pow((avoidRadius - dLevi) / avoidRadius, 0.85);
              const awayAng = Math.atan2(dyL, dxL);
              accelX += (dxL / dLevi) * (290 + 520 * panic);
              accelY += (dyL / dLevi) * (290 + 520 * panic);
              w.wanderAngle = awayAng;
              turnRate = Math.max(turnRate, 8.8);
              if (dLevi < levi.radius + 360) {
                wormFleeingLeviathan = true;
                w.targetPreyId = null;
              }
            }
          } else if (dLevi > 0.001 && dLevi < levi.radius + w.radius + 8) {
            // 追擊玩家時只避免與巨魚本體重疊，不會取消追殺或逃走
            accelX += (dxL / dLevi) * 220;
            accelY += (dyL / dLevi) * 220;
          }
        }

        for (const entity of this.wildlife) {
          if (!entity || entity.kind !== 'jellyfish') continue;
          const dxJ = w.x - entity.x;
          const dyJ = w.y - entity.y;
          const dJelly = Math.hypot(dxJ, dyJ);
          // 對水母的敏感度提升 50%（避開半徑從 140 擴大至 210）
          const jellyAvoidRadius = 210;
          if (dJelly > 0.001 && dJelly < jellyAvoidRadius) {
            const panicJ = Math.pow((jellyAvoidRadius - dJelly) / jellyAvoidRadius, 0.85);
            accelX += (dxJ / dJelly) * 310 * panicJ;
            accelY += (dyJ / dJelly) * 310 * panicJ;
            turnRate = Math.max(turnRate, 7.5);
          }
        }

        for (const rk of this.rocks) {
          const toRockX = rk.x - w.x;
          const toRockY = rk.y - w.y;
          const dRock = Math.hypot(toRockX, toRockY);
          const avoidRadius = rk.radius + w.radius + 54;
          if (dRock > 0.001 && dRock < avoidRadius) {
            const weight = (avoidRadius - dRock) / avoidRadius;
            accelX -= (toRockX / dRock) * 280 * weight;
            accelY -= (toRockY / dRock) * 280 * weight;
          }
        }

        const margin = 120;
        if (w.x < margin) accelX += (margin - w.x) * 2.4;
        if (w.x > WORLD.width - margin) accelX -= (w.x - (WORLD.width - margin)) * 2.4;
        if (w.y < margin) accelY += (margin - w.y) * 2.4;
        if (w.y > WORLD.height - margin) accelY -= (w.y - (WORLD.height - margin)) * 2.4;

        w.vx += accelX * dt;
        w.vy += accelY * dt;

        const wormDrag = Math.pow(0.42, dt);
        w.vx *= wormDrag;
        w.vy *= wormDrag;

        const spd = Math.hypot(w.vx, w.vy);
        const capSpd = (wormFleeingLeviathan ? 275 : w.hunting ? 255 : 118) * speedFactor;
        if (spd > capSpd) {
          w.vx = (w.vx / spd) * capSpd;
          w.vy = (w.vy / spd) * capSpd;
        }

        w.x += w.vx * dt;
        w.y += w.vy * dt;
        this.resolveRockCollisions(w, w.radius);

        if (spd > 6) {
          const velAngle = Math.atan2(w.vy, w.vx);
          w.facingAngle = normalizeAngle(
            w.facingAngle + normalizeAngle(velAngle - w.facingAngle) * Math.min(1, dt * turnRate)
          );
          w.wanderAngle = w.facingAngle;
        }

        if (!Array.isArray(w.trail) || w.trail.length === 0) {
          w.trail = [];
          for (let i = 0; i < 16; i++) w.trail.push({ x: w.x, y: w.y });
        } else {
          w.trail[0].x = w.x;
          w.trail[0].y = w.y;
          const segSpacing = 9.0 * sizeScale;
          const wriggleAmp = (w.hunting ? 3.1 : 3.4) * sizeScale;

          let prevDirX = Math.cos(w.facingAngle);
          let prevDirY = Math.sin(w.facingAngle);

          for (let i = 1; i < w.trail.length; i++) {
            const prev = w.trail[i - 1];
            const curr = w.trail[i];
            const wave =
              Math.sin(w.wrigglePhase - i * 0.65) * wriggleAmp * (0.45 + (i / w.trail.length) * 0.65);

            const segDx = curr.x - prev.x;
            const segDy = curr.y - prev.y;
            const segDist = Math.hypot(segDx, segDy);
            let backX = -prevDirX;
            let backY = -prevDirY;
            if (segDist > 0.001) {
              const rawBackX = segDx / segDist;
              const rawBackY = segDy / segDist;
              backX = backX * 0.55 + rawBackX * 0.45;
              backY = backY * 0.55 + rawBackY * 0.45;
              const bLen = Math.hypot(backX, backY) || 1;
              backX /= bLen;
              backY /= bLen;
            }

            const normalX = -backY;
            const normalY = backX;
            const targetX = prev.x + backX * segSpacing + normalX * wave * 0.35;
            const targetY = prev.y + backY * segSpacing + normalY * wave * 0.35;

            const dx = targetX - curr.x;
            const dy = targetY - curr.y;
            curr.x += dx * Math.min(1, dt * 22);
            curr.y += dy * Math.min(1, dt * 22);

            const finalDx = curr.x - prev.x;
            const finalDy = curr.y - prev.y;
            const finalDist = Math.hypot(finalDx, finalDy) || 0.001;
            const minSegDist = segSpacing * 0.85;
            const maxSegDist = segSpacing * 1.08;
            if (finalDist > maxSegDist) {
              curr.x = prev.x + (finalDx / finalDist) * maxSegDist;
              curr.y = prev.y + (finalDy / finalDist) * maxSegDist;
            } else if (finalDist < minSegDist) {
              curr.x = prev.x + (finalDx / finalDist) * minSegDist;
              curr.y = prev.y + (finalDy / finalDist) * minSegDist;
            }

            const actualDx = prev.x - curr.x;
            const actualDy = prev.y - curr.y;
            const actualLen = Math.hypot(actualDx, actualDy) || 1;
            prevDirX = actualDx / actualLen;
            prevDirY = actualDy / actualLen;
          }
        }

        if (!this.gameEnded && distToPlayer < w.radius + this.diver.radius - 1) {
          this.damageDiver(12, w.x, w.y);
        }
      } else if (w.kind === 'abyssleviathan') {
        const sScale = w.sizeScale || 2.45;
        w.surgeCooldown = Math.max(0, (w.surgeCooldown || 0) - dt);
        w.surgeTimer = Math.max(0, (w.surgeTimer || 0) - dt);
        w.attackCooldown = Math.max(0, (w.attackCooldown || 0) - dt);
        w.ambushState = w.ambushState || 'dormant';
        w.ambushTimer = Number.isFinite(w.ambushTimer) ? w.ambushTimer : 0;

        const detectRange = 640;
        const disengageRange = 940;
        const dxP = this.diver.x - w.x;
        const dyP = this.diver.y - w.y;
        const distToPlayer = Math.hypot(dxP, dyP);
        const angleToPlayer = Math.atan2(dyP, dxP);
        const facingAlign = Math.cos(normalizeAngle(angleToPlayer - w.facingAngle));

        const playerInDeepestCavern =
          (this.diver.x >= 4928 && this.diver.y >= WORLD.height * 0.52) ||
          Math.hypot(this.diver.x - CAVERN_DEEPEST_ANCHOR.x, this.diver.y - CAVERN_DEEPEST_ANCHOR.y) <=
            CAVERN_DEEPEST_ANCHOR.leashRadius + 120;
        const fishDistFromDeepest = Math.hypot(
          w.x - CAVERN_DEEPEST_ANCHOR.x,
          w.y - CAVERN_DEEPEST_ANCHOR.y
        );

        let ax = 0;
        let ay = 0;
        let turnRate = 1.25;
        let maxSpd = 34;
        let targetMaw = 0.1;

        if (w.ambushState === 'dormant') {
          w.chasing = false;
          w.tailPhase += dt * 2.1;
          targetMaw = 0.08 + Math.sin(this.globalTime * 1.1) * 0.03;

          // 平時會在整個最深處領地內極為緩慢地巡游潛行
          w.wanderTimer -= dt;
          if (w.wanderTimer <= 0) {
            w.wanderTimer = randRange(4.5, 8.0);
            const toCenterAngle = Math.atan2(CAVERN_DEEPEST_ANCHOR.y - w.y, CAVERN_DEEPEST_ANCHOR.x - w.x);
            const bias =
              fishDistFromDeepest > CAVERN_DEEPEST_ANCHOR.patrolRadius * 0.82
                ? normalizeAngle(toCenterAngle - w.wanderAngle) * 0.7
                : randRange(-0.75, 0.75);
            w.wanderAngle = normalizeAngle(w.wanderAngle + bias);
          }

          if (fishDistFromDeepest > CAVERN_DEEPEST_ANCHOR.patrolRadius * 0.88) {
            const pullAng = Math.atan2(CAVERN_DEEPEST_ANCHOR.y - w.y, CAVERN_DEEPEST_ANCHOR.x - w.x);
            w.wanderAngle = normalizeAngle(
              w.wanderAngle + normalizeAngle(pullAng - w.wanderAngle) * Math.min(1, dt * 1.4)
            );
          }

          ax += Math.cos(w.wanderAngle) * 62;
          ay += Math.sin(w.wanderAngle) * 62;
          maxSpd = 34;
          turnRate = 1.2;
          w.facingAngle = normalizeAngle(
            w.facingAngle + normalizeAngle(w.wanderAngle - w.facingAngle) * Math.min(1, dt * turnRate)
          );

          if (
            !this.gameEnded &&
            playerInDeepestCavern &&
            distToPlayer <= detectRange &&
            fishDistFromDeepest <= CAVERN_DEEPEST_ANCHOR.leashRadius
          ) {
            w.ambushState = 'stalking';
            w.ambushTimer = 0;
            w.chasing = true;
          }
        } else if (w.ambushState === 'stalking') {
          if (
            this.gameEnded ||
            !playerInDeepestCavern ||
            distToPlayer > disengageRange ||
            fishDistFromDeepest > CAVERN_DEEPEST_ANCHOR.leashRadius + 100
          ) {
            w.ambushState = 'dormant';
            w.ambushTimer = 0;
            w.chasing = false;
          } else {
            w.chasing = true;
            w.ambushTimer += dt;
            w.tailPhase += dt * 4.4;

            // 慢慢伏擊時聰明偵測前方岩石並沿切線繞道逼近，不會直接撞碎地形
            const toPlayerX = distToPlayer > 0.001 ? dxP / distToPlayer : Math.cos(w.facingAngle);
            const toPlayerY = distToPlayer > 0.001 ? dyP / distToPlayer : Math.sin(w.facingAngle);
            let detourX = toPlayerX;
            let detourY = toPlayerY;

            for (const rk of this.rocks) {
              const toRockX = rk.x - w.x;
              const toRockY = rk.y - w.y;
              const dRock = Math.hypot(toRockX, toRockY);
              const avoidRadius = rk.radius + w.radius + 145;
              if (dRock > 0.001 && dRock < avoidRadius) {
                const rx = toRockX / dRock;
                const ry = toRockY / dRock;
                const forwardDot = rx * toPlayerX + ry * toPlayerY;
                if (forwardDot > -0.25 || dRock < rk.radius + w.radius + 55) {
                  const proximity = (avoidRadius - dRock) / avoidRadius;
                  const tanAx = -ry;
                  const tanAy = rx;
                  const sideSign = tanAx * toPlayerX + tanAy * toPlayerY >= 0 ? 1 : -1;
                  detourX += (-rx * 0.9 + tanAx * sideSign * 1.65) * proximity * 2.2;
                  detourY += (-ry * 0.9 + tanAy * sideSign * 1.65) * proximity * 2.2;
                }
              }
            }

            const stalkDirAngle = Math.atan2(detourY, detourX);
            turnRate = 3.1;
            w.facingAngle = normalizeAngle(
              w.facingAngle + normalizeAngle(stalkDirAngle - w.facingAngle) * Math.min(1, dt * turnRate)
            );

            const stalkSpeed = distToPlayer > 360 ? 118 : 86;
            const stalkThrust = distToPlayer > 360 ? 245 : 185;
            ax += Math.cos(w.facingAngle) * stalkThrust;
            ay += Math.sin(w.facingAngle) * stalkThrust;
            maxSpd = stalkSpeed;

            const closeProgress = clamp(1 - Math.max(0, distToPlayer - 140) / 420, 0, 1);
            targetMaw = 0.24 + closeProgress * 0.44 + Math.sin(w.tailPhase * 0.7) * 0.04;

            // 判斷是否迎來一口吞下的最佳時機（距離、口腔正對角度與潛伏耐心）
            const lockedIdealShot = distToPlayer <= 285 && facingAlign >= 0.88 && w.ambushTimer >= 0.85;
            const closeAmbushSnap = distToPlayer <= 190 && facingAlign >= 0.78 && w.ambushTimer >= 0.45;
            const patientCommit = distToPlayer <= 320 && facingAlign >= 0.72 && w.ambushTimer >= 3.0;
            const bumpedJaws = distToPlayer <= w.radius + this.diver.radius + 14 && facingAlign >= 0.58;

            if (lockedIdealShot || closeAmbushSnap || patientCommit || bumpedJaws) {
              w.ambushState = 'windup';
              w.ambushTimer = bumpedJaws ? 0.16 : 0.34;
              w.surgeTimer = w.ambushTimer;
            }
          }
        } else if (w.ambushState === 'windup') {
          // 伏擊蓄力：略微停頓鎖定獵物方位並將巨口張開準備吞噬
          w.chasing = true;
          w.ambushTimer = Math.max(0, w.ambushTimer - dt);
          w.tailPhase += dt * 12.5;
          turnRate = 8.8;
          w.facingAngle = normalizeAngle(
            w.facingAngle + normalizeAngle(angleToPlayer - w.facingAngle) * Math.min(1, dt * turnRate)
          );
          w.vx *= Math.pow(0.18, dt);
          w.vy *= Math.pow(0.18, dt);
          maxSpd = 65;
          targetMaw = 1.32;

          // 張開大嘴時產生微弱水流吸力
          if (!this.gameEnded && distToPlayer < 250 && facingAlign > 0.55) {
            const suctionPull = (1 - distToPlayer / 250) * 155;
            this.diver.vx -= Math.cos(angleToPlayer) * suctionPull * dt;
            this.diver.vy -= Math.sin(angleToPlayer) * suctionPull * dt;
          }

          if (w.ambushTimer <= 0) {
            w.ambushState = 'swallow';
            w.ambushTimer = 0.44;
            w.surgeTimer = 0.44;
            // 衝刺速度提升 50% (485 -> 730)
            w.vx = Math.cos(w.facingAngle) * 730;
            w.vy = Math.sin(w.facingAngle) * 730;
          }
        } else if (w.ambushState === 'swallow') {
          // 猛然暴起高速突進（速度提升 50%），一口吞下獵物
          w.chasing = true;
          w.ambushTimer = Math.max(0, w.ambushTimer - dt);
          w.tailPhase += dt * 24;
          turnRate = 4.6;
          w.facingAngle = normalizeAngle(
            w.facingAngle + normalizeAngle(angleToPlayer - w.facingAngle) * Math.min(1, dt * turnRate)
          );
          ax += Math.cos(w.facingAngle) * 1620;
          ay += Math.sin(w.facingAngle) * 1620;
          maxSpd = 780;
          targetMaw = 1.42;

          const mouthX = w.x + Math.cos(w.facingAngle) * (w.radius * 0.45);
          const mouthY = w.y + Math.sin(w.facingAngle) * (w.radius * 0.45);
          const distToMouth = Math.hypot(this.diver.x - mouthX, this.diver.y - mouthY);

          if (!this.gameEnded && distToMouth < 225 && facingAlign > 0.45) {
            const gulpSuction = (1 - distToMouth / 225) * 280;
            const toMouthAng = Math.atan2(mouthY - this.diver.y, mouthX - this.diver.x);
            this.diver.vx += Math.cos(toMouthAng) * gulpSuction * dt;
            this.diver.vy += Math.sin(toMouthAng) * gulpSuction * dt;
          }

          if (
            !this.gameEnded &&
            !this.isSwallowDying &&
            (distToMouth <= w.radius * 0.74 + this.diver.radius ||
              distToPlayer <= w.radius + this.diver.radius + 8)
          ) {
            // 判定進入深淵巨口：先維持張口 -> 播放閉嘴吞噬演出 -> 畫面漸黑再顯示 DEAD
            this.isSwallowDying = true;
            this.swallowDeathTimer = 0;
            this.swallowFadeAlpha = 0;
            this.swallowLeviathan = w;
            this.swallowFocusPoint = { x: mouthX, y: mouthY };

            this.diver.hp = 0;
            this.diver.vx = 0;
            this.diver.vy = 0;
            this.diver.x = mouthX;
            this.diver.y = mouthY;

            w.vx *= 0.35;
            w.vy *= 0.35;
            w.ambushState = 'recover';
            w.ambushTimer = 2.6;
            w.surgeTimer = 0;
            w.chasing = false;
            this.abyssAudio.playHitSound();
            this.abyssAudio.playBiteSound(true);
            this.camera.shake = 22;
            this.spawnParticles(mouthX, mouthY, '#e5e7eb', 28, 210);
          } else if (w.ambushTimer <= 0) {
            w.ambushState = 'recover';
            w.ambushTimer = 1.65;
            w.surgeTimer = 0;
          }
        } else {
          // 'recover'：吞噬撲空或吞下獵物閉嘴、受脈衝震懾後的平息回穩期
          const isSwallowClosing = this.isSwallowDying && w === this.swallowLeviathan;
          w.chasing = false;
          w.ambushTimer = Math.max(0, w.ambushTimer - dt);
          w.tailPhase += dt * (isSwallowClosing ? 3.8 : 2.8);
          maxSpd = isSwallowClosing ? 26 : 48;
          targetMaw = isSwallowClosing ? 0.02 : 0.14;

          if (w.ambushTimer <= 0 && !this.isSwallowDying) {
            if (
              !this.gameEnded &&
              playerInDeepestCavern &&
              distToPlayer <= detectRange &&
              fishDistFromDeepest <= CAVERN_DEEPEST_ANCHOR.leashRadius
            ) {
              w.ambushState = 'stalking';
              w.ambushTimer = 0;
              w.chasing = true;
            } else {
              w.ambushState = 'dormant';
              w.ambushTimer = 0;
            }
          }
        }

        // 平時巡游與回穩期平滑繞開礁石；慢慢伏擊由上方智慧切線繞行；僅暴起衝刺吞噬時直接撞碎岩石
        if (w.ambushState === 'dormant' || w.ambushState === 'recover') {
          for (const rk of this.rocks) {
            const toRockX = rk.x - w.x;
            const toRockY = rk.y - w.y;
            const dRock = Math.hypot(toRockX, toRockY);
            const avoidRadius = rk.radius + w.radius + 68;
            if (dRock > 0.001 && dRock < avoidRadius) {
              const weight = (avoidRadius - dRock) / avoidRadius;
              const pushForce = w.ambushState === 'dormant' ? 120 : 240;
              ax -= (toRockX / dRock) * pushForce * weight;
              ay -= (toRockY / dRock) * pushForce * weight;
              if (w.ambushState === 'dormant') {
                w.wanderAngle = normalizeAngle(Math.atan2(-toRockY, -toRockX));
              }
            }
          }
        }

        w.vx += ax * dt;
        w.vy += ay * dt;

        const drag =
          w.ambushState === 'dormant'
            ? Math.pow(0.18, dt)
            : w.ambushState === 'swallow'
              ? Math.pow(0.72, dt)
              : Math.pow(0.28, dt);
        w.vx *= drag;
        w.vy *= drag;

        const spd = Math.hypot(w.vx, w.vy);
        if (spd > maxSpd) {
          w.vx = (w.vx / spd) * maxSpd;
          w.vy = (w.vy / spd) * maxSpd;
        }

        w.x += w.vx * dt;
        w.y += w.vy * dt;

        const isLeviBurstAttack = w.ambushState === 'windup' || w.ambushState === 'swallow';
        if (isLeviBurstAttack) {
          const hitRocks: RockNode[] = [];
          for (const rk of this.rocks) {
            const dRock = Math.hypot(w.x - rk.x, w.y - rk.y);
            if (dRock < w.radius + rk.radius * 0.92) {
              hitRocks.push(rk);
            }
          }
          if (hitRocks.length > 0) {
            for (const rk of hitRocks) {
              this.shatterRockNode(rk);
            }
            w.vx *= 0.9;
            w.vy *= 0.9;
          }
          w.x = clamp(w.x, w.radius + 24, WORLD.width - w.radius - 24);
          w.y = clamp(w.y, w.radius + 24, WORLD.height - w.radius - 24);
        } else {
          this.resolveRockCollisions(w, w.radius);
        }

        const bounded = clampToDeepestCavern(
          w.x,
          w.y,
          w.chasing ? CAVERN_DEEPEST_ANCHOR.leashRadius : CAVERN_DEEPEST_ANCHOR.patrolRadius
        );
        if (Math.abs(bounded.x - w.x) > 0.01 || Math.abs(bounded.y - w.y) > 0.01) {
          w.x = bounded.x;
          w.y = bounded.y;
          const backAng = Math.atan2(CAVERN_DEEPEST_ANCHOR.y - w.y, CAVERN_DEEPEST_ANCHOR.x - w.x);
          w.vx = Math.cos(backAng) * Math.min(spd, 90);
          w.vy = Math.sin(backAng) * Math.min(spd, 90);
        }

        const isSwallowClosing = this.isSwallowDying && w === this.swallowLeviathan;
        const mawLerp = isSwallowClosing
          ? 7.2
          : w.ambushState === 'windup' || w.ambushState === 'swallow'
            ? 16
            : 6.5;
        w.mawOpen += (targetMaw - w.mawOpen) * Math.min(1, dt * mawLerp);

        if (!Array.isArray(w.spineTrail) || w.spineTrail.length === 0) {
          w.spineTrail = [];
          for (let i = 0; i < 14; i++) {
            w.spineTrail.push({
              x: w.x - Math.cos(w.facingAngle) * i * 17.5 * sScale,
              y: w.y - Math.sin(w.facingAngle) * i * 17.5 * sScale,
            });
          }
        } else {
          w.spineTrail[0].x = w.x;
          w.spineTrail[0].y = w.y;
          const segSpacing = 17.5 * sScale;
          const waveAmpScale = w.ambushState === 'dormant' ? 1.8 : w.ambushState === 'swallow' ? 6.4 : 3.8;
          for (let i = 1; i < w.spineTrail.length; i++) {
            const prev = w.spineTrail[i - 1];
            const curr = w.spineTrail[i];
            const dx = curr.x - prev.x;
            const dy = curr.y - prev.y;
            const dist = Math.hypot(dx, dy) || 0.001;
            const nx = dx / dist;
            const ny = dy / dist;
            const perpX = -ny;
            const perpY = nx;
            const wave = Math.sin(w.tailPhase * 0.62 - i * 0.5) * waveAmpScale * sScale;
            const tx = prev.x + nx * segSpacing + perpX * wave * 0.2;
            const ty = prev.y + ny * segSpacing + perpY * wave * 0.2;
            curr.x += (tx - curr.x) * Math.min(1, dt * 16);
            curr.y += (ty - curr.y) * Math.min(1, dt * 16);
          }
        }
      } else if (w.kind === 'minnow') {
        const sScale = w.sizeScale || 0.5;
        w.swimPhase += dt * (w.swimFreq || 11.5);
        w.turnTimer -= dt;
        w.schoolTimer = (w.schoolTimer ?? randRange(6, 15)) - dt;
        if (w.schoolTimer <= 0) {
          const joinSchool = Math.random() < 0.3;
          w.schoolActive = joinSchool;
          w.schoolTimer = joinSchool ? randRange(12, 20) : randRange(10, 22);
        }

        let steerX = 0;
        let steerY = 0;

        // 邊界偵測與平滑內轉：避免小魚一直沿地圖邊界磨蹭
        const edgePad = 240;
        let edgePushX = 0;
        let edgePushY = 0;
        if (w.x < edgePad) edgePushX = (edgePad - w.x) / edgePad;
        else if (w.x > WORLD.width - edgePad) edgePushX = -(w.x - (WORLD.width - edgePad)) / edgePad;
        if (w.y < edgePad) edgePushY = (edgePad - w.y) / edgePad;
        else if (w.y > WORLD.height - edgePad) edgePushY = -(w.y - (WORLD.height - edgePad)) / edgePad;

        const nearBorder = Math.abs(edgePushX) > 0.01 || Math.abs(edgePushY) > 0.01;
        if (nearBorder) {
          const inwardAngle = Math.atan2(edgePushY, edgePushX);
          const edgeStrength = clamp(Math.hypot(edgePushX, edgePushY), 0.15, 1.35);
          w.wanderAngle = normalizeAngle(
            w.wanderAngle + normalizeAngle(inwardAngle - w.wanderAngle) * Math.min(1, dt * (3.6 + edgeStrength * 3.8))
          );
          w.turnTimer = Math.max(w.turnTimer, 0.75);
          steerX += edgePushX * 265;
          steerY += edgePushY * 265;
        } else if (w.turnTimer <= 0) {
          w.turnTimer = randRange(1.0, 2.6);
          let candidateAngle = normalizeAngle(w.wanderAngle + randRange(-0.88, 0.88));
          const lookX = w.x + Math.cos(candidateAngle) * 260;
          const lookY = w.y + Math.sin(candidateAngle) * 260;
          if (lookX < 180 || lookX > WORLD.width - 180 || lookY < 180 || lookY > WORLD.height - 180) {
            const toSafeX = clamp(w.x, 420, WORLD.width - 420) - w.x;
            const toSafeY = clamp(w.y, 420, WORLD.height - 420) - w.y;
            if (Math.hypot(toSafeX, toSafeY) > 1) {
              candidateAngle = normalizeAngle(Math.atan2(toSafeY, toSafeX) + randRange(-0.45, 0.45));
            }
          }
          w.wanderAngle = candidateAngle;
        }

        const desiredSpd = (w.schoolActive ? 74 : 70) * (1.16 - sScale * 0.32);
        steerX += Math.cos(w.wanderAngle) * desiredSpd;
        steerY += Math.sin(w.wanderAngle) * desiredSpd;

        const dxP = w.x - this.diver.x;
        const dyP = w.y - this.diver.y;
        const distP = Math.hypot(dxP, dyP);
        const fleeRadius = 92;
        if (distP > 0.001 && distP < fleeRadius) {
          const fleeFactor = Math.pow((fleeRadius - distP) / fleeRadius, 1.35);
          steerX += (dxP / distP) * 195 * fleeFactor;
          steerY += (dyP / distP) * 195 * fleeFactor;
          w.wanderAngle = Math.atan2(dyP, dxP);
        }

        // 一般魚不敢靠近深淵巨魚，進入周圍海域會受驚四散逃離
        let minnowFleeingLeviathan = false;
        for (const levi of leviathans) {
          const dxL = w.x - levi.x;
          const dyL = w.y - levi.y;
          const distL = Math.hypot(dxL, dyL);
          const scareRadius = levi.radius + 340;
          if (distL > 0.001 && distL < scareRadius) {
            minnowFleeingLeviathan = true;
            const scareFactor = Math.pow((scareRadius - distL) / scareRadius, 0.95);
            steerX += (dxL / distL) * (240 + 420 * scareFactor);
            steerY += (dyL / distL) * (240 + 420 * scareFactor);
            w.wanderAngle = Math.atan2(dyL, dxL);
          }
        }

        // 小魚成群行為（約 10~20 隻群游，超過 20 隻則自動分散避免過度聚集成超大群）
        if (!minnowFleeingLeviathan && distP >= fleeRadius) {
          const gx = Math.floor(w.x / MINNOW_CELL);
          const gy = Math.floor(w.y / MINNOW_CELL);
          let sumX = 0;
          let sumY = 0;
          let sumCos = 0;
          let sumSin = 0;
          let neighborCount = 0;
          let sepX = 0;
          let sepY = 0;

          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              const bucket = minnowGrid.get(`${gx + ox},${gy + oy}`);
              if (!bucket) continue;
              for (const other of bucket) {
                if (other.id === w.id) continue;
                const dxM = other.x - w.x;
                const dyM = other.y - w.y;
                const dM = Math.hypot(dxM, dyM);
                if (dM <= 0.001) continue;
                if (dM < 22) {
                  const sepPush = (22 - dM) / 22;
                  sepX -= (dxM / dM) * 95 * sepPush;
                  sepY -= (dyM / dM) * 95 * sepPush;
                }
                if (w.schoolActive && dM < 185) {
                  sumX += other.x;
                  sumY += other.y;
                  sumCos += Math.cos(other.facingAngle);
                  sumSin += Math.sin(other.facingAngle);
                  neighborCount += 1;
                }
              }
            }
          }

          steerX += sepX;
          steerY += sepY;

          if (w.schoolActive && neighborCount >= 1) {
            const avgX = sumX / neighborCount;
            const avgY = sumY / neighborCount;
            const toCenterX = avgX - w.x;
            const toCenterY = avgY - w.y;
            const centerDist = Math.hypot(toCenterX, toCenterY);

            if (neighborCount <= 19) {
              const groupHeading = Math.atan2(sumSin, sumCos);
              if (!nearBorder) {
                w.wanderAngle = normalizeAngle(
                  w.wanderAngle + normalizeAngle(groupHeading - w.wanderAngle) * Math.min(1, dt * 2.2)
                );
              }
              if (centerDist > 42) {
                const cohFactor = clamp((centerDist - 42) / 95, 0, 1);
                steerX += (toCenterX / centerDist) * 58 * cohFactor;
                steerY += (toCenterY / centerDist) * 58 * cohFactor;
              }
            } else if (centerDist > 0.001) {
              // 群體超過 20 隻時停止向心並略微外擴，維持 10~20 隻的自然魚群規模
              steerX -= (toCenterX / centerDist) * 44;
              steerY -= (toCenterY / centerDist) * 44;
            }
          }
        }

        for (const rk of this.rocks) {
          const dxR = w.x - rk.x;
          const dyR = w.y - rk.y;
          const dR = Math.hypot(dxR, dyR);
          const avoidR = rk.radius + w.radius + 26;
          if (dR > 0.001 && dR < avoidR) {
            const pushR = (avoidR - dR) / avoidR;
            steerX += (dxR / dR) * 210 * pushR;
            steerY += (dyR / dR) * 210 * pushR;
          }
        }

        w.vx += steerX * dt * 2.6;
        w.vy += steerY * dt * 2.6;
        const drag = Math.pow(0.25, dt);
        w.vx *= drag;
        w.vy *= drag;

        const spdNow = Math.hypot(w.vx, w.vy);
        const maxMinnowSpd = (minnowFleeingLeviathan ? 235 : 155) * (1.18 - sScale * 0.3);
        if (spdNow > maxMinnowSpd) {
          w.vx = (w.vx / spdNow) * maxMinnowSpd;
          w.vy = (w.vy / spdNow) * maxMinnowSpd;
        }

        w.x += w.vx * dt;
        w.y += w.vy * dt;
        this.resolveRockCollisions(w, w.radius);

        // 邊界軟反彈防護，徹底防止貼邊滑行
        const minBorder = 95;
        if (w.x <= minBorder) {
          w.x = minBorder;
          if (w.vx < 0) w.vx = Math.abs(w.vx) * 0.65 + 24;
          w.wanderAngle = normalizeAngle(randRange(-0.55, 0.55));
        } else if (w.x >= WORLD.width - minBorder) {
          w.x = WORLD.width - minBorder;
          if (w.vx > 0) w.vx = -(Math.abs(w.vx) * 0.65 + 24);
          w.wanderAngle = normalizeAngle(Math.PI + randRange(-0.55, 0.55));
        }
        if (w.y <= minBorder) {
          w.y = minBorder;
          if (w.vy < 0) w.vy = Math.abs(w.vy) * 0.65 + 24;
          w.wanderAngle = normalizeAngle(Math.PI * 0.5 + randRange(-0.55, 0.55));
        } else if (w.y >= WORLD.height - minBorder) {
          w.y = WORLD.height - minBorder;
          if (w.vy > 0) w.vy = -(Math.abs(w.vy) * 0.65 + 24);
          w.wanderAngle = normalizeAngle(-Math.PI * 0.5 + randRange(-0.55, 0.55));
        }

        if (spdNow > 5) {
          const moveAng = Math.atan2(w.vy, w.vx);
          w.facingAngle = normalizeAngle(
            w.facingAngle + normalizeAngle(moveAng - w.facingAngle) * Math.min(1, dt * 10)
          );
        }
      }
    }
  }

  private updateSwallowDeath(dt: number): void {
    if (!this.isSwallowDying || this.gameEnded) return;
    this.swallowDeathTimer += dt;

    const levi =
      this.swallowLeviathan ??
      this.wildlife.find(
        (item): item is AbyssLeviathanEntity => Boolean(item && item.kind === 'abyssleviathan')
      );
    if (levi) {
      const mouthX = levi.x + Math.cos(levi.facingAngle) * (levi.radius * 0.42);
      const mouthY = levi.y + Math.sin(levi.facingAngle) * (levi.radius * 0.42);
      this.swallowFocusPoint = { x: mouthX, y: mouthY };
      this.diver.x += (mouthX - this.diver.x) * Math.min(1, dt * 18);
      this.diver.y += (mouthY - this.diver.y) * Math.min(1, dt * 18);
    }

    // 0.0s ~ 0.72s：先清楚看到深淵巨魚將嘴巴閉上
    // 0.72s ~ 2.12s：畫面漸漸變黑至全黑，之後才顯示 DEAD
    const fadeStart = 0.72;
    const fadeDuration = 1.4;
    if (this.swallowDeathTimer > fadeStart) {
      this.swallowFadeAlpha = clamp((this.swallowDeathTimer - fadeStart) / fadeDuration, 0, 1);
    } else {
      this.swallowFadeAlpha = 0;
    }

    if (this.swallowDeathTimer >= 2.22) {
      this.swallowFadeAlpha = 1;
      this.isSwallowDying = false;
      this.finishGame('被深淵巨魚一口吞噬，遊戲結束', false);
    }
  }

  private advanceToNextDay(): void {
    if (this.gameEnded || this.isDayTransitioning || this.isSwallowDying) return;
    this.isDayTransitioning = true;
    this.phase = GameLifecyclePhase.DAY_TRANSITION;

    const completedDay = this.currentDay;
    const upcomingDay = completedDay + 1;
    this.yesterdayCleanedCount = this.todayCleanedCount;
    this.todayCleanedCount = 0;
    this.currentDay = upcomingDay;
    this.dayElapsedSeconds = 0;

    this.dayTransitionState = {
      active: true,
      title: `DAY ${upcomingDay}`,
      subtitle: `即將邁入 DAY ${upcomingDay} · 06:00 抵達 · 昨日淨化 ${this.yesterdayCleanedCount} 件`,
    };

    this.logApi(`DAY ${completedDay} 結束（06:00），昨日淨化 ${this.yesterdayCleanedCount} 件，即將邁入 DAY ${upcomingDay}`);
    this.emitHud(true);

    if (this.dayTransitionTimer !== null) clearTimeout(this.dayTransitionTimer);
    if (this.dayTransitionHideTimer !== null) clearTimeout(this.dayTransitionHideTimer);

    this.dayTransitionTimer = window.setTimeout(() => {
      if (this.gameEnded) {
        this.isDayTransitioning = false;
        this.dayTransitionState = { active: false, title: `DAY ${upcomingDay}`, subtitle: '' };
        this.emitHud(true);
        return;
      }
      this.initWorld(false, true);
      this.dayTransitionState = {
        active: true,
        title: `DAY ${upcomingDay}`,
        subtitle: `即將邁入 DAY ${upcomingDay} · 海洋已重置（已保留殘骸進度）· 昨日淨化 ${this.yesterdayCleanedCount} 件`,
      };
      this.emitHud(true);

      this.dayTransitionHideTimer = window.setTimeout(() => {
        this.isDayTransitioning = false;
        if (!this.gameEnded) {
          this.phase = GameLifecyclePhase.PLAYING;
        }
        this.dayTransitionState = { active: false, title: `DAY ${upcomingDay}`, subtitle: '' };
        this.emitHud(true);
      }, 1250);
    }, 1050);
  }

  /**
   * 更新音效引擎、日夜計時、深海懸浮微塵漂移、粒子與靈光脈衝波紋。
   */
  private updateEffects(dt: number): void {
    this.globalTime += dt;
    const threats: Array<{ x: number; y: number }> = [];
    for (const w of this.wildlife) {
      if (
        w.kind === 'mutant' ||
        w.kind === 'wormfish' ||
        (w.kind === 'abyssleviathan' && w.ambushState !== 'dormant')
      ) {
        threats.push({ x: w.x, y: w.y });
      }
    }

    this.abyssAudio.update(dt, {
      diverVx: this.diver.vx,
      diverVy: this.diver.vy,
      diverX: this.diver.x,
      diverY: this.diver.y,
      diverHp: this.diver.hp,
      diverMaxHp: this.diver.maxHp,
      isSprintingKey: this.input.isSprinting() || this.isDiverSprinting,
      gameEnded: this.gameEnded || this.isSwallowDying,
      threats,
    });

    this.leviathanDomainGroanCooldown = Math.max(0, this.leviathanDomainGroanCooldown - dt);
    let minLeviDist = Infinity;
    for (const w of this.wildlife) {
      if (w && w.kind === 'abyssleviathan') {
        const d = Math.hypot(this.diver.x - w.x, this.diver.y - w.y);
        if (d < minLeviDist) minLeviDist = d;
      }
    }
    // 縮小低鳴觸發距離：必須真正靠近深淵巨魚身邊（約 920px 內）才會響起駭人低鳴
    const nearLeviathanGroanRange = minLeviDist <= 920;
    if (
      !this.gameEnded &&
      !this.isSwallowDying &&
      nearLeviathanGroanRange &&
      this.abyssAudio.enabled &&
      this.abyssAudio.initialized
    ) {
      if (!this.wasInLeviathanDomain && this.leviathanDomainGroanCooldown <= 0) {
        this.abyssAudio.playLeviathanDomainGroan();
        this.leviathanDomainGroanCooldown = 45;
      }
      this.wasInLeviathanDomain = true;
    } else if (!nearLeviathanGroanRange) {
      this.wasInLeviathanDomain = false;
    }

    if (!this.gameEnded && !this.isDayTransitioning && !this.isSwallowDying) {
      this.dayElapsedSeconds += dt * TIME_FLOW_MULTIPLIER;
      if (this.dayElapsedSeconds >= DAY_CYCLE_SECONDS) {
        this.advanceToNextDay();
      }
    }

    // 讓深淵懸浮微塵產生緩慢上升與左右擺盪的真實水流動態
    for (const m of this.ambientMotes) {
      m.y += m.speedY * dt;
      m.x += Math.sin(this.globalTime * 0.8 + m.driftPhase) * 8 * dt;
      if (m.y < 0) m.y += WORLD.height;
      else if (m.y > WORLD.height) m.y -= WORLD.height;
      if (m.x < 0) m.x += WORLD.width;
      else if (m.x > WORLD.width) m.x -= WORLD.width;
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.25, dt);
      p.vy *= Math.pow(0.25, dt);
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const pl = this.pulses[i];
      pl.r += 350 * dt;
      pl.alpha = Math.max(0, 0.9 * (1 - pl.r / pl.maxR));
      if (pl.r >= pl.maxR) this.pulses.splice(i, 1);
    }
  }

  private updateCamera(dt: number): void {
    if (this.isSwallowDying && this.swallowFocusPoint) {
      this.camera.x += (this.swallowFocusPoint.x - this.camera.x) * Math.min(1, dt * 8.5);
      this.camera.y += (this.swallowFocusPoint.y - this.camera.y) * Math.min(1, dt * 8.5);
      this.camera.targetZoom = 1.24;
      this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * Math.min(1, dt * 5.0);
      this.camera.shake = Math.max(0, this.camera.shake - dt * 26);
      return;
    }

    const baseTargetX = this.diver.x + Math.cos(this.diver.angle) * 52;
    const baseTargetY = this.diver.y + Math.sin(this.diver.angle) * 52;

    const borderThreshold = 260;
    const pushStrength = 140;

    let borderShiftX = 0;
    let borderShiftY = 0;

    if (this.diver.x < borderThreshold) {
      const t = (borderThreshold - this.diver.x) / borderThreshold;
      borderShiftX = t * pushStrength;
    } else if (this.diver.x > WORLD.width - borderThreshold) {
      const t = (this.diver.x - (WORLD.width - borderThreshold)) / borderThreshold;
      borderShiftX = -t * pushStrength;
    }

    if (this.diver.y < borderThreshold) {
      const t = (borderThreshold - this.diver.y) / borderThreshold;
      borderShiftY = t * pushStrength;
    } else if (this.diver.y > WORLD.height - borderThreshold) {
      const t = (this.diver.y - (WORLD.height - borderThreshold)) / borderThreshold;
      borderShiftY = -t * pushStrength;
    }

    const targetX = baseTargetX + borderShiftX;
    const targetY = baseTargetY + borderShiftY;

    this.camera.x += (targetX - this.camera.x) * Math.min(1, dt * 6.5);
    this.camera.y += (targetY - this.camera.y) * Math.min(1, dt * 6.5);
    this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * Math.min(1, dt * 8.5);
    this.camera.shake = Math.max(0, this.camera.shake - dt * 26);
  }

  private render(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const screenW = this.canvas.width / dpr;
    const screenH = this.canvas.height / dpr;
    const zoom = this.camera.zoom || 1;
    const worldViewW = screenW / zoom;
    const worldViewH = screenH / zoom;

    const shakeX = this.camera.shake > 0 ? randRange(-this.camera.shake, this.camera.shake) : 0;
    const shakeY = this.camera.shake > 0 ? randRange(-this.camera.shake, this.camera.shake) : 0;

    let offsetX = this.camera.x - worldViewW * 0.5 + shakeX;
    let offsetY = this.camera.y - worldViewH * 0.5 + shakeY;

    if (worldViewW >= WORLD.width) {
      offsetX = (WORLD.width - worldViewW) * 0.5;
    } else {
      offsetX = clamp(offsetX, 0, WORLD.width - worldViewW);
    }

    if (worldViewH >= WORLD.height) {
      offsetY = (WORLD.height - worldViewH) * 0.5;
    } else {
      offsetY = clamp(offsetY, 0, WORLD.height - worldViewH);
    }

    this.ctx.save();
    this.ctx.scale(zoom, zoom);

    this.renderer.drawAbyssalBackdrop(
      this.ctx,
      worldViewW,
      worldViewH,
      offsetX,
      offsetY,
      this.globalTime,
      this.backgroundRelics,
      this.coralStructures,
      this.cavernPillars,
      this.ambientMotes
    );
    this.renderer.drawRocks(this.ctx, this.reefChains, offsetX, offsetY, this.globalTime);
    this.renderer.drawTrashItems(this.ctx, this.trashItems, offsetX, offsetY);
    this.renderer.drawWildlife(this.ctx, this.wildlife, offsetX, offsetY, this.globalTime);
    if (!(this.isSwallowDying && this.swallowDeathTimer > 0.16)) {
      this.renderer.drawDiver(this.ctx, this.diver, offsetX, offsetY);
    }

    this.ctx.restore();

    this.renderer.drawEffectsAndLighting(this.canvas, this.ctx, {
      offsetX,
      offsetY,
      screenW,
      screenH,
      zoom,
      globalTime: this.globalTime,
      diver: this.diver,
      rocks: this.rocks,
      wildlife: this.wildlife,
      particles: this.particles,
      pulses: this.pulses,
      abyssAudio: this.abyssAudio,
      swallowFadeAlpha: Math.max(this.swallowFadeAlpha, this.gameplayFadeInAlpha),
      suppressDeathFilter: this.isSwallowDying || (this.gameEnded && this.swallowFadeAlpha > 0),
      swallowFocusPoint: this.isSwallowDying ? this.swallowFocusPoint : null,
    });

    this.renderer.drawMinimap(this.miniCanvas, this.miniWrap, {
      isImmersionMode: this.isImmersionMode,
      isMapFullscreen: this.isMapFullscreen,
      rocks: this.rocks,
      trashItems: this.trashItems,
      wildlife: this.wildlife,
      diver: this.diver,
    });
  }

  private emitHud(force = false): void {
    const stamPct = clamp(Math.round((this.diver.stamina / this.diver.maxStamina) * 100), 0, 100);
    this.callbacks.onBottomStaminaDirect?.(stamPct, this.diver.exhausted);

    const now = performance.now();
    if (!force && now - this.lastHudSyncTime < 90) {
      return;
    }
    this.lastHudSyncTime = now;

    const ecoPct = clamp(Math.round((this.cleanedTrashCount / this.totalInitialTrash) * 100), 0, 100);
    let minnow = 0;
    let jellyfish = 0;
    let mutant = 0;
    let wormfish = 0;
    let leviathan = 0;
    for (const w of this.wildlife) {
      if (!w) continue;
      if (w.kind === 'minnow') minnow += 1;
      else if (w.kind === 'jellyfish') jellyfish += 1;
      else if (w.kind === 'mutant') mutant += 1;
      else if (w.kind === 'wormfish') wormfish += 1;
      else if (w.kind === 'abyssleviathan') leviathan += 1;
    }

    this.callbacks.onHudUpdate({
      phase: this.phase,
      biomeName: this.currentBiomeName,
      day: this.currentDay,
      clock: this.getFormattedGameClock(),
      ecoPct,
      cleanedTrashCount: this.cleanedTrashCount,
      totalInitialTrash: this.totalInitialTrash,
      yesterdayCleanedCount: this.yesterdayCleanedCount,
      staminaPct: stamPct,
      exhausted: this.diver.exhausted,
      entityCount: this.wildlife.length + this.trashItems.length,
      counts: {
        minnow,
        jellyfish,
        mutant,
        wormfish,
        leviathan,
      },
      audioEnabled: this.abyssAudio.enabled,
      isImmersionMode: this.isImmersionMode,
      isMapFullscreen: this.isMapFullscreen,
      startScreenFadeAlpha: this.startFadeAlpha,
      isStartingGame: this.isStartingGame,
      resourceProgress: { ...this.resourceProgress },
      dayTransition: { ...this.dayTransitionState },
      endModal: { ...this.endModalState },
    });
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.renderer.lightMaskCanvas.width = Math.max(1, Math.floor(window.innerWidth));
    this.renderer.lightMaskCanvas.height = Math.max(1, Math.floor(window.innerHeight));
  }

  private handleResize = (): void => {
    this.resizeCanvas();
  };

  private initStartScreenScene(): void {
    const screenW = Math.max(800, window.innerWidth || 1280);
    const screenH = Math.max(600, window.innerHeight || 720);

    this.startScreenMotes = [];
    for (let i = 0; i < 56; i++) {
      this.startScreenMotes.push({
        x: randRange(0, screenW),
        y: randRange(0, screenH),
        r: randRange(0.8, 2.2),
        alpha: randRange(0.12, 0.48),
        driftPhase: randRange(0, Math.PI * 2),
        speedY: randRange(-14, -4),
      });
    }

    this.startScreenCreatures = [];
    const styles: MinnowStyle[] = ['streamlined', 'striped', 'finny'];
    for (let i = 0; i < 20; i++) {
      const goingRight = i % 2 === 0;
      const ang = goingRight ? randRange(-0.18, 0.18) : Math.PI + randRange(-0.18, 0.18);
      const m = createMinnow(
        randRange(0, screenW),
        randRange(screenH * 0.1, screenH * 0.78),
        styles[i % styles.length],
        this.globalTime,
        ang,
        false
      );
      const spd = randRange(24, 52);
      m.vx = Math.cos(ang) * spd;
      m.vy = Math.sin(ang) * spd;
      m.facingAngle = ang;
      this.startScreenCreatures.push(m);
    }

    for (let j = 0; j < 3; j++) {
      const jf = createJellyfish(
        screenW * (0.28 + j * 0.27),
        screenH * (0.24 + (j % 2) * 0.28),
        undefined,
        -Math.PI * 0.5 + randRange(-0.35, 0.35)
      );
      jf.sizeScale = randRange(0.75, 1.05);
      this.startScreenCreatures.push(jf);
    }

    this.startDiverHeadAngle = -0.36;
    this.startDiverBodyAngle = -0.16;
    this.startDiverSwimPhase = 0;
    this.isStartingGame = false;
    this.startFadeAlpha = 0;
  }

  private getStartDiverGeometry(): {
    screenW: number;
    screenH: number;
    diverX: number;
    diverY: number;
    diverScale: number;
    lampOriginX: number;
    lampOriginY: number;
  } {
    const screenW = Math.max(1, window.innerWidth);
    const screenH = Math.max(1, window.innerHeight);
    const diverScale = clamp(Math.min(screenW, screenH) / 560, 1.15, 1.55);
    const diverX = clamp(screenW * 0.14, 88, 220);
    const diverY =
      clamp(screenH * 0.79, screenH - 220, screenH - 92) + Math.sin(this.globalTime * 1.75) * 6;
    const headCenterX = diverX + Math.cos(this.startDiverBodyAngle) * 11 * diverScale;
    const headCenterY = diverY + Math.sin(this.startDiverBodyAngle) * 11 * diverScale;
    const lampOriginX = headCenterX + Math.cos(this.startDiverHeadAngle) * 8 * diverScale;
    const lampOriginY = headCenterY + Math.sin(this.startDiverHeadAngle) * 8 * diverScale;
    return { screenW, screenH, diverX, diverY, diverScale, lampOriginX, lampOriginY };
  }

  private updateStartScreen(dt: number): void {
    this.globalTime += dt;
    this.startDiverSwimPhase += dt * 2.8;

    const geom = this.getStartDiverGeometry();
    const { screenW, screenH } = geom;

    for (const m of this.startScreenMotes) {
      m.y += m.speedY * dt;
      m.x += Math.sin(this.globalTime * 0.8 + m.driftPhase) * 9 * dt;
      if (m.y < -8) m.y = screenH + 8;
      if (m.x < -8) m.x = screenW + 8;
      else if (m.x > screenW + 8) m.x = -8;
    }

    for (const c of this.startScreenCreatures) {
      if (c.kind === 'minnow') {
        c.swimPhase += dt * (c.swimFreq || 10);
        c.x += c.vx * dt;
        c.y += (c.vy + Math.sin(this.globalTime * 1.5 + c.swimPhase * 0.1) * 7) * dt;
        if (c.x < -60) c.x = screenW + 60;
        else if (c.x > screenW + 60) c.x = -60;
        if (c.y < 30) c.y = screenH * 0.82;
        else if (c.y > screenH * 0.85) c.y = 40;
        c.facingAngle = Math.atan2(c.vy, c.vx);
      } else if (c.kind === 'jellyfish') {
        c.pulsePhase += dt * c.pulseSpeed;
        const pulseThrust = Math.max(0.18, Math.sin(c.pulsePhase) * 0.75 + 0.55);
        c.bellStretch = Math.sin(c.pulsePhase);
        c.x += Math.cos(c.facingAngle) * 14 * pulseThrust * dt + Math.sin(this.globalTime * 0.5 + c.spotSeed) * 4 * dt;
        c.y += Math.sin(c.facingAngle) * 14 * pulseThrust * dt;
        if (c.y < -80) c.y = screenH + 70;
        if (c.x < -80) c.x = screenW + 70;
        else if (c.x > screenW + 80) c.x = -70;
      }
    }

    const headCenterX = geom.diverX + Math.cos(this.startDiverBodyAngle) * 11 * geom.diverScale;
    const headCenterY = geom.diverY + Math.sin(this.startDiverBodyAngle) * 11 * geom.diverScale;
    const targetHeadAngle = this.input.pointer.active
      ? Math.atan2(this.input.pointer.y - headCenterY, this.input.pointer.x - headCenterX)
      : -0.34 + Math.sin(this.globalTime * 0.45) * 0.06;

    const headDiff = normalizeAngle(targetHeadAngle - this.startDiverHeadAngle);
    this.startDiverHeadAngle = normalizeAngle(
      this.startDiverHeadAngle + headDiff * Math.min(1, dt * 10.5)
    );

    const targetBodyAngle = clamp(this.startDiverHeadAngle * 0.22, -0.32, 0.24);
    this.startDiverBodyAngle += (targetBodyAngle - this.startDiverBodyAngle) * Math.min(1, dt * 4.5);

    const updatedGeom = this.getStartDiverGeometry();
    this.callbacks.onStartScreenLightUpdate?.(
      updatedGeom.lampOriginX,
      updatedGeom.lampOriginY,
      this.startDiverHeadAngle
    );

    if (this.isStartingGame) {
      this.startFadeAlpha = Math.min(1, this.startFadeAlpha + dt / 0.85);
      if (this.startFadeAlpha >= 1) {
        this.currentDay = 1;
        this.dayElapsedSeconds = 0;
        this.yesterdayCleanedCount = 0;
        this.todayCleanedCount = 0;
        this.initWorld(false, false);
        this.isStartingGame = false;
        this.startFadeAlpha = 0;
        this.gameplayFadeInAlpha = 1;
        this.phase = GameLifecyclePhase.PLAYING;
        this.emitHud(true);
      }
    }
  }

  private renderStartScreen(): void {
    const geom = this.getStartDiverGeometry();
    this.renderer.drawStartScreen(this.canvas, this.ctx, {
      screenW: geom.screenW,
      screenH: geom.screenH,
      globalTime: this.globalTime,
      diverX: geom.diverX,
      diverY: geom.diverY,
      diverScale: geom.diverScale,
      bodyAngle: this.startDiverBodyAngle,
      headAngle: this.startDiverHeadAngle,
      swimPhase: this.startDiverSwimPhase,
      motes: this.startScreenMotes,
      creatures: this.startScreenCreatures,
      fadeAlpha: this.startFadeAlpha,
      lampOriginX: geom.lampOriginX,
      lampOriginY: geom.lampOriginY,
    });
  }

  /**
   * 主遊戲迴圈 (Main Game Loop)：
   *   1. 計算與限制幀間時間差 (dt <= 0.05s)，避免切換分頁導致物理穿透
   *   2. 依序更新潛水員、殘骸、深淵生物、音效粒子與攝影機
   *   3. 呼叫 AbyssRenderer 繪製世界、光罩遮罩與小地圖，並節流同步 HUD
   */
  private loop = (now: number): void => {
    if (this.isDestroyed) return;
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = clamp(rawDt, 0.001, 0.05);

    if (this.phase === GameLifecyclePhase.START_SCREEN) {
      this.updateStartScreen(dt);
      this.renderStartScreen();
      this.emitHud(false);
    } else if (this.phase !== GameLifecyclePhase.LOADING) {
      if (this.gameplayFadeInAlpha > 0) {
        this.gameplayFadeInAlpha = Math.max(0, this.gameplayFadeInAlpha - dt * 1.65);
      }
      this.updateDiver(dt);
      this.updateTrash(dt);
      this.updateWildlife(dt);
      this.updateSwallowDeath(dt);
      this.updateEffects(dt);
      this.updateCamera(dt);
      this.render();
      this.emitHud(false);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
