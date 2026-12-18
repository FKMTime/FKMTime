import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tones: number[] = [];

class FakeAudioContext {
    currentTime = 0;
    destination = {};
    state: AudioContextState = "suspended";
    async resume() {
        this.state = "running";
    }
    createOscillator() {
        const oscillator = {
            type: "",
            frequency: { value: 0 },
            connect: (node: unknown) => node,
            start: () => tones.push(oscillator.frequency.value),
            stop: vi.fn(),
        };
        return oscillator;
    }
    createGain() {
        return {
            gain: {
                setValueAtTime: vi.fn(),
                exponentialRampToValueAtTime: vi.fn(),
            },
            connect: (node: unknown) => node,
        };
    }
}

describe("announcement sounds (SPEC-022)", () => {
    beforeEach(() => {
        vi.resetModules();
        tones.length = 0;
        vi.stubGlobal("AudioContext", FakeAudioContext);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("chimes two falling tones", async () => {
        const { playChime } = await import("@/lib/chime");
        playChime();
        expect(tones).toHaveLength(2);
        expect(tones[0]).toBeGreaterThan(tones[1]);
    });

    it("plays one tone for starting soon", async () => {
        const { playSoftTone } = await import("@/lib/chime");
        playSoftTone();
        expect(tones).toHaveLength(1);
    });

    it("waits for a click before the browser allows sound", async () => {
        const { allowSound, isSoundAllowed } = await import("@/lib/chime");
        expect(isSoundAllowed()).toBe(false);
        expect(await allowSound()).toBe(true);
        expect(isSoundAllowed()).toBe(true);
    });
});
