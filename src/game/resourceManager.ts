/**
 * ============================================================================
 * 資源管理系統 (ResourceManager)
 * ----------------------------------------------------------------------------
 * 負責結構化預載入、快取與管理遊戲所需的三類核心資源：
 *   1. 圖片與貼圖資源 (Images / Procedural Textures / CanvasImageSource)
 *   2. 音效資源 (Web Audio AudioBuffer 與程序化音源參數)
 *   3. 字體資源 (Web Fonts / FontFace API 載入與 document.fonts 檢查)
 *
 * 支援載入進度回呼 (onProgress)、錯誤容錯 (單一資源失敗不阻斷啟動) 與統一釋放 (dispose)。
 * ============================================================================
 */

export type ResourceCategory = 'image' | 'audio' | 'font';

export interface ImageAssetManifestItem {
  key: string;
  src: string;
}

export interface AudioAssetManifestItem {
  key: string;
  src?: string;
}

export interface FontAssetManifestItem {
  family: string;
  src?: string;
  weight?: string;
  style?: string;
}

export interface ResourceManifest {
  images?: ImageAssetManifestItem[];
  audio?: AudioAssetManifestItem[];
  fonts?: FontAssetManifestItem[];
}

export interface ResourceLoadProgress {
  loaded: number;
  total: number;
  percent: number;
  currentKey: string;
  category: ResourceCategory | 'complete';
}

export interface ProceduralTexturePack {
  rockGrainPattern: CanvasPattern | null;
  abyssScalePattern: CanvasPattern | null;
  eelSkinPattern: CanvasPattern | null;
  suitPattern: CanvasPattern | null;
}

/**
 * 內建預設的微光徽記 SVG Data URL，作為結構化圖片資源載入範例，
 * 可在畫布元件（如潛水員頭燈光暈徽章、殘骸標記或載入畫面圖示）中直接繪製。
 */
const DEFAULT_DIVER_EMBLEM_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
      <circle cx="32" cy="32" r="26" fill="#090c10" stroke="#e5e7eb" stroke-width="2.5"/>
      <circle cx="32" cy="32" r="14" fill="none" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 3"/>
      <circle cx="32" cy="24" r="5" fill="#f8fafc"/>
      <path d="M22 44 Q32 34 42 44" fill="none" stroke="#e5e7eb" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`
  );

const DEFAULT_RELIC_ICON_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
      <polygon points="24,4 42,16 36,40 12,40 6,16" fill="#111827" stroke="#cbd5e1" stroke-width="2"/>
      <circle cx="24" cy="24" r="4.5" fill="#f8fafc"/>
    </svg>`
  );

/**
 * 預設資源清單 (Manifest)：可自由擴充外部 PNG/WebP、OGG/MP3 與 WOFF2 字體路徑。
 */
export const DEFAULT_GAME_MANIFEST: ResourceManifest = {
  images: [
    { key: 'diverEmblem', src: DEFAULT_DIVER_EMBLEM_SVG },
    { key: 'relicIcon', src: DEFAULT_RELIC_ICON_SVG },
  ],
  audio: [
    { key: 'abyssDrone' },
    { key: 'waterCurrent' },
    { key: 'pulseWave' },
  ],
  fonts: [
    { family: 'Noto Serif TC' },
    { family: 'Noto Sans TC' },
  ],
};

export class ResourceManager {
  private images = new Map<string, HTMLImageElement>();
  private audioBuffers = new Map<string, AudioBuffer>();
  private loadedFonts = new Set<string>();
  private failedAssets: string[] = [];
  private patterns: ProceduralTexturePack = {
    rockGrainPattern: null,
    abyssScalePattern: null,
    eelSkinPattern: null,
    suitPattern: null,
  };
  private isLoaded = false;

  /**
   * 依序/併發載入 Manifest 中所有圖片、音效與字體資源，並回報進度。
   */
  async loadAll(
    manifest: ResourceManifest = DEFAULT_GAME_MANIFEST,
    audioCtx: AudioContext | null = null,
    onProgress?: (progress: ResourceLoadProgress) => void
  ): Promise<void> {
    const imageList = manifest.images ?? [];
    const audioList = manifest.audio ?? [];
    const fontList = manifest.fonts ?? [];
    const total = Math.max(1, imageList.length + audioList.length + fontList.length);
    let loaded = 0;

    const notify = (category: ResourceCategory | 'complete', currentKey: string): void => {
      onProgress?.({
        loaded,
        total,
        percent: Math.min(100, Math.round((loaded / total) * 100)),
        currentKey,
        category,
      });
    };

    // 1. 結構化載入圖片資源
    await Promise.all(
      imageList.map(async (item) => {
        try {
          const img = await this.loadImage(item.src);
          this.images.set(item.key, img);
        } catch {
          this.failedAssets.push(`image:${item.key}`);
        } finally {
          loaded += 1;
          notify('image', item.key);
        }
      })
    );

    // 2. 結構化載入音效緩衝（若提供外部音檔 URL 則透過 decodeAudioData 解碼）
    await Promise.all(
      audioList.map(async (item) => {
        try {
          if (item.src && audioCtx) {
            const buffer = await this.loadAudioBuffer(item.src, audioCtx);
            this.audioBuffers.set(item.key, buffer);
          }
        } catch {
          this.failedAssets.push(`audio:${item.key}`);
        } finally {
          loaded += 1;
          notify('audio', item.key);
        }
      })
    );

    // 3. 結構化載入字體資源（支援 FontFace 動態註冊與瀏覽器字體就緒檢查）
    await Promise.all(
      fontList.map(async (item) => {
        try {
          await this.loadFont(item);
          this.loadedFonts.add(item.family);
        } catch {
          this.failedAssets.push(`font:${item.family}`);
        } finally {
          loaded += 1;
          notify('font', item.family);
        }
      })
    );

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready.catch(() => {});
    }

