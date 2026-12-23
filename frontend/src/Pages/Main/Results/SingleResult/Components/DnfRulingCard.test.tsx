import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DnfRuling } from "@/lib/attempt";
import { Attempt, AttemptStatus, AttemptType } from "@/lib/interfaces";

import DnfRulingCard from "./DnfRulingCard";

const access = vi.hoisted(() => ({
    isDelegate: true,
    permissions: [] as string[],
}));
vi.mock("@/hooks/useDelegateAccess", () => ({
    useDelegateAccess: () => ({
        isDelegate: access.isDelegate,
        can: (permission: string) =>
            access.isDelegate || access.permissions.includes(permission),
    }),
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));
vi.mock("@/hooks/useConfirm", () => ({ useConfirm: () => vi.fn() }));

const renderCard = (removedResults: DnfRuling["removedResults"] = []) =>
    render(
        <MemoryRouter>
            <DnfRulingCard
                resultId="result-1"
                attempts={[
                    {
                        id: "a1",
                        attemptNumber: 1,
                        type: AttemptType.STANDARD_ATTEMPT,
                        status: AttemptStatus.STANDARD,
                        value: 1234,
                        penalty: -1,
                    } as Attempt,
                ]}
                ruling={
                    {
                        attempts: [
                            {
                                id: "a1",
                                addedByRuling: false,
                                penaltyBeforeDnf: 0,
                            },
                        ],
                        removedResults,
                    } as DnfRuling
                }
                onRestored={vi.fn()}
            />
        </MemoryRouter>
    );

const restoreButton = () =>
    screen.queryByRole("button", { name: "Restore original attempts" });

const laterRound = [{ id: "result-2", roundId: "333-r2" }];

describe("DnfRulingCard", () => {
    beforeEach(() => {
        access.isDelegate = true;
        access.permissions = [];
    });

    it("lets a delegate restore a ruling that removed later rounds", () => {
        renderCard(laterRound);

        expect(restoreButton()).toBeTruthy();
    });

    it("lets a user with delegate access restore only a ruling within their round", () => {
        access.isDelegate = false;
        access.permissions = ["DNF_ALL"];

        const { unmount } = renderCard();
        expect(restoreButton()).toBeTruthy();
        unmount();

        renderCard(laterRound);
        expect(restoreButton()).toBeNull();
        expect(screen.getByText(/Also removed/)).toBeTruthy();
    });

    it("needs the access to include DNF rulings", () => {
        access.isDelegate = false;

        renderCard();

        expect(restoreButton()).toBeNull();
    });
});
