/**
 * Train and Grow — Authentic Wooden Chess Sound Engine
 * Uses real open-source wooden chess audio recordings (assets/sounds/*.mp3)
 * decoded via Web Audio API for zero-latency playback, with HTML5 Audio fallback.
 */

const ChessSounds = (() => {
  const STORAGE_KEY = 'tg_sound_enabled';
  let enabled = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'false') enabled = false;
  } catch (_) {}

  const SOUND_FILES = {
    move:    'assets/sounds/move.mp3',
    capture: 'assets/sounds/capture.mp3',
    check:   'assets/sounds/check.mp3',
    castle:  'assets/sounds/castle.mp3',
    promote: 'assets/sounds/promote.mp3',
    notify:  'assets/sounds/notify.mp3',
    select:  'assets/sounds/select.mp3',
    illegal: 'assets/sounds/illegal.mp3',
  };

  let audioCtx = null;
  const buffers = Object.create(null);
  const loading = Object.create(null);
  const htmlAudioPool = Object.create(null);
  let preloaded = false;

  function getCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function preloadAll() {
    if (preloaded) return;
    preloaded = true;
    Object.keys(SOUND_FILES).forEach((key) => {
      loadBuffer(key);
      // Warm HTML5 Audio fallback
      try {
        const a = new Audio(SOUND_FILES[key]);
        a.preload = 'auto';
        htmlAudioPool[key] = a;
      } catch (_) {}
    });
  }

  async function loadBuffer(key) {
    if (buffers[key] || loading[key]) return buffers[key] || null;
    const url = SOUND_FILES[key];
    if (!url) return null;
    loading[key] = true;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const arr = await res.arrayBuffer();
      const ctx = getCtx();
      if (ctx) {
        buffers[key] = await ctx.decodeAudioData(arr.slice(0));
      }
    } catch (_) {
      // Fallback to HTML5 Audio will handle playback
    } finally {
      loading[key] = false;
    }
    return buffers[key] || null;
  }

  function playKey(key, volume = 0.85) {
    if (!enabled) return;
    if (!preloaded) preloadAll();

    const ctx = getCtx();
    const buf = buffers[key];
    if (ctx && buf) {
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(volume, ctx.currentTime);
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0);
        return;
      } catch (_) {}
    }

    // Fallback to HTML5 Audio (cloneNode allows overlapping rapid playback)
    try {
      const base = htmlAudioPool[key] || new Audio(SOUND_FILES[key]);
      const inst = base.cloneNode();
      inst.volume = Math.max(0, Math.min(1, volume));
      inst.play().catch(() => {});
      // Also kick off Web Audio decode for future zero-latency plays
      if (!buffers[key] && !loading[key]) loadBuffer(key);
    } catch (_) {}
  }

  function unlock() {
    getCtx();
    preloadAll();
  }

  // Unlock & preload silently on first user gesture
  if (typeof window !== 'undefined') {
    const onceUnlock = () => {
      unlock();
      window.removeEventListener('pointerdown', onceUnlock);
      window.removeEventListener('keydown', onceUnlock);
    };
    window.addEventListener('pointerdown', onceUnlock, { passive: true });
    window.addEventListener('keydown', onceUnlock, { passive: true });
  }

  function isEnabled() {
    return enabled;
  }

  function setEnabled(val) {
    enabled = !!val;
    try {
      localStorage.setItem(STORAGE_KEY, String(enabled));
    } catch (_) {}
  }

  function toggle() {
    setEnabled(!enabled);
    if (enabled) playSelect();
    return enabled;
  }

  // Event-specific wooden chess sound methods
  function playMove()      { playKey('move', 0.90); }
  function playCapture()   { playKey('capture', 0.95); }
  function playCastle()    { playKey('castle', 0.92); }
  function playCheck()     { playKey('check', 0.95); }
  function playPromote()   { playKey('promote', 0.88); }
  function playGameStart() { playKey('notify', 0.72); }
  function playGameOver()  { playKey('notify', 0.82); }
  function playWin()       { playKey('notify', 0.85); }
  function playLose()      { playKey('notify', 0.75); }
  function playDraw()      { playKey('notify', 0.75); }
  function playIllegal()   { playKey('illegal', 0.42); }
  function playSelect()    { playKey('select', 0.28); }
  function playUndo()      { playKey('select', 0.40); }
  function playHint()      { playKey('promote', 0.55); }
  function playClick()     { playKey('select', 0.18); }

  function playForMove(moveObj, isCheck) {
    if (!moveObj) {
      playMove();
      return;
    }
    if (isCheck) {
      playCheck();
    } else if (moveObj.promotion) {
      playPromote();
    } else if (moveObj.flags && (moveObj.flags.includes('k') || moveObj.flags.includes('q'))) {
      playCastle();
    } else if (moveObj.captured || (moveObj.flags && (moveObj.flags.includes('c') || moveObj.flags.includes('e')))) {
      playCapture();
    } else {
      playMove();
    }
  }


  function play(name) {
    switch (name) {
      case 'move':      return playMove();
      case 'capture':   return playCapture();
      case 'castle':    return playCastle();
      case 'check':     return playCheck();
      case 'promote':   return playPromote();
      case 'gameStart': return playGameStart();
      case 'victory':   return playWin();
      case 'defeat':    return playLose();
      case 'draw':      return playDraw();
      case 'gameOver':  return playGameOver();
      case 'illegal':   return playIllegal();
      case 'select':    return playSelect();
      case 'undo':      return playUndo();
      case 'hint':      return playHint();
      case 'click':     return playClick();
      default:          return playMove();
    }
  }

  return {
    play,
    isEnabled,
    setEnabled,
    toggle,
    unlock,
    preloadAll,
    playMove,
    playCapture,
    playCastle,
    playCheck,
    playPromote,
    playGameStart,
    playGameOver,
    playWin,
    playLose,
    playDraw,
    playIllegal,
    playSelect,
    playUndo,
    playHint,
    playClick,
    playForMove,
  };
})();

if (typeof window !== 'undefined') window.ChessSounds = ChessSounds;


class SoundEngine {
  play(name) { return ChessSounds.play(name); }
  unlock() { return ChessSounds.unlock(); }
  isMuted() { return !ChessSounds.isEnabled(); }
  toggleMute() { ChessSounds.toggle(); return !ChessSounds.isEnabled(); }
  setMuted(m) { ChessSounds.setEnabled(!m); }
}
if (typeof window !== 'undefined') window.SoundEngine = SoundEngine;
