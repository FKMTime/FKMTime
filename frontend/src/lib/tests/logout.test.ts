import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getToken, getUserInfo, logout } from "../auth";

describe("logout", () => {
    beforeEach(() => {
        localStorage.setItem("fkmtime-token", "issued-token");
        localStorage.setItem("fkmtime-userInfo", '{"id":"u1"}');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it("clears the sign-in and asks the server to end the session", () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response());
        vi.stubGlobal("fetch", fetchMock);

        logout();

        expect(getToken()).toBeNull();
        expect(getUserInfo()).toBeNull();
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toMatch(/\/auth\/logout$/);
        expect(init).toMatchObject({ method: "POST", keepalive: true });
        expect(init.headers.get("Authorization")).toBe("Bearer issued-token");
    });

    it("signs this browser out without a connection too", async () => {
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError()));

        logout();
        await Promise.resolve();

        expect(getToken()).toBeNull();
        expect(getUserInfo()).toBeNull();
    });

    it("asks nothing of the server when nobody is signed in", () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        localStorage.clear();

        logout();

        expect(fetchMock).not.toHaveBeenCalled();
    });
});
