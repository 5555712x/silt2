/**
 * ============================================================================
 * 輸入處理機制 (InputManager)
 * ----------------------------------------------------------------------------
 * 統一管理鍵盤按鍵狀態與指標 (滑鼠/觸控) 事件，並提供語意化的動作查詢介面：
 *   - getMoveVector() : 讀取 WASD / 方向鍵並正規化為單位移動向量
 *   - isSprinting()   : 判斷 Shift 推進鍵是否按壓
 *   - bind() / unbind(): 確保元件卸載時完整解除事件監聽，避免記憶體洩漏
 * ============================================================================
 */

export interface PointerState {
  x: number;
  y: number;
  active: boolean;
  isDown: boolean;
}

export interface InputActionCallbacks {
  onFirstUserGesture?: () => void;
  onToggleImmersion?: () => void;
  onToggleMap?: () => void;
  onCloseMap?: () => void;
  onTriggerPulse?: () => void;
  onTripleTapCanvas?: () => void;
}

export class InputManager {
  private keys: Record<string, boolean> = {};
  readonly pointer: PointerState = { x: 0, y: 0, active: false, isDown: false };
  private canvas: HTMLCanvasElement;
  private callbacks: InputActionCallbacks;
  private bound = false;
  private pointerDownTime = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private recentCanvasTaps: Array<{ time: number; x: number; y: number }> = [];

  constructor(canvas: HTMLCanvasElement, callbacks: InputActionCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
  }

  bind(): void {
    if (this.bound) return;
    this.bound = true;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  unbind(): void {
    if (!this.bound) return;
    this.bound = false;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.clearKeys();
  }

  clearKeys(): void {
    this.keys = {};
    this.pointer.isDown = false;
  }

  /**
   * 取得正規化後的移動方向向量 (x, y) 與輸入長度。
   */
  getMoveVector(): { x: number; y: number; active: boolean } {
    let ix = 0;
    let iy = 0;
    if (this.keys['KeyW'] || this.keys['ArrowUp']) iy -= 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) iy += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) ix -= 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) ix += 1;

    const len = Math.hypot(ix, iy);
    if (len > 0) {
      return { x: ix / len, y: iy / len, active: true };
    }
    return { x: 0, y: 0, active: false };
  }

  isSprinting(): boolean {
    return Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']);
  }

  isKeyPressed(code: string): boolean {
    return Boolean(this.keys[code]);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      this.callbacks.onFirstUserGesture?.();
    }
    this.keys[e.code] = true;

    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.code === 'KeyO' && !e.repeat) {
      this.callbacks.onToggleImmersion?.();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) {
      this.callbacks.onToggleMap?.();
      return;
    }
    if (e.code === 'Escape') {
      this.callbacks.onCloseMap?.();
      return;
    }
    if (e.code === 'Space' && !e.repeat) {
      this.callbacks.onTriggerPulse?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  /**
   * 視窗失焦時清除按鍵狀態，避免切出視窗後角色持續卡住移動。
   */
  private handleWindowBlur = (): void => {
    this.clearKeys();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.active = true;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.callbacks.onFirstUserGesture?.();
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.active = true;
    this.pointer.isDown = true;
    if (e.button === 0 || e.pointerType !== 'mouse') {
      this.pointerDownTime = performance.now();
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const wasDown = this.pointer.isDown;
    this.pointer.isDown = false;
    if (!wasDown || e.target !== this.canvas) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const now = performance.now();
    const pressDuration = now - this.pointerDownTime;
    const moveDist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
    if (pressDuration <= 240 && moveDist <= 24) {
      this.recentCanvasTaps = this.recentCanvasTaps.filter((t) => now - t.time <= 650);
      if (this.recentCanvasTaps.length > 0) {
        const first = this.recentCanvasTaps[0];
        if (Math.hypot(e.clientX - first.x, e.clientY - first.y) > 28) {
          this.recentCanvasTaps = [];
        }
      }
      this.recentCanvasTaps.push({ time: now, x: e.clientX, y: e.clientY });
      if (this.recentCanvasTaps.length >= 3) {
        this.recentCanvasTaps = [];
        this.callbacks.onTripleTapCanvas?.();
      }
    }
  };
}