    this.isLoaded = true;
    loaded = total;
    notify('complete', 'ready');
  }

  /**
   * 建構並快取程序化 Canvas 紋理樣式（礁石顆粒、深淵鱗甲、電鰻皮膚、潛水服織紋）。
   */
  buildProceduralPatterns(ctx: CanvasRenderingContext2D): ProceduralTexturePack {
    try {
      // 礁石顆粒紋理
      const rockCanvas = document.createElement('canvas');
      rockCanvas.width = 64;
      rockCanvas.height = 64;
      const rctx = rockCanvas.getContext('2d');
      if (rctx) {
        rctx.fillStyle = '#080809';
        rctx.fillRect(0, 0, 64, 64);
        for (let i = 0; i < 180; i++) {
          const gx = (i * 29) % 64;
          const gy = (i * 47) % 64;
          const gr = 0.7 + (i % 3) * 0.55;
          rctx.fillStyle = i % 2 === 0 ? 'rgba(212, 212, 216, 0.07)' : 'rgba(2, 2, 3, 0.48)';
          rctx.beginPath();
          rctx.arc(gx, gy, gr, 0, Math.PI * 2);
          rctx.fill();
        }
        this.patterns.rockGrainPattern = ctx.createPattern(rockCanvas, 'repeat');
      }

      // 巨顎變異魚鱗紋
      const scaleCanvas = document.createElement('canvas');
      scaleCanvas.width = 32;
      scaleCanvas.height = 32;
      const sctx = scaleCanvas.getContext('2d');
      if (sctx) {
        sctx.fillStyle = '#11151d';
        sctx.fillRect(0, 0, 32, 32);
        sctx.strokeStyle = 'rgba(203, 213, 225, 0.14)';
        sctx.lineWidth = 1;
        for (let y = 0; y <= 32; y += 8) {
          for (let x = 0; x <= 32; x += 8) {
            sctx.beginPath();
            sctx.arc(x + ((y / 8) % 2) * 4, y, 5, 0, Math.PI);
            sctx.stroke();
          }
        }
        this.patterns.abyssScalePattern = ctx.createPattern(scaleCanvas, 'repeat');
      }

      // 電鰻蟲魚皮紋
      const eelCanvas = document.createElement('canvas');
      eelCanvas.width = 24;
      eelCanvas.height = 24;
      const ectx = eelCanvas.getContext('2d');
      if (ectx) {
        ectx.fillStyle = '#191d24';
        ectx.fillRect(0, 0, 24, 24);
        ectx.strokeStyle = 'rgba(226, 232, 240, 0.18)';
        ectx.lineWidth = 1;
        ectx.beginPath();
        ectx.moveTo(0, 6);
        ectx.quadraticCurveTo(12, 2, 24, 6);
        ectx.moveTo(0, 18);
        ectx.quadraticCurveTo(12, 22, 24, 18);
        ectx.stroke();
        this.patterns.eelSkinPattern = ctx.createPattern(eelCanvas, 'repeat');
      }

      // 潛水員潛水服織紋
      const suitCanvas = document.createElement('canvas');
      suitCanvas.width = 20;
      suitCanvas.height = 20;
      const uctx = suitCanvas.getContext('2d');
      if (uctx) {
        uctx.fillStyle = '#0b0e13';
        uctx.fillRect(0, 0, 20, 20);
        uctx.fillStyle = 'rgba(229, 231, 235, 0.06)';
        uctx.fillRect(0, 0, 10, 10);
        uctx.fillRect(10, 10, 10, 10);
        this.patterns.suitPattern = ctx.createPattern(suitCanvas, 'repeat');
      }
    } catch {
      // 若環境限制 CanvasPattern，保留純色備援繪製
    }
    return this.patterns;
  }

  getImage(key: string): HTMLImageElement | undefined {
    return this.images.get(key);
  }

  getAudioBuffer(key: string): AudioBuffer | undefined {
    return this.audioBuffers.get(key);
  }

  getPatterns(): ProceduralTexturePack {
    return this.patterns;
  }

  hasFont(family: string): boolean {
    return this.loadedFonts.has(family);
  }

  getSummary(): { ready: boolean; imageCount: number; fontCount: number; failedCount: number } {
    return {
      ready: this.isLoaded,
      imageCount: this.images.size,
      fontCount: this.loadedFonts.size,
      failedCount: this.failedAssets.length,
    };
  }

  dispose(): void {
    this.images.clear();
    this.audioBuffers.clear();
    this.loadedFonts.clear();
    this.failedAssets = [];
    this.isLoaded = false;
  }

  private loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`圖片載入失敗: ${src}`));
      img.src = src;
    });
  }

  private async loadAudioBuffer(src: string, audioCtx: AudioContext): Promise<AudioBuffer> {
    const response = await fetch(src);
    if (!response.ok) {
      throw new Error(`音效載入失敗 (${response.status}): ${src}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return audioCtx.decodeAudioData(arrayBuffer);
  }

  private async loadFont(item: FontAssetManifestItem): Promise<void> {
    if (typeof document === 'undefined') return;
    if (item.src && typeof FontFace !== 'undefined') {
      const face = new FontFace(item.family, `url(${item.src})`, {
        weight: item.weight ?? 'normal',
        style: item.style ?? 'normal',
      });
      const loadedFace = await face.load();
      document.fonts.add(loadedFace);
      return;
    }
    if (document.fonts?.load) {
      await document.fonts.load(`16px "${item.family}"`).catch(() => {});
    }
  }
}
