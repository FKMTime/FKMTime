import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageTipsQuery } from "@/lib/pageTips";
import { clearQueryCache, getQueryData, setQueryData } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import MobileUserSheet from "./MobileUserSheet";

vi.mock("@/lib/request", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    backendRequest: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("MobileUserSheet", () => {
    afterEach(clearQueryCache);
    beforeEach(() => {
        localStorage.setItem(
            "fkmtime-userInfo",
            JSON.stringify({
                username: "u",
                fullName: "Alex Doe",
                roles: ["DELEGATE"],
            })
        );
    });

    const renderSheet = (canAccessSettings: boolean) =>
        renderWithQueryClient(
            <MemoryRouter>
                <MobileUserSheet
                    isOpen
                    onOpenChange={vi.fn()}
                    canAccessSettings={canAccessSettings}
                />
            </MemoryRouter>
        );

    it("shows the account and its actions without a close button", () => {
        renderSheet(true);
        expect(screen.getByText("Alex Doe")).toBeTruthy();
        expect(screen.getByText("Delegate · Panel account")).toBeTruthy();
        expect(screen.getByRole("link", { name: /Settings/ })).toBeTruthy();
        expect(screen.getByRole("button", { name: /Log out/ })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    });

    it("hides Settings when the user cannot access it", () => {
        renderSheet(false);
        expect(screen.queryByRole("link", { name: /Settings/ })).toBeNull();
    });

    it("turns page tips on from the account sheet", async () => {
        setQueryData(pageTipsQuery.key, { enabled: false, seen: ["home"] });
        renderSheet(false);
        const toggle = screen.getByRole("switch", { name: "Show page tips" });
        expect(toggle.getAttribute("aria-checked")).toBe("false");
        await userEvent.click(toggle);
        expect(toggle.getAttribute("aria-checked")).toBe("true");
        expect(getQueryData(pageTipsQuery.key)).toEqual({
            enabled: true,
            seen: [],
        });
    });
});
