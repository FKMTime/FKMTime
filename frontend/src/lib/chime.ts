/**
 * Sounds for the venue screens' announcements (SPEC-022), made with Web
 * Audio like the scan and incident sounds, so they need no file and no
 * internet
 */
let audioContext: AudioContext | null = null;

const getAudioContext = () => {
    if (typeof AudioContext === "undefined") return null;
    audioContext ??= new AudioContext();
    return audioContext;
};

/**
 * Browsers keep sound off until someone interacts with the page. False
 * while that is the case, so the screen can ask for a click.
 */
export const isSoundAllowed = () => getAudioContext()?.state === "running";

/** Asks the browser for sound; works only from a click or key press */
export const allowSound = async () => {
    await getAudioContext()?.resume();
    return isSoundAllowed();
};

/** A bell-like tone: quick attack, long fade */
const tone = (
    context: AudioContext,
    frequency: number,
    start: number,
    duration: number,
    peak: number
) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
};

/** Volume 0–100, as set for the screen, as a gain; never quite 0 */
const loudness = (volume: number) =>
    Math.max(0.0002, Math.min(100, volume) / 100);

/** Two falling tones, like an airport public-address ding-dong */
export const playChime = (volume = 100) => {
    const context = getAudioContext();
    if (!context) return;
    const now = context.currentTime;
    const peak = 0.3 * loudness(volume);
    tone(context, 659.25, now, 1.4, peak);
    tone(context, 523.25, now + 0.6, 1.8, peak);
};

/** One soft tone, for the next group starting soon */
export const playSoftTone = (volume = 100) => {
    const context = getAudioContext();
    if (!context) return;
    tone(context, 587.33, context.currentTime, 1.2, 0.15 * loudness(volume));
};
