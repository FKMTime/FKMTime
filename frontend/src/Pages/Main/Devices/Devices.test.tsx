import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AutoSetupStatusEvent, BluetoothState } from "@/lib/interfaces";
import { clearQueryCache } from "@/lib/queryCache";
import { ConfirmProvider } from "@/providers/ConfirmProvider";
import { QueryWrapper } from "@/test/queryClient";

import Devices from "./Devices";

const { socketHandlers, screenSize } = vi.hoisted(() => ({
    socketHandlers: new Map<string, (data: unknown) => void>(),
    screenSize: { isMobile: false },
}));

vi.mock("@/socket", () => ({
    socket: {
        connected: true,
        emit: vi.fn(),
        on: (event: string, handler: (data: unknown) => void) =>
            socketHandlers.set(event, handler),
        off: (event: string) => socketHandlers.delete(event),
    },
}));
vi.mock("@/hooks/useMobile", () => ({
    useIsMobile: () => screenSize.isMobile,
}));
vi.mock("@/lib/devices", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    devicesQuery: { key: "device", fetch: () => Promise.resolve([]) },
    retiredDevicesQuery: {
        key: "device/retired",
        fetch: () => Promise.resolve([]),
    },
}));
vi.mock("@/lib/rooms", () => ({
    roomsQuery: { key: "room", fetch: () => Promise.resolve([]) },
}));

const ON_MS = 240_000;

describe("Devices auto setup and Bluetooth (SPEC-018)", () => {
    beforeEach(() => {
        clearQueryCache();
        socketHandlers.clear();
        screenSize.isMobile = false;
    });

    const renderPage = async () => {
        render(
            <QueryWrapper>
                <MemoryRouter>
                    <ConfirmProvider>
                        <Devices />
                    </ConfirmProvider>
                </MemoryRouter>
            </QueryWrapper>
        );
        await screen.findByText("0 devices");
    };

    const receive = (status: Partial<AutoSetupStatusEvent>) =>
        act(() =>
            socketHandlers.get("autoSetupStatus")?.({
                durationMs: 300_000,
                ...status,
            })
        );

    const alert = () => screen.queryByRole("alert");
    /** Mobile and desktop each have the button; CSS hides one of them */
    const dots = (selector: string) =>
        screen
            .getAllByRole("switch", { name: /Auto setup/ })
            .filter((button) => button.querySelector(selector)).length;
    const amberDots = () => dots(".bg-warning");
    const pulsingDots = () => dots(".animate-ping");

    it.each([
        ["desktop", false],
        ["mobile", true],
    ])("says what to do when Bluetooth is down on %s", async (_, isMobile) => {
        screenSize.isMobile = isMobile;
        await renderPage();

        receive({ remainingMs: ON_MS, bluetooth: "no_adapter" });

        expect(alert()?.textContent).toContain(
            "Auto setup can't reach new stations"
        );
        expect(alert()?.textContent).toContain(
            "Bluetooth on the computer running FKMTime isn't responding."
        );
        expect(
            screen.getAllByRole("listitem").map((item) => item.textContent)
        ).toEqual([
            "On the FKMTime router: unplug it for 10 seconds, then plug it back in. Wi-Fi and FKMTime restart with it, so do it between groups. Stations reconnect by themselves.",
            "On another computer: check that its Bluetooth adapter is plugged in and turned on.",
        ]);
        expect(amberDots()).toBeGreaterThan(0);
        expect(pulsingDots()).toBe(0);
    });

    it.each<[string, BluetoothState | undefined]>([
        ["works", "ok"],
        ["is turned off on purpose", "disabled"],
        ["is unknown", null],
        ["is missing from an older backend's status", undefined],
    ])("shows nothing when Bluetooth %s", async (_, bluetooth) => {
        await renderPage();

        receive({ remainingMs: ON_MS, bluetooth });

        expect(alert()).toBeNull();
        expect(amberDots()).toBe(0);
        expect(pulsingDots()).toBeGreaterThan(0);
    });

    it("shows nothing while auto setup is off", async () => {
        await renderPage();

        receive({ remainingMs: null, bluetooth: "no_adapter" });

        expect(alert()).toBeNull();
        expect(amberDots()).toBe(0);
    });

    it("goes away when Bluetooth is back or auto setup ends", async () => {
        await renderPage();

        receive({ remainingMs: ON_MS, bluetooth: "no_adapter" });
        expect(alert()).not.toBeNull();
        receive({ remainingMs: ON_MS, bluetooth: "ok" });
        expect(alert()).toBeNull();
        expect(pulsingDots()).toBeGreaterThan(0);

        receive({ remainingMs: ON_MS, bluetooth: "no_adapter" });
        expect(alert()).not.toBeNull();
        receive({ remainingMs: null, bluetooth: "no_adapter" });
        expect(alert()).toBeNull();
    });
});
