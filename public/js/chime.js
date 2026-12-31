/**
 * StockPilot AI — alert chime (opt-in).
 * A tiny two-note WebAudio blip, no files, no keys. Fails silently when the
 * browser has no WebAudio or blocks autoplay.
 */

export const ALERT_SOUND_LS_KEY = 'sp_ai_alert_sound_v1';

let audioCtx = null;

/** Play a short rising two-note chime. Returns true if audio was started. */
export function playChime() {
  try {
    const Ctor = typeof AudioContext !== 'undefined' ? AudioContext : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
    if (!Ctor) return false;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes = [880, 1174.66]; // A5 → D6
    notes.forEach((freq, i) => {
      const start = now + i * 0.18;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
    return true;
  } catch {
    return false;
  }
}