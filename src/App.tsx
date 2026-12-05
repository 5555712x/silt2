/**
 * ============================================================================
 * 黯海深淵淨化 — React 主容器元件 (App)
 * ----------------------------------------------------------------------------
 * 負責掛載主畫布 (#gameCanvas) 與小地圖畫布 (#minimapCanvas)，
 * 透過 SiltGameEngine 管理核心遊戲迴圈、InputManager 與 ResourceManager，
 * 並以節流後的 HudSnapshot 同步顯示狀態面板、資源預載畫面、日夜轉場與結束彈窗。
 * ============================================================================
 */

import { useEffect, useRef, useState } from 'react';
import { SiltGameEngine } from './game/engine';
import { GameLifecyclePhase, HudSnapshot, SpawnType } from './game/types';

interface LogEntry {
  id: number;
  text: string;
}

const INITIAL_HUD: HudSnapshot = {
  phase: GameLifecyclePhase.LOADING,
  biomeName: '珊瑚微光區',
  day: 1,
  clock: '00:00',
  ecoPct: 0,
  cleanedTrashCount: 0,
  totalInitialTrash: 68,
  yesterdayCleanedCount: 0,
  staminaPct: 100,
  exhausted: false,
  entityCount: 0,
  counts: {
    minnow: 0,
    jellyfish: 0,
    mutant: 0,
    wormfish: 0,
    leviathan: 0,
  },
  audioEnabled: false,
  isImmersionMode: false,
  isMapFullscreen: false,
  resourceProgress: {
    ready: false,
    percent: 0,
    currentKey: 'initializing',
  },
  dayTransition: {
    active: false,
    title: 'DAY 2',
    subtitle: '即將邁入 DAY 2 · 06:00 抵達 · 昨日淨化 0 件',
  },
  endModal: {
    open: false,
    isVictory: false,
    title: '',
    subtitle: '',
  },
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const miniCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const miniWrapRef = useRef<HTMLDivElement | null>(null);
  const bottomStaminaRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SiltGameEngine | null>(null);
  const nextLogIdRef = useRef<number>(2);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [logs, setLogs] = useState<LogEntry[]>([
    { id: 1, text: '[黯海] 生命脆弱且有限，注意體力分配與深淵威脅' },
  ]);
  const [toast, setToast] = useState<{ show: boolean; text: string }>({
    show: false,
    text: '已退出沉浸模式（按 O 再次進入）',
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const miniCanvas = miniCanvasRef.current;
    if (!canvas || !miniCanvas) return;

    const engine = new SiltGameEngine(canvas, miniCanvas, miniWrapRef.current, {
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
      },
      onLog: (line) => {
        const entryId = nextLogIdRef.current++;
        setLogs((prev) => [{ id: entryId, text: line }, ...prev].slice(0, 12));
      },
      onImmersionToast: (show, text) => {
        setToast((prev) => ({
          show,
          text: text ?? prev.text,
        }));
      },
      // 高頻體力條直接寫入 DOM 寬度，避免每幀觸發整頁 React 重新渲染
      onBottomStaminaDirect: (pct, exhausted) => {
        if (bottomStaminaRef.current) {
          bottomStaminaRef.current.style.width = `${pct}%`;
          bottomStaminaRef.current.style.opacity = exhausted ? '0.45' : '1';
        }
      },
    });

    engineRef.current = engine;
    void engine.start();

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const handleSpawn = (type: SpawnType) => {
    engineRef.current?.spawnEntity(type);
  };

  const handleToggleAudio = () => {
    engineRef.current?.toggleAudio();
  };

  const handleResetWorld = () => {
    engineRef.current?.resetWorld();
  };

  const emblemSrc = engineRef.current?.resources.getImage('diverEmblem')?.src;

  return (
    <>
      <canvas ref={canvasRef} id="gameCanvas" />

      {hud.phase === GameLifecyclePhase.LOADING && (
        <div id="loadingOverlay" role="status" aria-live="polite">
          <div className="loading-box">
            {emblemSrc && (
              <img
                src={emblemSrc}
                alt="潛水員徽記"
                className="loading-emblem"
              />
            )}
            <h2 className="loading-title">黯海潛航準備中</h2>
            <div className="loading-track">
              <div
                className="loading-fill"
                style={{ width: `${hud.resourceProgress.percent}%` }}
              />
            </div>
            <p className="loading-sub">
              載入深淵資源（{hud.resourceProgress.percent}% ·{' '}
              {hud.resourceProgress.currentKey}）
            </p>
          </div>
        </div>
      )}

      <div
        id="immersionToast"
        className={toast.show ? 'show' : ''}
        aria-hidden={!toast.show}
      >
        {toast.text}
      </div>

      <div id="topHud" className="hud-panel">
        <div className="stat-item">
          <span className="stat-label">目前海域</span>
          <span id="biomeText" className="stat-val">
            {hud.biomeName}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">時間 / 天數</span>
          <span id="timeDayText" className="stat-val">
            DAY {hud.day} · {hud.clock}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">黯海淨化</span>
          <span id="ecoText" className="stat-val">
            {hud.ecoPct}%
          </span>
          <div className="bar-wrap">
            <div
              id="ecoBar"
              className="bar-fill"
              style={{ width: `${hud.ecoPct}%` }}
            />
          </div>
        </div>
        <div className="stat-item">
          <span className="stat-label">回收殘骸</span>
          <span id="trashText" className="stat-val">
            {hud.cleanedTrashCount} / {hud.totalInitialTrash}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">昨日淨化量</span>
          <span id="yesterdayCleanedText" className="stat-val">
            {hud.yesterdayCleanedCount} 件
          </span>
        </div>
      </div>

      <div
        id="dayTransitionOverlay"
        className={hud.dayTransition.active ? 'active' : ''}
        style={{
          display: hud.dayTransition.active ? 'flex' : 'none',
          opacity: hud.dayTransition.active ? 1 : 0,
        }}
        aria-hidden={!hud.dayTransition.active}
      >
        <div className="day-transition-box">
          <h2 id="dayTransitionTitle" className="day-transition-title">
            {hud.dayTransition.title}
          </h2>
          <p id="dayTransitionSub" className="day-transition-sub">
            {hud.dayTransition.subtitle}
          </p>
        </div>
      </div>

      <div id="bottomStaminaTrack" aria-hidden="true">
        <div
          ref={bottomStaminaRef}
          id="bottomStaminaBar"
          style={{
            width: `${hud.staminaPct}%`,
            opacity: hud.exhausted ? 0.45 : 1,
          }}
        />
      </div>

      <div id="apiPanel" className="hud-panel">
        <h3>
          <span>黯海生態沙盒</span>
          <span id="entityCount" style={{ fontSize: '11px', color: '#9ca3af' }}>
            {hud.entityCount} 單位
          </span>
        </h3>
        <div className="api-btn-grid">
          <button
            type="button"
            className="api-btn"
            onClick={() => handleSpawn('jellyfish')}
          >
            + 微光水母
          </button>
          <button
            type="button"
            className="api-btn danger"
            onClick={() => handleSpawn('mutant')}
          >
            + 巨顎變異魚
          </button>
          <button
            type="button"
            className="api-btn"
            onClick={() => handleSpawn('wormfish')}
          >
            + 電鰻蟲魚
          </button>
          <button
            type="button"
            className="api-btn"
            onClick={() => handleSpawn('abyssleviathan')}
          >
            + 深淵巨魚
          </button>
          <button
            type="button"
            className="api-btn"
            onClick={() => handleSpawn('minnow')}
          >
            + 無害小魚群
          </button>
          <button
            type="button"
            className="api-btn"
            onClick={() => handleSpawn('trash')}
          >
            + 沉沒殘骸
          </button>
          <button
            type="button"
            id="audioToggleBtn"
            className="api-btn wide"
            onClick={handleToggleAudio}
          >
            {hud.audioEnabled
              ? '音效：已開啟（點擊靜音）'
              : '音效：已靜音（點擊開啟）'}
          </button>
          <button
            type="button"
            className="api-btn wide"
            onClick={handleResetWorld}
          >
            重置深淵世界
          </button>
        </div>
        <div id="apiLog">
          {logs.map((entry) => (
            <div key={entry.id}>{entry.text}</div>
          ))}
        </div>
        <div id="fishStats" aria-label="各魚種數量統計">
          <div className="fish-stat-row">
            <span>無害小魚</span>
            <strong id="countMinnow">{hud.counts.minnow}</strong>
          </div>
          <div className="fish-stat-row">
            <span>微光水母</span>
            <strong id="countJellyfish">{hud.counts.jellyfish}</strong>
          </div>
          <div className="fish-stat-row">
            <span>巨顎變異魚</span>
            <strong id="countMutant">{hud.counts.mutant}</strong>
          </div>
          <div className="fish-stat-row">
            <span>電鰻蟲魚</span>
            <strong id="countWormfish">{hud.counts.wormfish}</strong>
          </div>
          <div className="fish-stat-row">
            <span>深淵巨魚</span>
            <strong id="countLeviathan">{hud.counts.leviathan}</strong>
          </div>
        </div>
      </div>

      <div id="helpHint" className="hud-panel">
        <div>
          <kbd>WASD</kbd> / <kbd>方向鍵</kbd> 潛航　<kbd>Shift</kbd> 消耗體力推進　
          <kbd>空白鍵</kbd> 靈光脈衝震懾　<kbd>M</kbd> 全屏地圖　<kbd>O</kbd> 沉浸模式
        </div>
        <div>
          連續 15 秒未受傷害會緩慢回血，中途受傷則中斷；頭燈光束照亮深淵，電鰻蟲魚怕光但發現獵物後會窮追不捨。
        </div>
      </div>

      <div
        ref={miniWrapRef}
        id="minimapWrap"
        className={`hud-panel${hud.isMapFullscreen ? ' fullscreen-map' : ''}`}
      >
        <canvas
          ref={miniCanvasRef}
          id="minimapCanvas"
          width={164}
          height={120}
        />
        <div id="minimapHint">
          <span>
            深淵全屏海圖（白箭頭：潛水員　紅點：深淵巨魚　灰點：殘骸　微點：小魚　亮點：警戒/狩獵生物）
          </span>
          <span>
            按 <kbd>M</kbd> 或 <kbd>Esc</kbd> 關閉
          </span>
        </div>
      </div>

      <div
        id="overlayModal"
        className={`${hud.endModal.open ? 'show' : ''}${
          hud.endModal.open && !hud.endModal.isVictory ? ' dead-instant' : ''
        }`}
        style={{
          display: hud.endModal.open ? 'flex' : 'none',
          opacity: hud.endModal.open ? 1 : 0,
        }}
      >
        {hud.endModal.open && !hud.endModal.isVictory && (
          <div id="deadPrompt" className="visible">
            <h2 className="dead-title">DEAD</h2>
            <p id="deadSub" className="dead-sub">
              {hud.endModal.subtitle}
            </p>
            <button
              id="restartBtn"
              type="button"
              onClick={handleResetWorld}
            >
              重新潛入
            </button>
          </div>
        )}

        {hud.endModal.open && hud.endModal.isVictory && (
          <div id="victoryCard" className="modal-card">
            <h2 id="modalTitle">{hud.endModal.title}</h2>
            <p id="modalDesc">{hud.endModal.subtitle}</p>
            <button
              id="victoryRestartBtn"
              type="button"
              onClick={handleResetWorld}
            >
              重新潛入
            </button>
          </div>
        )}
      </div>
    </>
  );
}

