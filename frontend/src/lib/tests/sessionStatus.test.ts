import { getSessionStatus } from "../auth";
import { getScramblingDeviceStatus } from "../scramblingDevicesAuth";

const answers = (status: number, body: unknown = {}) =>
    vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify(body), { status }))
    );

describe.each([
    {
        name: "a signed-in person",
        tokenKey: "fkmtime-token",
        check: getSessionStatus,
        active: answers(200, { id: "user-1" }),
        ended: answers(401),
    },
    {
        name: "a scrambling device",
        tokenKey: "fkmtime-scrambling-device-token",
        check: getScramblingDeviceStatus,
        active: answers(200, true),
        ended: answers(200, false),
    },
])("The session of $name", ({ tokenKey, check, active, ended }) => {
    beforeEach(() => localStorage.setItem(tokenKey, "token"));
    afterEach(() => {
        localStorage.clear();
        vi.unstubAllGlobals();
    });

    it("is active or ended as the server says", async () => {
        vi.stubGlobal("fetch", active);
        expect(await check()).toBe("active");
        vi.stubGlobal("fetch", ended);
        expect(await check()).toBe("ended");
    });

    it("is unknown, not ended, when the server doesn't say", async () => {
        vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
        expect(await check()).toBe("unknown");
        for (const status of [429, 502]) {
            vi.stubGlobal("fetch", answers(status));
            expect(await check()).toBe("unknown");
        }
    });

    it("is ended without asking when nobody is signed in", async () => {
        localStorage.clear();
        const fetch = answers(200);
        vi.stubGlobal("fetch", fetch);
        expect(await check()).toBe("ended");
        expect(fetch).not.toHaveBeenCalled();
    });
});
