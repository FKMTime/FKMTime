import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { arrangeAttempts } from "@/lib/attempt";
import { Attempt, AttemptStatus, AttemptType } from "@/lib/interfaces";

import ReorderView from "./ReorderView";

vi.mock("@/lib/attempt", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/attempt")>()),
    arrangeAttempts: vi.fn(),
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));

const attempt = (
    id: string,
    type: AttemptType,
    attemptNumber: number,
    value: number
) =>
    ({
        id,
        type,
        attemptNumber,
        value,
        penalty: 0,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
    }) as unknown as Attempt;

// Extra 1 was done, but redoes nothing
const attempts = [
    attempt("s1", AttemptType.STANDARD_ATTEMPT, 1, 1100),
    attempt("s2", AttemptType.STANDARD_ATTEMPT, 2, 1200),
    attempt("e1", AttemptType.EXTRA_ATTEMPT, 1, 2100),
];

describe("ReorderView", () => {
    beforeEach(() => vi.mocked(arrangeAttempts).mockReset());

    it("moves an extra from Not counted into the attempt above with ↑", async () => {
        vi.mocked(arrangeAttempts).mockResolvedValue({ status: 200 });
        const onClose = vi.fn();
        render(
            <ReorderView
                resultId="res1"
                attempts={attempts}
                maxAttempts={2}
                onClose={onClose}
            />
        );

        // On a touch screen, without dragging
        await userEvent.click(
            screen.getByRole("button", { name: "Move extra 1 up" })
        );

        // Shown before anything is saved
        expect(
            screen.getByRole("status", { name: "Time changes" }).textContent
        ).toBe("Attempt 2: 12.00 → 21.00");
        expect(arrangeAttempts).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Done" }));
        expect(arrangeAttempts).toHaveBeenCalledWith({
            resultId: "res1",
            attempts: [{ chain: ["s1"] }, { chain: ["s2", "e1"] }],
            notCounted: [],
        });
        expect(onClose).toHaveBeenCalledWith(true);
    });
});
