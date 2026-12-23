import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Layout from "./Layout";

const auth = vi.hoisted(() => ({
    token: "token",
    // Stay signed out of the socket unless a test signs in
    isUserLoggedIn: (): Promise<boolean> => new Promise(() => {}),
}));
const socket = vi.hoisted(() => ({
    auth: {} as object,
    connect: vi.fn(),
    disconnect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
    getUserInfo: () => ({ id: "user-1", username: "invented-delegate" }),
    getToken: () => auth.token,
    isUserLoggedIn: () => auth.isUserLoggedIn(),
}));
vi.mock("@/lib/competition", () => ({
    competitionSettingsQuery: { key: "competition/settings" },
    getCompetitionInfo: () => new Promise(() => {}),
}));
vi.mock("@/lib/events", () => ({ getEvents: () => Promise.resolve() }));
vi.mock("@/lib/incidents", () => ({
    getUnresolvedIncidentsCount: () => new Promise(() => {}),
}));
vi.mock("@/hooks/useCompetitionSocketEvents", () => ({
    useCompetitionSocketEvents: () => {},
}));
vi.mock("@/hooks/useDelegateAccessSocket", () => ({
    useDelegateAccessSocket: () => {},
}));
vi.mock("@/hooks/useRefetchOnReconnect", () => ({
    useRefetchOnReconnect: () => {},
}));
vi.mock("@/socket", () => ({ socket }));

const phoneUserAgent =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";

describe("Layout on a phone", () => {
    const requestPermission = vi.fn(() => Promise.resolve("denied"));

    beforeEach(() => {
        vi.stubEnv("PROD", true);
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue(phoneUserAgent);
        vi.stubGlobal("Notification", { requestPermission });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        requestPermission.mockClear();
    });

    // Browsers only offer service workers over HTTPS or on localhost, so a
    // panel opened at a plain http:// address has no navigator.serviceWorker
    it("opens over plain HTTP, where there is no service worker", () => {
        expect("serviceWorker" in navigator).toBe(false);

        expect(() =>
            render(
                <MemoryRouter>
                    <Layout />
                </MemoryRouter>
            )
        ).not.toThrow();
        expect(requestPermission).toHaveBeenCalled();
    });

    it("registers the service worker where the browser offers one", () => {
        const register = vi.fn(() => Promise.resolve());
        Object.defineProperty(navigator, "serviceWorker", {
            configurable: true,
            value: { register },
        });
        try {
            render(
                <MemoryRouter>
                    <Layout />
                </MemoryRouter>
            );
            expect(register).toHaveBeenCalledWith("sw.js");
        } finally {
            delete (navigator as { serviceWorker?: unknown }).serviceWorker;
        }
    });
});

describe("The live connection", () => {
    const openPanel = () =>
        render(
            <MemoryRouter>
                <Layout />
            </MemoryRouter>
        );

    beforeEach(() => {
        socket.auth = {};
        socket.connect.mockClear();
        socket.disconnect.mockClear();
    });
    afterEach(() => {
        cleanup();
        auth.token = "token";
        auth.isUserLoggedIn = () => new Promise(() => {});
    });

    it("closes with the panel, so the next user opens their own", async () => {
        auth.isUserLoggedIn = () => Promise.resolve(true);
        auth.token = "first-user";
        const { unmount } = openPanel();
        await act(async () => {});
        expect(socket.connect).toHaveBeenCalledTimes(1);
        expect(socket.auth).toEqual({ token: "first-user" });
        socket.disconnect.mockClear();

        unmount();
        expect(socket.disconnect).toHaveBeenCalledTimes(1);
        expect(socket.auth).toEqual({});

        auth.token = "next-user";
        openPanel();
        await act(async () => {});
        expect(socket.connect).toHaveBeenCalledTimes(2);
        expect(socket.auth).toEqual({ token: "next-user" });
    });

    it("doesn't open for a panel closed while the sign-in was checked", async () => {
        let answer: (isLoggedIn: boolean) => void = () => {};
        auth.isUserLoggedIn = () =>
            new Promise((resolve) => {
                answer = resolve;
            });
        const { unmount } = openPanel();
        unmount();
        await act(async () => answer(true));
        expect(socket.connect).not.toHaveBeenCalled();
    });
});
