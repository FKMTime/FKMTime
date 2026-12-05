import { describe, expect, it, vi } from "vitest";

import { reloadForStaleChunk } from "../staleChunkReload";

const memoryStorage = () => {
    const items = new Map<string, string>();
    return {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
    };
};

describe("reloadForStaleChunk", () => {
    it("reloads the first time a chunk fails", () => {
        const reload = vi.fn();
        const reloading = reloadForStaleChunk({
            storage: memoryStorage(),
            reload,
            now: () => 50_000,
        });

        expect(reloading).toBe(true);
        expect(reload).toHaveBeenCalledOnce();
    });

    it("gives up when the chunk fails again right after the reload", () => {
        const storage = memoryStorage();
        const reload = vi.fn();
        reloadForStaleChunk({ storage, reload, now: () => 50_000 });

        const reloading = reloadForStaleChunk({
            storage,
            reload,
            now: () => 53_000,
        });

        expect(reloading).toBe(false);
        expect(reload).toHaveBeenCalledOnce();
    });

    it("reloads again for a later deploy", () => {
        const storage = memoryStorage();
        const reload = vi.fn();
        reloadForStaleChunk({ storage, reload, now: () => 50_000 });

        const reloading = reloadForStaleChunk({
            storage,
            reload,
            now: () => 900_000,
        });

        expect(reloading).toBe(true);
        expect(reload).toHaveBeenCalledTimes(2);
    });
});
