import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { retryCloud } from "@/lib/cloud";

import CloudStatus from "./CloudStatus";

const state = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: state.data }),
}));
const toast = vi.fn();
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/cloud", () => ({
    cloudStatusQuery: { key: "cloud/status" },
    retryCloud: vi.fn(() => Promise.resolve(true)),
    invalidateCloudStatus: vi.fn(),
}));

const status = (overrides: object) => ({
    state: "behind",
    lastSentAt: null,
    problem: null,
    rejected: 0,
    canRetry: true,
    ...overrides,
});

describe("CloudStatus", () => {
    beforeEach(() => {
        state.data = undefined;
        vi.clearAllMocks();
    });

    it("shows nothing until the status is loaded", () => {
        const { container } = render(<CloudStatus />);

        expect(container.textContent).toBe("");
    });

    it("says when the cloud is off", () => {
        state.data = status({ state: "off" });
        render(<CloudStatus />);

        expect(screen.getByText("Cloud: off")).toBeTruthy();
    });

    it("says when everything has been sent", () => {
        state.data = status({
            state: "upToDate",
            lastSentAt: "2026-03-14T10:42:00.000Z",
        });
        render(<CloudStatus />);

        expect(screen.getByText("Cloud: up to date")).toBeTruthy();
    });

    it("says when changes were last sent while behind", () => {
        state.data = status({ lastSentAt: "2026-03-14T10:42:00.000Z" });
        render(<CloudStatus />);

        expect(screen.getByText(/^Cloud: last sent \d\d:\d\d$/)).toBeTruthy();
    });

    it("says why sending stopped, and how many changes the cloud refused", () => {
        state.data = status({
            problem: "this panel is registered for another competition",
            rejected: 2,
        });
        render(<CloudStatus />);

        expect(
            screen.getByText(
                "Cloud: not sent yet, this panel is registered for another competition, 2 changes refused by the cloud"
            )
        ).toBeTruthy();
    });

    it("asks the server to send now", async () => {
        state.data = status({ problem: "can't reach the FKMTime cloud" });
        render(<CloudStatus />);

        await userEvent.click(screen.getByRole("button", { name: "Retry" }));

        expect(retryCloud).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: "Sending…" })).toBeTruthy();
    });

    it("says when the server can't be reached for a retry", async () => {
        vi.mocked(retryCloud).mockResolvedValueOnce(false);
        state.data = status({});
        render(<CloudStatus />);

        await userEvent.click(screen.getByRole("button", { name: "Retry" }));

        expect(toast).toHaveBeenCalledWith({
            title: "Could not reach the server",
            variant: "destructive",
        });
        expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("says so when the network fails during a retry", async () => {
        vi.mocked(retryCloud).mockRejectedValueOnce(
            new TypeError("Failed to fetch")
        );
        state.data = status({});
        render(<CloudStatus />);

        await userEvent.click(screen.getByRole("button", { name: "Retry" }));

        expect(toast).toHaveBeenCalledWith({
            title: "Could not reach the server",
            variant: "destructive",
        });
        expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("offers no retry when up to date or off", () => {
        state.data = status({ state: "upToDate" });
        const { rerender } = render(<CloudStatus />);
        expect(screen.queryByRole("button")).toBeNull();

        state.data = status({ state: "off" });
        rerender(<CloudStatus />);
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("offers no retry when a retry can't send sooner", () => {
        state.data = status({
            problem: "FKMTime sent changes the cloud could not read",
            canRetry: false,
        });
        render(<CloudStatus />);
        expect(
            screen.getByText(/FKMTime sent changes the cloud could not read/)
        ).toBeTruthy();
        expect(screen.queryByRole("button")).toBeNull();
    });
});
