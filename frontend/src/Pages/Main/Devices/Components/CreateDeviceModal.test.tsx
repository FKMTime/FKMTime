import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AvailableDevice, AvailableDeviceType } from "@/lib/interfaces";

import CreateDeviceModal from "./CreateDeviceModal";

vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: [{ id: "room-a", name: "Room A" }] }),
}));
vi.mock("@/lib/devices", () => ({ createDevice: vi.fn() }));

// Invented ids for a station asking to join
const stationReporting = (hw: string): AvailableDevice => ({
    espId: 4242,
    signKey: 1234,
    type: AvailableDeviceType.STATION,
    hw,
});

const renderModal = (deviceToAdd: AvailableDevice) =>
    render(
        <CreateDeviceModal isOpen onClose={vi.fn()} deviceToAdd={deviceToAdd} />
    );

describe("CreateDeviceModal for a station asking to join", () => {
    it("offers the form for hardware this server supports", () => {
        renderModal(stationReporting("v5"));

        expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("says to update the server for hardware it doesn't know", () => {
        renderModal(stationReporting("v9"));

        expect(screen.getByRole("alert").textContent).toContain(
            "This server doesn't support V9 devices yet"
        );
        expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    });

    it("says to update the firmware when the station sends no hardware", () => {
        renderModal(stationReporting(""));

        expect(screen.getByRole("alert").textContent).toContain(
            "This device didn't say which hardware it is"
        );
        expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    });

    it("says to update the firmware when the request has no hardware at all", () => {
        renderModal({ ...stationReporting(""), hw: undefined });

        expect(screen.getByRole("alert").textContent).toContain(
            "This device didn't say which hardware it is"
        );
    });

    it("calls an attendance device a device, not a station", () => {
        renderModal({
            ...stationReporting("v9"),
            type: AvailableDeviceType.STAFF_ATTENDANCE,
        });

        expect(screen.getByRole("alert").textContent).not.toMatch(/station/i);
    });
});
