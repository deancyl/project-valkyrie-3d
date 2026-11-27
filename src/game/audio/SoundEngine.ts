/**
 * 现代战争 / 孤岛惊魂 5 写实战术 Web Audio 声音合成引擎
 * 零外部音频文件依赖，多层物理合成实弹枪声（瞬态爆裂 + 枪机机械声 + 山谷回声）、
 * 现代战争标志性 Hitmarker/爆头钢盔碎裂声、脚步声、开镜织物声、落地冲击声与战地节奏音轨
 */

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private isBgmPlaying = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private isMuted = false;

  public init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    this.ctx = new AudioContextClass();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(0.85, this.ctx.currentTime);
    this.masterGain.connect(this.ctx.destination);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
    this.sfxGain.connect(this.masterGain);

    this.bgmGain = this.ctx.createGain();
    this.bgmGain.gain.setValueAtTime(0.28, this.ctx.currentTime);
    this.bgmGain.connect(this.masterGain);
  }

  public resume(): void {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /**
   * 现代战争 / 孤岛惊魂 5 多层实弹枪声合成 (含瞬态爆裂 + 枪机机械 + 山谷尾音 + 可选距离衰减)
   */
  public playGunshot(
    type: 'ar' | 'sg' | 'railgun' | 'plasma' | 'pistol' | 'smg',
    volumeScale = 1.0
  ): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const scale = Math.max(0.05, Math.min(1.0, volumeScale));
    let outNode: GainNode = this.sfxGain;
    if (scale < 0.99) {
      outNode = this.ctx.createGain();
      outNode.gain.setValueAtTime(scale, now);
      outNode.connect(this.sfxGain);
    }

    switch (type) {
      case 'ar': {
        // M4A1 5.56mm：干脆清冽的高压枪口裂爆 + 枪机复进金属声 + 短山谷尾音
        const punch = this.ctx.createOscillator();
        const punchGain = this.ctx.createGain();
        punch.type = 'triangle';
        punch.frequency.setValueAtTime(210, now);
        punch.frequency.exponentialRampToValueAtTime(48, now + 0.065);
        punchGain.gain.setValueAtTime(0.95, now);
        punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        punch.connect(punchGain);
        punchGain.connect(outNode);
        punch.start(now);
        punch.stop(now + 0.08);

        // 高频弹头超音速爆裂
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.createNoiseBuffer(0.09);
        const crackFilter = this.ctx.createBiquadFilter();
        crackFilter.type = 'bandpass';
        crackFilter.frequency.setValueAtTime(2600 + (Math.random() - 0.5) * 350, now);
        crackFilter.Q.setValueAtTime(1.1, now);
        const crackGain = this.ctx.createGain();
        crackGain.gain.setValueAtTime(1.05, now);
        crackGain.gain.exponentialRampToValueAtTime(0.008, now + 0.09);
        crack.connect(crackFilter);
        crackFilter.connect(crackGain);
        crackGain.connect(outNode);
        crack.start(now);
        crack.stop(now + 0.09);

        // 山谷室外尾音回响
        this.playOutdoorTail(now + 0.035, 0.22, 950, 0.22, outNode);
        // 枪机机械声
        this.playClick(now + 0.025, 3400, 0.02, 0.16, outNode);
        break;
      }

      case 'sg': {
        // M870 12G：低频轰鸣 + 宽频散射炮口炸裂 + 0.24s 后泵动拉栓 "咔嚓"
        const boom = this.ctx.createOscillator();
        const boomGain = this.ctx.createGain();
        boom.type = 'sine';
        boom.frequency.setValueAtTime(175, now);
        boom.frequency.exponentialRampToValueAtTime(26, now + 0.24);
        boomGain.gain.setValueAtTime(1.35, now);
        boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        boom.connect(boomGain);
        boomGain.connect(outNode);
        boom.start(now);
        boom.stop(now + 0.26);

        const blast = this.ctx.createBufferSource();
        blast.buffer = this.createNoiseBuffer(0.24);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1850, now);
        filter.frequency.exponentialRampToValueAtTime(220, now + 0.24);
        const blastGain = this.ctx.createGain();
        blastGain.gain.setValueAtTime(1.2, now);
        blastGain.gain.exponentialRampToValueAtTime(0.01, now + 0.24);
        blast.connect(filter);
        filter.connect(blastGain);
        blastGain.connect(outNode);
        blast.start(now);
        blast.stop(now + 0.24);

        this.playOutdoorTail(now + 0.05, 0.36, 720, 0.32, outNode);
        // 泵动拉栓 ch-chk
        this.playClick(now + 0.22, 1600, 0.035, 0.28, outNode);
        this.playClick(now + 0.31, 2100, 0.04, 0.32, outNode);
        break;
      }

      case 'railgun': {
        // AX-50 .50 BMG：重炮级低频胸腔震击 + 撕裂空气的超音速爆鸣 + 山谷悠长回荡 + 拉栓
        const sub = this.ctx.createOscillator();
        const subGain = this.ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(160, now);
        sub.frequency.exponentialRampToValueAtTime(24, now + 0.35);
        subGain.gain.setValueAtTime(1.4, now);
        subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        sub.connect(subGain);
        subGain.connect(outNode);
        sub.start(now);
        sub.stop(now + 0.38);

        const crack = this.ctx.createBufferSource();
        crack.buffer = this.createNoiseBuffer(0.3);
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(1900, now);
        hp.Q.setValueAtTime(0.8, now);
        const crackGain = this.ctx.createGain();
        crackGain.gain.setValueAtTime(1.25, now);
        crackGain.gain.exponentialRampToValueAtTime(0.005, now + 0.3);
        crack.connect(hp);
        hp.connect(crackGain);
        crackGain.connect(outNode);
        crack.start(now);
        crack.stop(now + 0.3);

        this.playOutdoorTail(now + 0.06, 0.55, 650, 0.42, outNode);
        // 狙击步枪拉栓退壳声
        this.playClick(now + 0.42, 1800, 0.035, 0.25, outNode);
        this.playClick(now + 0.54, 1300, 0.04, 0.25, outNode);
        this.playClick(now + 0.68, 2200, 0.035, 0.3, outNode);
        break;
      }

      case 'plasma': {
        // M32A1 40mm 榴弹发射器经典中空闷响 "Thoomp!"
        const thump = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(260, now);
        thump.frequency.exponentialRampToValueAtTime(52, now + 0.16);
        gain.gain.setValueAtTime(1.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        thump.connect(gain);
        gain.connect(outNode);
        thump.start(now);
        thump.stop(now + 0.18);

        const pop = this.ctx.createBufferSource();
        pop.buffer = this.createNoiseBuffer(0.11);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(520, now);
        bp.Q.setValueAtTime(2.5, now);
        const popGain = this.ctx.createGain();
        popGain.gain.setValueAtTime(0.75, now);
        popGain.gain.exponentialRampToValueAtTime(0.01, now + 0.11);
        pop.connect(bp);
        bp.connect(popGain);
        popGain.connect(outNode);
        pop.start(now);
        pop.stop(now + 0.11);
        break;
      }

      case 'pistol': {
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.createNoiseBuffer(0.065);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2200, now);
        bp.Q.setValueAtTime(1.8, now);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.75, now);
        g.gain.exponentialRampToValueAtTime(0.005, now + 0.065);
        crack.connect(bp);
        bp.connect(g);
        g.connect(outNode);
        crack.start(now);
        crack.stop(now + 0.065);
        this.playClick(now + 0.018, 3800, 0.015, 0.14, outNode);
        break;
      }

      case 'smg': {
        const bark = this.ctx.createBufferSource();
        bark.buffer = this.createNoiseBuffer(0.06);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1950 + (Math.random() - 0.5) * 260, now);
        bp.Q.setValueAtTime(1.4, now);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.82, now);
        g.gain.exponentialRampToValueAtTime(0.008, now + 0.06);
        bark.connect(bp);
        bp.connect(g);
        g.connect(outNode);
        bark.start(now);
        bark.stop(now + 0.06);
        this.playOutdoorTail(now + 0.02, 0.14, 780, 0.12, outNode);
        break;
      }
    }
  }

  private playOutdoorTail(
    startTime: number,
    duration: number,
    cutoff: number,
    volume: number,
    dest: AudioNode | null = this.sfxGain
  ): void {
    if (!this.ctx || !dest) return;
    const tail = this.ctx.createBufferSource();
    tail.buffer = this.createNoiseBuffer(duration);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff, startTime);
    lp.frequency.exponentialRampToValueAtTime(180, startTime + duration);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, startTime);
    g.gain.exponentialRampToValueAtTime(0.002, startTime + duration);
    tail.connect(lp);
    lp.connect(g);
    g.connect(dest);
    tail.start(startTime);
    tail.stop(startTime + duration);
  }

  /**
   * 现代战争标志性清脆 Hitmarker 咔哒声 + 爆头钢盔清脆碎裂 "叮咔!"
   */
  public playHitmarker(isCrit = false, isHeadshot = false): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;

    // 标志性短促白噪 tick
    const tick = this.ctx.createBufferSource();
    tick.buffer = this.createNoiseBuffer(0.035);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isHeadshot ? 4200 : isCrit ? 3200 : 2400, now);
    bp.Q.setValueAtTime(3.2, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isHeadshot ? 0.95 : isCrit ? 0.72 : 0.48, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    tick.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    tick.start(now);
    tick.stop(now + 0.035);

    if (isHeadshot) {
      // 爆头专属高频钢盔清脆回响 "DING!"
      const ding = this.ctx.createOscillator();
      const dg = this.ctx.createGain();
      ding.type = 'triangle';
      ding.frequency.setValueAtTime(2850, now);
      ding.frequency.exponentialRampToValueAtTime(3600, now + 0.06);
      dg.gain.setValueAtTime(0.65, now);
      dg.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      ding.connect(dg);
      dg.connect(this.sfxGain);
      ding.start(now);
      ding.stop(now + 0.11);
    }
  }

  public playHit(isHeadshot = false, isCrit = false): void {
    this.playHitmarker(isCrit, isHeadshot);
  }

  /**
   * 战术脚步声 (碎石泥土质感)
   */
  public playFootstep(isSprinting = false): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(0.065);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isSprinting ? 780 : 560, now);
    filter.Q.setValueAtTime(1.4, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isSprinting ? 0.24 : 0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.065);
  }

  /**
   * 落地重踏低频闷响
   */
  public playLandThump(intensity = 0.6): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.12);
    g.gain.setValueAtTime(0.42 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * 开镜举枪战术装备摩擦声
   */
  public playAdsCloth(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(0.08);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1400, now);
    hp.Q.setValueAtTime(2.0, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.08);
  }

  public playFreeze(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, now);
    osc.frequency.exponentialRampToValueAtTime(800, now + 0.35);
    gain.gain.setValueAtTime(0.7, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  public playIceShatter(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    [3200, 4400, 5600].forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.02);
      osc.frequency.exponentialRampToValueAtTime(600, now + 0.15);
      gain.gain.setValueAtTime(0.6, now + idx * 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + idx * 0.02);
      osc.stop(now + 0.18);
    });
  }

  public playEmp(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1600, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.7);
    gain.gain.setValueAtTime(1.1, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.8);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.8);
    this.playExplosion();
  }

  public playSlide(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const noise = this.createNoiseBuffer(0.36);
    const noiseNode = this.ctx.createBufferSource();
    noiseNode.buffer = noise;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(700, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.14);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.36);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.36);

    noiseNode.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noiseNode.start(now);
    noiseNode.stop(now + 0.36);
  }

  public playUpgrade(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const notes = [587.33, 739.99, 880.0, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      const t = now + idx * 0.05;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.38, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  public playReload(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    this.playClick(now, 1250, 0.04, 0.32);
    this.playClick(now + 0.45, 880, 0.06, 0.42);
    this.playClick(now + 0.85, 1650, 0.05, 0.5);
  }

  public playEmptyMag(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    this.playClick(this.ctx.currentTime, 920, 0.03, 0.5);
  }

  private playClick(
    time: number,
    freq: number,
    duration: number,
    volume: number,
    dest: AudioNode | null = this.sfxGain
  ): void {
    if (!this.ctx || !dest) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.4, time + duration);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + duration);
  }

  public playDash(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const noise = this.createNoiseBuffer(0.25);
    const noiseNode = this.ctx.createBufferSource();
    noiseNode.buffer = noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(300, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(200, now + 0.25);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
    noiseNode.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noiseNode.start(now);
    noiseNode.stop(now + 0.25);
  }

  public playExplosion(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(20, now + 0.58);
    subGain.gain.setValueAtTime(1.3, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.62);

    const noise = this.createNoiseBuffer(0.55);
    const noiseNode = this.ctx.createBufferSource();
    noiseNode.buffer = noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + 0.55);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(1.05, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.008, now + 0.55);
    noiseNode.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);
    noiseNode.start(now);
    noiseNode.stop(now + 0.55);
  }

  public playPickup(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      const t = now + idx * 0.04;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.3, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.1);
    });
  }

  public playBossAlert(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(220, now);
    osc2.frequency.setValueAtTime(311.13, now);
    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 1.2);
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.sfxGain);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 1.2);
    osc2.stop(now + 1.2);
  }

  public playBombBeep(urgent = false): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 3600 : 3200, now);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playFlashbang(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const burst = this.ctx.createBufferSource();
    burst.buffer = this.createNoiseBuffer(0.24);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.95, now);
    g.gain.exponentialRampToValueAtTime(0.004, now + 0.24);
    burst.connect(g);
    g.connect(this.sfxGain);
    burst.start(now);
    burst.stop(now + 0.24);

    const ring = this.ctx.createOscillator();
    const rg = this.ctx.createGain();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(4200, now);
    rg.gain.setValueAtTime(0.14, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    ring.connect(rg);
    rg.connect(this.sfxGain);
    ring.start(now);
    ring.stop(now + 1.12);
  }

  public playSmokeHiss(): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.createNoiseBuffer(0.8);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, now);
    bp.Q.setValueAtTime(0.7, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + 0.8);
    hiss.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    hiss.start(now);
    hiss.stop(now + 0.8);
  }

  public playRoundHorn(isWin: boolean): void {
    if (!this.ctx || !this.sfxGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const freqs = isWin ? [440, 554.37, 659.25] : [329.63, 277.18, 220];
    freqs.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      const t = now + idx * 0.11;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.35, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  public startBgm(): void {
    if (this.isBgmPlaying) return;
    this.resume();
    this.isBgmPlaying = true;
    this.bgmStep = 0;

    const tempo = 122;
    const stepInterval = ((60 / tempo) / 4) * 1000;

    // 现代战争低沉紧绷战术脉冲低音
    const bassline = [
      73.42, 73.42, 0, 73.42, 87.31, 0, 73.42, 0,
      65.41, 65.41, 0, 65.41, 82.41, 0, 73.42, 0,
    ];

    this.bgmTimer = window.setInterval(() => {
      if (!this.ctx || !this.bgmGain || this.isMuted || !this.isBgmPlaying) return;
      const now = this.ctx.currentTime;
      const step = this.bgmStep % 16;

      const bassFreq = bassline[step];
      if (bassFreq > 0) {
        const bOsc = this.ctx.createOscillator();
        const bGain = this.ctx.createGain();
        bOsc.type = 'sawtooth';
        bOsc.frequency.setValueAtTime(bassFreq, now);
        bGain.gain.setValueAtTime(0.18, now);
        bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        const bFilter = this.ctx.createBiquadFilter();
        bFilter.type = 'lowpass';
        bFilter.frequency.setValueAtTime(360, now);
        bOsc.connect(bFilter);
        bFilter.connect(bGain);
        bGain.connect(this.bgmGain);
        bOsc.start(now);
        bOsc.stop(now + 0.12);
      }

      if (step % 4 === 0) {
        const kOsc = this.ctx.createOscillator();
        const kGain = this.ctx.createGain();
        kOsc.frequency.setValueAtTime(115, now);
        kOsc.frequency.exponentialRampToValueAtTime(32, now + 0.09);
        kGain.gain.setValueAtTime(0.42, now);
        kGain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
        kOsc.connect(kGain);
        kGain.connect(this.bgmGain);
        kOsc.start(now);
        kOsc.stop(now + 0.1);
      }

      if (step === 4 || step === 12) {
        const sNoise = this.createNoiseBuffer(0.07);
        const sNode = this.ctx.createBufferSource();
        sNode.buffer = sNoise;
        const sGain = this.ctx.createGain();
        sGain.gain.setValueAtTime(0.18, now);
        sGain.gain.exponentialRampToValueAtTime(0.005, now + 0.07);
        const sFilter = this.ctx.createBiquadFilter();
        sFilter.type = 'highpass';
        sFilter.frequency.setValueAtTime(950, now);
        sNode.connect(sFilter);
        sFilter.connect(sGain);
        sGain.connect(this.bgmGain);
        sNode.start(now);
        sNode.stop(now + 0.07);
      }

      this.bgmStep++;
    }, stepInterval);
  }

  public stopBgm(): void {
    this.isBgmPlaying = false;
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private noiseCache = new Map<number, AudioBuffer>();

  private createNoiseBuffer(duration: number): AudioBuffer {
    if (!this.ctx) throw new Error('AudioContext not ready');
    const roundedDur = Math.round(duration * 100) / 100;
    if (this.noiseCache.has(roundedDur)) {
      return this.noiseCache.get(roundedDur)!;
    }
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = Math.floor(sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseCache.set(roundedDur, buffer);
    return buffer;
  }
}

export const sound = new SoundEngine();
