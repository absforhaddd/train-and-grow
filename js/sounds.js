/**
 * Train and Grow — Custom Wooden Chess Sound Engine
 * Uses Forhad's curated chess audio recordings (assets/sounds/*.mp3)
 * decoded via Web Audio API for zero-latency playback, with HTML5 Audio fallback.
 * Menu/UI buttons remain silent (like Chess.com) so only authentic board actions play sound.
 */

const ChessSounds = (() => {
  const STORAGE_KEY = 'tg_sound_enabled';
  let enabled = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'false') enabled = false;
  } catch (_) {}

  const SOUND_FILES = {
    move:     'assets/sounds/move.mp3?v=3',
    capture:  'assets/sounds/capture.mp3?v=3',
    castle:   'assets/sounds/castle.mp3?v=3',
    check:    'assets/sounds/check.mp3?v=3',
    promote:  'assets/sounds/promote.mp3?v=3',
    illegal:  'assets/sounds/illegal.mp3?v=3',
    game_end: 'assets/sounds/game_end.mp3?v=3',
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

  function playKey(key, volume = 0.9) {
    if (!enabled) return;
    if (!SOUND_FILES[key]) return;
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
      if (!buffers[key] && !loading[key]) loadBuffer(key);
    } catch (_) {}
  }

  function unlock() {
    getCtx();
    preloadAll();
  }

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
    if (enabled) playKey('move', 0.55);
    return enabled;
  }

  // Authentic board-only sound methods (UI taps remain silent)
  function playMove()      { playKey('move', 0.92); }
  function playCapture()   { playKey('capture', 0.95); }
  function playCastle()    { playKey('castle', 0.92); }
  function playCheck()     { playKey('check', 0.95); }
  function playPromote()   { playKey('promote', 0.92); }
  function playIllegal()   { playKey('illegal', 0.78); }
  function playGameOver()  { playKey('game_end', 0.90); }
  function playWin()       { playKey('game_end', 0.90); }
  function playLose()      { playKey('game_end', 0.90); }
  function playDraw()      { playKey('game_end', 0.90); }
  function playUndo()      { playKey('move', 0.55); }

  // Silent UI interactions (no robotic beeps on menus/buttons)
  function playGameStart() {}
  function playSelect()    {}
  function playHint()      {}
  function playClick()     {}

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
      case 'illegal':   return playIllegal();
      case 'victory':   return playWin();
      case 'defeat':    return playLose();
      case 'draw':      return playDraw();
      case 'gameOver':  return playGameOver();
      case 'undo':      return playUndo();
      case 'gameStart': return playGameStart();
      case 'select':    return playSelect();
      case 'hint':      return playHint();
      case 'click':     return playClick();
      default:          return;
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
