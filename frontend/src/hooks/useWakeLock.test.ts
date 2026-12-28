import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useWakeLock } from "./useWakeLock";

describe("useWakeLock", () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));

    beforeEach(() => {
        vi.clearAllMocks();
        Object.defineProperty(navigator, "wakeLock", {
            value: { request },
            configurable: true,
        });
    });
    afterEach(() => {
        vi.restoreAllMocks();
        Reflect.deleteProperty(navigator, "wakeLock");
    });

    it("locks the screen and releases it on unmount", async () => {
        const { unmount } = renderHook(() => useWakeLock());
        await act(() => Promise.resolve());
        expect(request).toHaveBeenCalledWith("screen");

        unmount();
        expect(release).toHaveBeenCalledTimes(1);
    });

    it("locks again when the tab becomes visible", async () => {
        const visibility = vi
            .spyOn(document, "visibilityState", "get")
            .mockReturnValue("visible");
        renderHook(() => useWakeLock());
        const changeVisibility = async (state: DocumentVisibilityState) => {
            visibility.mockReturnValue(state);
            await act(async () => {
                document.dispatchEvent(new Event("visibilitychange"));
            });
        };
        await changeVisibility("hidden");
        expect(request).toHaveBeenCalledTimes(1);
        await changeVisibility("visible");
        expect(request).toHaveBeenCalledTimes(2);
    });

    it("does nothing without the Wake Lock API", () => {
        Reflect.deleteProperty(navigator, "wakeLock");
        expect(() => renderHook(() => useWakeLock())).not.toThrow();
        expect(request).not.toHaveBeenCalled();
    });
});
