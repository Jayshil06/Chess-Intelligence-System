const KEY = 'chess-sound';
let audio: AudioContext | null = null;

export const soundEnabled = () => localStorage.getItem(KEY) !== 'off';
export const setSoundEnabled = (on: boolean) => localStorage.setItem(KEY, on ? 'on' : 'off');

/** A short synthesized tone: lower for captures, with a second higher note for check. */
export function playMoveSound(san: string) {
  if (!soundEnabled()) return;
  audio ??= new AudioContext();
  const ctx = audio;
  const tone = (frequency: number, delay: number, volume: number) => {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.12);
  };
  tone(san.includes('x') ? 220 : 330, 0, san.includes('x') ? 0.35 : 0.2);
  if (/[+#]/.test(san)) tone(660, 0.08, 0.15);
}
