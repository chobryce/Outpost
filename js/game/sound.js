// Synthesised board sounds (no audio files): a felt-and-wood "tock" for moves and a few cues.
let ctx = null;
let master = null;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Browsers only allow audio after a gesture.
window.addEventListener('pointerdown', () => ac(), { once: true, capture: true });
window.addEventListener('keydown', () => ac(), { once: true, capture: true });

let noiseBuf = null;
function noise(c) {
  if (noiseBuf) return noiseBuf;
  noiseBuf = c.createBuffer(1, c.sampleRate * 0.3, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

function tock(c, t, { freq = 1300, q = 4, gain = 0.6, decay = 0.07, body = 190 } = {}) {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + decay);
  src.connect(bp).connect(g).connect(master);
  src.start(t);
  src.stop(t + decay + 0.02);
  const o = c.createOscillator();
  o.frequency.setValueAtTime(body, t);
  o.frequency.exponentialRampToValueAtTime(body * 0.6, t + 0.06);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.55, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(t + 0.1);
}

function tone(c, t, freq, dur, gain = 0.2, type = 'sine') {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sound = {
  enabled: true,
  volume: 0.7,
  play(kind) {
    if (!this.enabled) return;
    const c = ac();
    if (!c || c.state !== 'running') return;
    master.gain.value = this.volume;
    const t = c.currentTime + 0.005;
    switch (kind) {
      case 'move': tock(c, t); break;
      case 'capture': tock(c, t, { freq: 1700, gain: 0.75, decay: 0.09, body: 150 }); tock(c, t + 0.05, { freq: 900, gain: 0.35 }); break;
      case 'castle': tock(c, t); tock(c, t + 0.09, { freq: 1150 }); break;
      case 'check': tock(c, t, { freq: 1500 }); tone(c, t + 0.02, 880, 0.18, 0.08, 'triangle'); break;
      case 'premove': tock(c, t, { freq: 2200, gain: 0.25, decay: 0.04 }); break;
      case 'start': tone(c, t, 523.25, 0.25, 0.12); tone(c, t + 0.12, 783.99, 0.35, 0.12); break;
      case 'end': tone(c, t, 659.25, 0.3, 0.12); tone(c, t + 0.15, 523.25, 0.45, 0.12); break;
      case 'notify': tone(c, t, 987.77, 0.18, 0.1, 'triangle'); tone(c, t + 0.1, 1318.5, 0.25, 0.08, 'triangle'); break;
      case 'lowtime': tone(c, t, 1046.5, 0.08, 0.1, 'square'); break;
      case 'error': tone(c, t, 220, 0.15, 0.1, 'sawtooth'); break;
      default: break;
    }
  },
};
