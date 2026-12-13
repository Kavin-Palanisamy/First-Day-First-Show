class TheatreAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = false;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public unlockAndEnable(nextState?: boolean): boolean {
    const target = nextState ?? !this.enabled;
    if (target && typeof window !== 'undefined') {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor && !this.ctx) {
        this.ctx = new AudioCtor();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    }
    this.enabled = target;
    return this.enabled;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    gainPeak: number,
    freqEnd?: number,
  ): void {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public playBidTick(): void {
    this.playTone(540, 0.08, 'triangle', 0.14, 720);
  }

  public playHeartbeat(): void {
    this.playTone(72, 0.16, 'sine', 0.22, 46);
  }

  public playSoldBell(): void {
    if (!this.enabled || !this.ctx) return;
    this.playTone(660, 0.28, 'triangle', 0.18, 660);
    setTimeout(() => this.playTone(880, 0.36, 'triangle', 0.16, 880), 90);
  }

  public playUnsoldThud(): void {
    this.playTone(140, 0.22, 'sawtooth', 0.1, 70);
  }
}

export const theatreAudio = new TheatreAudioEngine();
