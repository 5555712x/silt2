export interface AudioCallbacks {
  onLog?: (msg: string) => void;
  onStatusChange?: (enabled: boolean) => void;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class AbyssAudioEngine {
  ctx: AudioContext | null = null;
  enabled = false;
  initialized = false;
  masterGain: GainNode | null = null;
  droneOscA: OscillatorNode | null = null;
  droneFilter: BiquadFilterNode | null = null;
  droneGain: GainNode | null = null;
  waterFilter: BiquadFilterNode | null = null;
  waterGain: GainNode | null = null;
  bubbleTimer = 0;
  heartbeatTimer = 0;
  lastHeartbeatTime = -1;
  private callbacks: AudioCallbacks = {};

  setCallbacks(callbacks: AudioCallbacks): void {
    this.callbacks = callbacks;
  }

  init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended' && this.enabled) {
        this.ctx.resume().catch(() => {});
      }
      this.enabled = true;
      this.callbacks.onStatusChange?.(this.enabled);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const actx = new AudioCtx();
      this.ctx = actx;

      const master = actx.createGain();
      master.gain.value = 0.72;
      master.connect(actx.destination);
      this.masterGain = master;

      const droneFilter = actx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.value = 95;
      droneFilter.Q.value = 3.2;

      const droneGain = actx.createGain();
      droneGain.gain.value = 0.16;

      const oscA = actx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 41.2;

      const oscB = actx.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.value = 61.74;

      const lfo = actx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      const lfoGain = actx.createGain();
      lfoGain.gain.value = 32;
      lfo.connect(lfoGain);
      lfoGain.connect(droneFilter.frequency);

      oscA.connect(droneFilter);
      oscB.connect(droneFilter);
      droneFilter.connect(droneGain);
      droneGain.connect(master);

      oscA.start();
      oscB.start();
      lfo.start();

      this.droneOscA = oscA;
      this.droneFilter = droneFilter;
      this.droneGain = droneGain;

      const bufferSize = actx.sampleRate * 2;
      const noiseBuffer = actx.createBuffer(1, bufferSize, actx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
      }

      const waterSource = actx.createBufferSource();
      waterSource.buffer = noiseBuffer;
      waterSource.loop = true;

      const waterFilter = actx.createBiquadFilter();
      waterFilter.type = 'bandpass';
      waterFilter.frequency.value = 260;
      waterFilter.Q.value = 0.7;

      const waterGain = actx.createGain();
      waterGain.gain.value = 0.06;

      waterSource.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(master);
      waterSource.start();

      this.waterFilter = waterFilter;
      this.waterGain = waterGain;
      this.initialized = true;
      this.enabled = true;
      this.callbacks.onStatusChange?.(this.enabled);
      this.callbacks.onLog?.('深海低鳴、水流與氣泡音效已啟動');
    } catch {
      this.callbacks.onLog?.('音效初始化受限，請再次點擊畫面或按鈕');
    }
  }

  toggle(): void {
    if (!this.initialized) {
      this.init();
      return;
    }
    this.enabled = !this.enabled;
    if (this.ctx) {
      if (this.enabled && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(this.enabled ? 0.72 : 0.0, this.ctx.currentTime, 0.08);
      }
    }
    this.callbacks.onStatusChange?.(this.enabled);
    this.callbacks.onLog?.(this.enabled ? '音效已開啟' : '音效已靜音');
  }

  playBubble(pitchMultiplier = 1, volume = 0.12): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    const startFreq = randRange(360, 740) * pitchMultiplier;
    const endFreq = startFreq * randRange(1.45, 2.15);
    const dur = randRange(0.055, 0.12);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), now + dur);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playPulseSound(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.65);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.7);
  }

  playPickupSound(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playBubble(1.25, 0.14);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playHitSound(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const dur = 0.42;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.86 + white * 0.14;
      ch[i] = (lp * 1.4 + white * 0.22) * env;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(165, now + dur);

    const bleedGain = this.ctx.createGain();
    bleedGain.gain.setValueAtTime(0.001, now);
    bleedGain.gain.linearRampToValueAtTime(0.32, now + 0.04);
    bleedGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noiseSrc.connect(filter);
    filter.connect(bleedGain);
    bleedGain.connect(this.masterGain);
    noiseSrc.start(now);
    noiseSrc.stop(now + dur + 0.02);

    const pulseOsc = this.ctx.createOscillator();
    const pulseGain = this.ctx.createGain();
    pulseOsc.type = 'sine';
    pulseOsc.frequency.setValueAtTime(92, now);
    pulseOsc.frequency.exponentialRampToValueAtTime(36, now + 0.36);

    pulseGain.gain.setValueAtTime(0.18, now);
    pulseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    pulseOsc.connect(pulseGain);
    pulseGain.connect(this.masterGain);
    pulseOsc.start(now);
    pulseOsc.stop(now + 0.4);
  }

  playHeartbeat(intensity = 1, gameEnded = false): void {
    if (!this.enabled || !this.ctx || !this.masterGain || gameEnded) return;
    const now = this.ctx.currentTime;
    this.lastHeartbeatTime = now;
    const amp = clamp(0.28 + intensity * 0.52, 0.25, 0.85);

    const osc1 = this.ctx.createOscillator();
    const gain1 = this.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(68 + intensity * 14, now);
    osc1.frequency.exponentialRampToValueAtTime(28, now + 0.14);

    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.linearRampToValueAtTime(amp, now + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc1.connect(gain1);
    gain1.connect(this.masterGain);
    osc1.start(now);
    osc1.stop(now + 0.18);

    const dubStart = now + 0.165;
    const osc2 = this.ctx.createOscillator();
    const gain2 = this.ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(58 + intensity * 12, dubStart);
    osc2.frequency.exponentialRampToValueAtTime(25, dubStart + 0.13);

    gain2.gain.setValueAtTime(0.001, dubStart);
    gain2.gain.linearRampToValueAtTime(amp * 0.72, dubStart + 0.014);
    gain2.gain.exponentialRampToValueAtTime(0.001, dubStart + 0.15);

    osc2.connect(gain2);
    gain2.connect(this.masterGain);
    osc2.start(dubStart);
    osc2.stop(dubStart + 0.17);
  }

  playRockImpactSound(distanceAttenuation = 1, impactRatio = 1): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const atten = clamp(distanceAttenuation, 0.08, 1);
    const power = clamp(impactRatio, 0.35, 1.35);
    const now = this.ctx.currentTime;

    const boomOsc = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(118 * (0.9 + power * 0.15), now);
    boomOsc.frequency.exponentialRampToValueAtTime(28, now + 0.34);

    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(0.55 * atten * power, now + 0.012);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    boomOsc.connect(boomGain);
    boomGain.connect(this.masterGain);
    boomOsc.start(now);
    boomOsc.stop(now + 0.38);

    const dur = 0.24;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 1.8);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.78 + white * 0.22;
      ch[i] = (lp * 1.6 + white * 0.35) * env;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = buf;

    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(520 * atten + 120, now);
    lowpass.frequency.exponentialRampToValueAtTime(95, now + dur);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.42 * atten * power, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noiseSrc.connect(lowpass);
    lowpass.connect(nGain);
    nGain.connect(this.masterGain);
    noiseSrc.start(now);
    noiseSrc.stop(now + dur + 0.02);
  }

  /**
   * 岩石在水中撞擊碎裂聲：低頻水下悶震 + 多段濾波碎石裂響 + 微弱氣泡逸散
   */
  playUnderwaterRockShatterSound(distanceAttenuation = 1): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const atten = clamp(distanceAttenuation, 0.12, 1);
    const now = this.ctx.currentTime;

    // 1. 深沉水下撞擊悶震
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(108, now);
    subOsc.frequency.exponentialRampToValueAtTime(22, now + 0.48);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.62 * atten, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 0.52);

    // 2. 多段水下碎石崩裂噪音（經低通濾波模擬水阻悶響）
    const crackOffsets = [0, 0.055, 0.13];
    for (let c = 0; c < crackOffsets.length; c++) {
      const startT = now + crackOffsets[c];
      const dur = 0.22 - c * 0.03;
      const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 1.55);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        const grit = Math.random() < 0.12 ? white * 0.85 : 0;
        ch[i] = (lp * 1.45 + grit) * env;
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const waterLP = this.ctx.createBiquadFilter();
      waterLP.type = 'lowpass';
      waterLP.Q.value = 2.1;
      waterLP.frequency.setValueAtTime((620 - c * 110) * atten + 110, startT);
      waterLP.frequency.exponentialRampToValueAtTime(85, startT + dur);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, startT);
      nGain.gain.linearRampToValueAtTime((0.46 - c * 0.08) * atten, startT + 0.01);
      nGain.gain.exponentialRampToValueAtTime(0.001, startT + dur);

      src.connect(waterLP);
      waterLP.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(startT);
      src.stop(startT + dur + 0.02);
    }

    // 3. 岩石崩解帶出的水下氣泡聲
    for (let b = 0; b < 3; b++) {
      this.playBubble(randRange(0.45, 0.85), 0.075 * atten);
    }
  }

  /**
   * 低沉咬合聲：被深淵巨魚吞噬或被掠食者攻擊時的重顎咬下音效
   */
  playBiteSound(heavy = false): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const dur = heavy ? 0.44 : 0.28;

    // 巨顎閉合低頻衝擊
    const jawOsc = this.ctx.createOscillator();
    const jawSub = this.ctx.createOscillator();
    const jawFilter = this.ctx.createBiquadFilter();
    const jawGain = this.ctx.createGain();

    jawOsc.type = 'sawtooth';
    jawOsc.frequency.setValueAtTime(heavy ? 88 : 118, now);
    jawOsc.frequency.exponentialRampToValueAtTime(heavy ? 24 : 32, now + dur * 0.85);

    jawSub.type = 'sine';
    jawSub.frequency.setValueAtTime(heavy ? 64 : 84, now);
    jawSub.frequency.exponentialRampToValueAtTime(20, now + dur);

    jawFilter.type = 'lowpass';
    jawFilter.Q.value = 2.6;
    jawFilter.frequency.setValueAtTime(heavy ? 280 : 360, now);
    jawFilter.frequency.exponentialRampToValueAtTime(58, now + dur);

    jawGain.gain.setValueAtTime(0.001, now);
    jawGain.gain.linearRampToValueAtTime(heavy ? 0.58 : 0.42, now + 0.012);
    jawGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    jawOsc.connect(jawFilter);
    jawSub.connect(jawFilter);
    jawFilter.connect(jawGain);
    jawGain.connect(this.masterGain);

    jawOsc.start(now);
    jawSub.start(now);
    jawOsc.stop(now + dur + 0.03);
    jawSub.stop(now + dur + 0.03);

    // 咬合瞬間的悶重撕咬噪響
    const snapDur = heavy ? 0.22 : 0.15;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * snapDur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 2.0);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.8 + white * 0.2;
      ch[i] = (lp * 1.5 + white * 0.28) * env;
    }

    const snapSrc = this.ctx.createBufferSource();
    snapSrc.buffer = buf;

    const snapFilter = this.ctx.createBiquadFilter();
    snapFilter.type = 'bandpass';
    snapFilter.Q.value = 1.6;
    snapFilter.frequency.setValueAtTime(heavy ? 240 : 320, now);
    snapFilter.frequency.exponentialRampToValueAtTime(75, now + snapDur);

    const snapGain = this.ctx.createGain();
    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.linearRampToValueAtTime(heavy ? 0.45 : 0.3, now + 0.008);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + snapDur);

    snapSrc.connect(snapFilter);
    snapFilter.connect(snapGain);
    snapGain.connect(this.masterGain);
    snapSrc.start(now);
    snapSrc.stop(now + snapDur + 0.02);
  }

  /**
   * 進入深淵巨魚領域時的持續性低頻駭人低鳴（穩定持續輸出至少 5 秒以上，仿深海巨鯨低沉長鳴）
   */
  playLeviathanDomainGroan(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    const dur = 6.2;

    // 低通濾波器：整個 5 秒持續期維持穩定的深海低頻厚度，僅在最後 1 秒緩慢收暗
    const busFilter = this.ctx.createBiquadFilter();
    busFilter.type = 'lowpass';
    busFilter.Q.value = 2.6;
    busFilter.frequency.setValueAtTime(145, now);
    busFilter.frequency.linearRampToValueAtTime(185, now + 0.8);
    busFilter.frequency.linearRampToValueAtTime(155, now + 5.1);
    busFilter.frequency.linearRampToValueAtTime(92, now + dur);

    // 胸腔共振帶通（105~130Hz 集中低頻存在感）
    const formantPeak = this.ctx.createBiquadFilter();
    formantPeak.type = 'bandpass';
    formantPeak.Q.value = 1.4;
    formantPeak.frequency.setValueAtTime(112, now);
    formantPeak.frequency.linearRampToValueAtTime(126, now + 1.8);
    formantPeak.frequency.linearRampToValueAtTime(94, now + 5.2);
    formantPeak.frequency.linearRampToValueAtTime(72, now + dur);

    // 音量包絡：0.5s 漸強後穩定持續輸出至 5.2s（避免指數衰減導致「一下子就沒了」），最後 1s 漸弱
    const masterGroan = this.ctx.createGain();
    masterGroan.gain.setValueAtTime(0.001, now);
    masterGroan.gain.linearRampToValueAtTime(0.72, now + 0.55);
    masterGroan.gain.linearRampToValueAtTime(0.68, now + 2.8);
    masterGroan.gain.linearRampToValueAtTime(0.60, now + 5.15);
    masterGroan.gain.linearRampToValueAtTime(0.08, now + 5.85);
    masterGroan.gain.exponentialRampToValueAtTime(0.001, now + dur);

    // 1. 深沉超低頻基音層（46Hz -> 36Hz 穩定持續壓迫）
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(46, now);
    subOsc.frequency.linearRampToValueAtTime(41, now + 2.8);
    subOsc.frequency.linearRampToValueAtTime(35, now + 5.4);
    subOsc.frequency.linearRampToValueAtTime(31, now + dur);

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.78;

    // 2. 低頻主共鳴雙聲道（78~60Hz 微失諧，營造厚實持續的巨獸喉鳴）
    const whaleOscA = this.ctx.createOscillator();
    whaleOscA.type = 'sawtooth';
    whaleOscA.frequency.setValueAtTime(82, now);
    whaleOscA.frequency.linearRampToValueAtTime(74, now + 2.8);
    whaleOscA.frequency.linearRampToValueAtTime(64, now + 5.4);
    whaleOscA.frequency.linearRampToValueAtTime(56, now + dur);

    const whaleOscB = this.ctx.createOscillator();
    whaleOscB.type = 'sawtooth';
    whaleOscB.frequency.setValueAtTime(83.6, now);
    whaleOscB.frequency.linearRampToValueAtTime(75.4, now + 2.8);
    whaleOscB.frequency.linearRampToValueAtTime(65.2, now + 5.4);
    whaleOscB.frequency.linearRampToValueAtTime(57.1, now + dur);

    const whaleGain = this.ctx.createGain();
    whaleGain.gain.value = 0.52;

    // 3. 陰森低沉次泛音層（118Hz -> 92Hz，增加詭異壓迫厚度但不刺耳）
    const eerieOsc = this.ctx.createOscillator();
    eerieOsc.type = 'triangle';
    eerieOsc.frequency.setValueAtTime(118, now);
    eerieOsc.frequency.linearRampToValueAtTime(106, now + 2.8);
    eerieOsc.frequency.linearRampToValueAtTime(92, now + 5.4);
    eerieOsc.frequency.linearRampToValueAtTime(80, now + dur);

    const eerieGain = this.ctx.createGain();
    eerieGain.gain.value = 0.28;

    // 4. 緩慢水壓呼吸震顫 LFO（1.45Hz 低頻脈動）
    const vibLfo = this.ctx.createOscillator();
    vibLfo.type = 'sine';
    vibLfo.frequency.value = 1.45;

    const vibPitchDepth = this.ctx.createGain();
    vibPitchDepth.gain.value = 1.8;
    vibLfo.connect(vibPitchDepth);
    vibPitchDepth.connect(whaleOscA.frequency);
    vibPitchDepth.connect(whaleOscB.frequency);
    vibPitchDepth.connect(eerieOsc.frequency);

    const vibFilterDepth = this.ctx.createGain();
    vibFilterDepth.gain.value = 22;
    vibLfo.connect(vibFilterDepth);
    vibFilterDepth.connect(busFilter.frequency);

    // 5. 深海回音延遲（自然延伸長鳴尾韻）
    const echoDelay = this.ctx.createDelay(1.0);
    echoDelay.delayTime.value = 0.45;
    const echoGain = this.ctx.createGain();
    echoGain.gain.value = 0.24;

    subOsc.connect(subGain);
    subGain.connect(masterGroan);

    whaleOscA.connect(whaleGain);
    whaleOscB.connect(whaleGain);
    eerieOsc.connect(eerieGain);

    whaleGain.connect(busFilter);
    eerieGain.connect(busFilter);
    whaleGain.connect(formantPeak);

    busFilter.connect(masterGroan);
    formantPeak.connect(masterGroan);

    masterGroan.connect(this.masterGain);
    masterGroan.connect(echoDelay);
    echoDelay.connect(echoGain);
    echoGain.connect(this.masterGain);

    subOsc.start(now);
    whaleOscA.start(now);
    whaleOscB.start(now);
    eerieOsc.start(now);
    vibLfo.start(now);

    subOsc.stop(now + dur + 0.08);
    whaleOscA.stop(now + dur + 0.08);
    whaleOscB.stop(now + dur + 0.08);
    eerieOsc.stop(now + dur + 0.08);
    vibLfo.stop(now + dur + 0.08);
  }

  update(
    dt: number,
    params: {
      diverVx: number;
      diverVy: number;
      diverX: number;
      diverY: number;
      diverHp: number;
      diverMaxHp: number;
      isSprintingKey: boolean;
      gameEnded: boolean;
      threats: Array<{ x: number; y: number }>;
    }
  ): void {
    if (!this.enabled || !this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const speed = Math.hypot(params.diverVx, params.diverVy);
    const speedNorm = clamp(speed / 320, 0, 1);

    let threatLevel = 0;
    for (const w of params.threats) {
      const d = Math.hypot(w.x - params.diverX, w.y - params.diverY);
      if (d < 360) {
        threatLevel = Math.max(threatLevel, 1 - d / 360);
      }
    }

    if (this.droneGain && this.droneFilter && this.droneOscA) {
      this.droneGain.gain.setTargetAtTime(0.14 + threatLevel * 0.16, now, 0.25);
      this.droneFilter.frequency.setTargetAtTime(85 + threatLevel * 75, now, 0.25);
      this.droneOscA.frequency.setTargetAtTime(41.2 - threatLevel * 4.5, now, 0.3);
    }

    if (this.waterGain && this.waterFilter) {
      this.waterGain.gain.setTargetAtTime(0.045 + speedNorm * 0.19, now, 0.12);
      this.waterFilter.frequency.setTargetAtTime(210 + speedNorm * 540, now, 0.12);
    }

    this.bubbleTimer -= dt;
    const isMoving = speed > 28;
    const isSprinting = params.isSprintingKey && isMoving;
    if (this.bubbleTimer <= 0) {
      if (isSprinting) {
        this.playBubble(randRange(0.9, 1.45), 0.11);
        this.bubbleTimer = randRange(0.06, 0.13);
      } else if (isMoving) {
        this.playBubble(randRange(0.8, 1.2), 0.055);
        this.bubbleTimer = randRange(0.22, 0.42);
      } else if (Math.random() < 0.35) {
        this.playBubble(randRange(1.1, 1.6), 0.035);
        this.bubbleTimer = randRange(0.55, 1.15);
      } else {
        this.bubbleTimer = 0.35;
      }
    }

    const hpRatio = clamp(params.diverHp / Math.max(1, params.diverMaxHp), 0, 1);
    if (!params.gameEnded && hpRatio < 0.75) {
      const lowHpSeverity = clamp((0.75 - hpRatio) / 0.75, 0, 1);
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.playHeartbeat(lowHpSeverity, params.gameEnded);
        this.heartbeatTimer = clamp(1.15 - lowHpSeverity * 0.69, 0.45, 1.2);
      }
    } else {
      this.heartbeatTimer = 0.25;
    }
  }

  destroy(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
    this.enabled = false;
  }
}
