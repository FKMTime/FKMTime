import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import WcaRecords from "./WcaRecords";

const state = vi.hoisted(() => ({ data: undefined as unknown }));
const api = vi.hoisted(() => ({ refresh: vi.fn(), toast: vi.fn() }));

vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: state.data }),
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: api.toast }),
}));
vi.mock("@/lib/records", () => ({
    recordsStatusQuery: { key: "records/status" },
    refreshRecords: api.refresh,
}));

const renderCard = () =>
    render(
        <form
            onSubmit={() => {
                throw new Error("the settings form was submitted");
            }}
        >
            <WcaRecords />
        </form>
    );

describe("WcaRecords (SPEC-017)", () => {
    beforeEach(() => {
        api.refresh.mockReset().mockResolvedValue({
            ok: true,
            message: "Records fetched from the WCA",
        });
        api.toast.mockReset();
        state.data = { fetchedAt: null };
    });

    it("says when the records have never been fetched", () => {
        renderCard();

        expect(screen.getByText("Not fetched yet")).toBeTruthy();
    });

    it("says when they were fetched", () => {
        state.data = { fetchedAt: new Date(2026, 2, 14, 12).toISOString() };
        renderCard();

        expect(screen.getByText(/^Fetched 14 Mar/)).toBeTruthy();
    });

    it("refreshes them without saving the settings form", async () => {
        renderCard();
        await userEvent.click(
            screen.getByRole("button", { name: "Refresh records" })
        );

        expect(api.refresh).toHaveBeenCalled();
        expect(api.toast).toHaveBeenCalledWith(
            expect.objectContaining({ variant: "success" })
        );
    });

    it("reports a WCA that can't be reached", async () => {
        api.refresh.mockResolvedValue({
            ok: false,
            message: "Couldn't reach the WCA website.",
        });
        renderCard();
        await userEvent.click(
            screen.getByRole("button", { name: "Refresh records" })
        );

        expect(api.toast).toHaveBeenCalledWith(
            expect.objectContaining({
                variant: "destructive",
                description: "Couldn't reach the WCA website.",
            })
        );
    });
});
