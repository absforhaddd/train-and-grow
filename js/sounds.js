/**
 * Train and Grow - Web Audio API Tactile Chess Sound Synthesizer
 * Zero external audio files, zero latency, Android/iOS unlock-safe.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'tg_chess_sound_muted';

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      try {
        this.muted = localStorage.getItem(STORAGE_KEY) === '1';
      } catch (_) {}
    }

    _ensureCtx() {
      if (this.muted) return null;
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    unlock() {
      this._ensureCtx();
    }

    isMuted() {
      return this.muted;
    }

    setMuted(flag) {
      this.muted = !!flag;
      try {
        localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0');
      } catch (_) {}
      return this.muted;
    }

    toggleMute() {
      return this.setMuted(!this.muted);
    }

    _woodTap(ctx, startTime, freqStart, freqEnd, gainPeak, duration) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqStart, startTime);
      osc.frequency.exponentialRampToValueAtTime(freqEnd, startTime + duration);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    }

    _tone(ctx, startTime, type, freq, gainPeak, duration) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    }

    play(name) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;

      switch (name) {
        case 'move':
          this._woodTap(ctx, now, 230, 88, 0.24, 0.075);
          break;
        case 'capture':
          this._woodTap(ctx, now, 340, 95, 0.30, 0.085);
          this._woodTap(ctx, now + 0.028, 175, 65, 0.22, 0.09);
          break;
        case 'castle':
          this._woodTap(ctx, now, 240, 90, 0.22, 0.07);
          this._woodTap(ctx, now + 0.095, 280, 96, 0.24, 0.075);
          break;
        case 'check':
          this._woodTap(ctx, now, 260, 92, 0.22, 0.07);
          this._tone(ctx, now + 0.02, 'sine', 660, 0.16, 0.18);
          this._tone(ctx, now + 0.09, 'sine', 880, 0.12, 0.22);
          break;
        case 'promote':
          this._tone(ctx, now, 'triangle', 523.25, 0.16, 0.12);
          this._tone(ctx, now + 0.08, 'triangle', 659.25, 0.18, 0.14);
          this._tone(ctx, now + 0.16, 'triangle', 783.99, 0.20, 0.24);
          break;
        case 'gameStart':
          this._tone(ctx, now, 'sine', 440, 0.12, 0.12);
          this._tone(ctx, now + 0.10, 'sine', 554.37, 0.15, 0.20);
          break;
        case 'victory':
          this._tone(ctx, now, 'triangle', 523.25, 0.16, 0.16);
          this._tone(ctx, now + 0.11, 'triangle', 659.25, 0.18, 0.16);
          this._tone(ctx, now + 0.22, 'triangle', 783.99, 0.20, 0.18);
          this._tone(ctx, now + 0.34, 'triangle', 1046.5, 0.22, 0.34);
          break;
        case 'defeat':
          this._tone(ctx, now, 'sine', 392.0, 0.14, 0.18);
          this._tone(ctx, now + 0.14, 'sine', 349.23, 0.14, 0.20);
          this._tone(ctx, now + 0.28, 'sine', 293.66, 0.16, 0.36);
          break;
        case 'draw':
          this._tone(ctx, now, 'sine', 440, 0.12, 0.18);
          this._tone(ctx, now + 0.14, 'sine', 440, 0.12, 0.24);
          break;
        case 'hint':
          this._tone(ctx, now, 'sine', 740, 0.10, 0.14);
          this._tone(ctx, now + 0.07, 'sine', 987.77, 0.12, 0.20);
          break;
        case 'illegal':
          this._tone(ctx, now, 'sawtooth', 140, 0.08, 0.10);
          break;
        default:
          this._woodTap(ctx, now, 220, 88, 0.20, 0.07);
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SoundEngine };
  } else {
    root.SoundEngine = SoundEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
