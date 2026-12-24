import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Layout from "./Layout";

const auth = vi.hoisted(() => ({
    token: "token",
    // The check stays unanswered unless a test answers it
    getSessionStatus: (): Promise<string> => new Promise(() => {}),
    logout: vi.fn(),
}));
const socket = vi.hoisted(() => ({
    auth: {} as object,
    connect: vi.fn(),
    disconnect: vi.fn(),
}));

const requests = vi.hoisted(() => ({
    getCompetitionInfo: vi.fn(() => new Promise(() => {})),
    getEvents: vi.fn(() => Promise.resolve()),
    getUnresolvedIncidentsCount: vi.fn(() => new Promise(() => {})),
}));

vi.mock("@/lib/auth", () => ({
    getUserInfo: () => ({ id: "user-1", username: "invented-delegate" }),
    getToken: () => auth.token,
    getSessionStatus: () => auth.getSessionStatus(),
    logout: auth.logout,
}));
vi.mock("@/lib/competition", () => ({
    competitionSettingsQuery: { key: "competition/settings" },
    getCompetitionInfo: requests.getCompetitionInfo,
}));
vi.mock("@/lib/events", () => ({ getEvents: requests.getEvents }));
vi.mock("@/lib/incidents", () => ({
    getUnresolvedIncidentsCount: requests.getUnresolvedIncidentsCount,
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
        auth.getSessionStatus = () => new Promise(() => {});
    });

    it("closes with the panel, so the next user opens their own", async () => {
        auth.getSessionStatus = () => Promise.resolve("active");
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
        let answer: (status: string) => void = () => {};
        auth.getSessionStatus = () =>
            new Promise((resolve) => {
                answer = resolve;
            });
        const { unmount } = openPanel();
        unmount();
        await act(async () => answer("active"));
        expect(socket.connect).not.toHaveBeenCalled();
    });
});

describe("Opening the panel", () => {
    const openPanel = () =>
        render(
            <MemoryRouter initialEntries={["/"]}>
                <Routes>
                    <Route path="/" element={<Layout />} />
                    <Route path="/auth/login" element={<p>Sign in page</p>} />
                </Routes>
            </MemoryRouter>
        );

    beforeEach(() => {
        vi.clearAllMocks();
    });
    afterEach(() => {
        cleanup();
        auth.getSessionStatus = () => new Promise(() => {});
    });

    it("asks for nothing else until the sign-in is checked", async () => {
        let answer: (status: string) => void = () => {};
        auth.getSessionStatus = () =>
            new Promise((resolve) => {
                answer = resolve;
            });
        openPanel();
        await act(async () => {});
        for (const request of Object.values(requests)) {
            expect(request).not.toHaveBeenCalled();
        }

        await act(async () => answer("active"));
        for (const request of Object.values(requests)) {
            expect(request).toHaveBeenCalledTimes(1);
        }
    });

    it("goes to sign-in when the server ended the session", async () => {
        auth.getSessionStatus = () => Promise.resolve("ended");
        openPanel();
        expect(await screen.findByText("Sign in page")).toBeTruthy();
        expect(auth.logout).toHaveBeenCalledTimes(1);
        expect(requests.getCompetitionInfo).not.toHaveBeenCalled();
        expect(socket.connect).not.toHaveBeenCalled();
    });

    it("stays open when the server can't be reached", async () => {
        auth.getSessionStatus = () => Promise.resolve("unknown");
        openPanel();
        await act(async () => {});
        expect(screen.queryByText("Sign in page")).toBeNull();
        expect(auth.logout).not.toHaveBeenCalled();
        expect(requests.getCompetitionInfo).toHaveBeenCalledTimes(1);
        expect(socket.connect).toHaveBeenCalledTimes(1);
    });
});
