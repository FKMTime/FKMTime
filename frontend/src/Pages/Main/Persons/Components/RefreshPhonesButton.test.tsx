import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import RefreshPhonesButton from "./RefreshPhonesButton";

const state = vi.hoisted(() => ({ data: undefined as unknown }));
const api = vi.hoisted(() => ({ refresh: vi.fn(), toast: vi.fn() }));

vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: state.data }),
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: api.toast }),
}));
vi.mock("@/lib/phoneKeys", () => ({
    phoneKeysStatusQuery: { key: "phone-keys/status" },
    refreshPhoneKeys: api.refresh,
}));

describe("RefreshPhonesButton", () => {
    beforeEach(() => {
        api.refresh.mockReset();
        api.toast.mockReset();
        state.data = { configured: true, fetchedAt: null };
    });

    it("is hidden on a server that can't fetch phones", () => {
        state.data = { configured: false, fetchedAt: null };
        render(<RefreshPhonesButton onRefreshed={vi.fn()} />);

        expect(screen.queryByRole("button")).toBeNull();
    });

    it("refreshes the phones and the list", async () => {
        api.refresh.mockResolvedValue({
            ok: true,
            message: "Phones refreshed, 3 linked",
        });
        const onRefreshed = vi.fn();
        render(<RefreshPhonesButton onRefreshed={onRefreshed} />);

        await userEvent.click(
            screen.getByRole("button", { name: "Refresh phones" })
        );

        expect(api.refresh).toHaveBeenCalled();
        expect(onRefreshed).toHaveBeenCalled();
        expect(api.toast).toHaveBeenCalledWith({
            title: "Phones refreshed, 3 linked",
            variant: "success",
        });
    });

    it("says why a refresh failed", async () => {
        api.refresh.mockResolvedValue({
            ok: false,
            message: "Couldn't reach the FKMTime cloud.",
        });
        const onRefreshed = vi.fn();
        render(<RefreshPhonesButton onRefreshed={onRefreshed} />);

        await userEvent.click(
            screen.getByRole("button", { name: "Refresh phones" })
        );

        expect(onRefreshed).not.toHaveBeenCalled();
        expect(api.toast).toHaveBeenCalledWith(
            expect.objectContaining({
                description: "Couldn't reach the FKMTime cloud.",
                variant: "destructive",
            })
        );
    });
});
