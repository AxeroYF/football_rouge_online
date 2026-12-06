/**
 * Pure-code Web Audio API lightweight sound synthesizer for 「猜球员」.
 * Zero external audio assets; soft, restrained tactical-broadcast cues.
 */

const STORAGE_KEY = 'ctSound';

function readMuted() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off';
  } catch {
    return false;
  }
}

function writeMuted(muted) {
  try {
    localStorage.setItem(STORAGE_KEY, muted ? 'off' : 'on');
  } catch {}
}

function createAudioEngine() {
  let ctx = null;
  let muted = readMuted();

  function ensureContext() {
    if (muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone({
    freq = 440,
    endFreq = null,
    type = 'sine',
    delay = 0,
    dur = 0.08,
    gain = 0.06,
    filterHz = null
  }) {
    const audio = ensureContext();
    if (!audio || audio.state === 'closed') return;
    try {
      const now = audio.currentTime + delay;
      const osc = audio.createOscillator();
      const env = audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq != null && endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
      }

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gain, now + Math.min(0.012, dur * 0.25));
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      if (filterHz) {
        const filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(filterHz, now);
        osc.connect(filter);
        filter.connect(env);
      } else {
        osc.connect(env);
      }

      env.connect(audio.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch {
      // Never let audio synthesis errors disrupt gameplay
    }
  }

  function unlock() {
    ensureContext();
  }

  function isMuted() {
    return muted;
  }

  function setMuted(next) {
    muted = !!next;
    writeMuted(muted);
    if (!muted) {
      ensureContext();
      tap();
    }
    return muted;
  }

  function toggle() {
    return setMuted(!muted);
  }

  function tap() {
    tone({ freq: 620, endFreq: 860, type: 'sine', dur: 0.04, gain: 0.042 });
  }

  function invite() {
    tone({ freq: 880, type: 'sine', delay: 0, dur: 0.075, gain: 0.048 });
    tone({ freq: 1174.66, type: 'sine', delay: 0.06, dur: 0.11, gain: 0.052 });
  }

  function join() {
    tone({ freq: 523.25, type: 'triangle', delay: 0, dur: 0.095, gain: 0.06, filterHz: 2400 });
    tone({ freq: 783.99, type: 'triangle', delay: 0.075, dur: 0.14, gain: 0.065, filterHz: 2800 });
  }

  function ready() {
    tone({ freq: 659.25, type: 'sine', delay: 0, dur: 0.07, gain: 0.052 });
    tone({ freq: 880, type: 'sine', delay: 0.055, dur: 0.11, gain: 0.058 });
  }

  function roundStart() {
    tone({ freq: 392, type: 'triangle', delay: 0, dur: 0.09, gain: 0.062, filterHz: 2200 });
    tone({ freq: 493.88, type: 'triangle', delay: 0.07, dur: 0.09, gain: 0.065, filterHz: 2400 });
    tone({ freq: 587.33, type: 'sine', delay: 0.14, dur: 0.16, gain: 0.07 });
  }

  function wrong() {
    tone({ freq: 196, endFreq: 132, type: 'triangle', delay: 0, dur: 0.13, gain: 0.075, filterHz: 680 });
  }

  function oppGuess() {
    tone({ freq: 440, endFreq: 392, type: 'sine', delay: 0, dur: 0.05, gain: 0.032 });
  }

  function pass() {
    tone({ freq: 330, endFreq: 246.94, type: 'sine', delay: 0, dur: 0.12, gain: 0.05 });
  }

  function clue() {
    tone({ freq: 880, type: 'sine', delay: 0, dur: 0.09, gain: 0.048 });
    tone({ freq: 1318.51, type: 'sine', delay: 0.08, dur: 0.16, gain: 0.054 });
  }

  function tick(sec) {
    const finalThree = sec <= 3;
    tone({
      freq: finalThree ? 1046.5 : 783.99,
      endFreq: finalThree ? 987.77 : 740,
      type: 'sine',
      dur: finalThree ? 0.048 : 0.032,
      gain: finalThree ? 0.055 : 0.034
    });
  }

  function winRound() {
    tone({ freq: 523.25, type: 'triangle', delay: 0, dur: 0.095, gain: 0.072, filterHz: 3200 });
    tone({ freq: 659.25, type: 'triangle', delay: 0.07, dur: 0.095, gain: 0.075, filterHz: 3400 });
    tone({ freq: 783.99, type: 'sine', delay: 0.14, dur: 0.11, gain: 0.078 });
    tone({ freq: 1046.5, type: 'sine', delay: 0.21, dur: 0.24, gain: 0.082 });
  }

  function loseRound() {
    tone({ freq: 329.63, type: 'triangle', delay: 0, dur: 0.11, gain: 0.058, filterHz: 1500 });
    tone({ freq: 261.63, type: 'triangle', delay: 0.095, dur: 0.18, gain: 0.058, filterHz: 1300 });
  }

  function timeout() {
    tone({ freq: 293.66, type: 'sine', delay: 0, dur: 0.11, gain: 0.052 });
    tone({ freq: 220, type: 'sine', delay: 0.11, dur: 0.2, gain: 0.055 });
  }

  function matchWin() {
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    notes.forEach((f, idx) => {
      tone({
        freq: f,
        type: idx < 3 ? 'triangle' : 'sine',
        delay: idx * 0.075,
        dur: idx === notes.length - 1 ? 0.34 : 0.12,
        gain: idx === notes.length - 1 ? 0.088 : 0.072,
        filterHz: 3600
      });
    });
  }

  function matchDraw() {
    tone({ freq: 523.25, type: 'triangle', delay: 0, dur: 0.12, gain: 0.058, filterHz: 2400 });
    tone({ freq: 659.25, type: 'sine', delay: 0.1, dur: 0.12, gain: 0.058 });
    tone({ freq: 587.33, type: 'sine', delay: 0.21, dur: 0.22, gain: 0.06 });
  }

  function matchLoss() {
    tone({ freq: 392, type: 'triangle', delay: 0, dur: 0.13, gain: 0.058, filterHz: 1700 });
    tone({ freq: 329.63, type: 'triangle', delay: 0.11, dur: 0.13, gain: 0.056, filterHz: 1500 });
    tone({ freq: 261.63, type: 'sine', delay: 0.22, dur: 0.24, gain: 0.058 });
  }

  return {
    unlock,
    isMuted,
    setMuted,
    toggle,
    tap,
    invite,
    join,
    ready,
    roundStart,
    wrong,
    oppGuess,
    pass,
    clue,
    tick,
    winRound,
    loseRound,
    timeout,
    matchWin,
    matchDraw,
    matchLoss
  };
}

export const sfx = createAudioEngine();
