import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { UnfinishedReason, UnfinishedScorecard } from "@/lib/interfaces";

import DnsTheRestDialog from "./DnsTheRestDialog";

const scorecard = (
    id: string,
    name: string,
    reason: UnfinishedReason,
    missingAttemptNumbers = [2, 3]
) =>
    ({
        id,
        reason,
        missingAttemptNumbers,
        person: { name, registrantId: Number(id) },
        attempts: [
            {
                id: `${id}-1`,
                attemptNumber: 1,
                type: "STANDARD_ATTEMPT",
                status: "STANDARD",
                replacedBy: null,
                penalty: 0,
                value: 54500,
            },
        ],
        cumulativeLimit: { used: 54500, remaining: 6500 },
    }) as unknown as UnfinishedScorecard;

describe("DnsTheRestDialog", () => {
    it("names the attempts that become DNS and the time left, and confirms on Enter", async () => {
        const onConfirm = vi.fn();
        render(
            <DnsTheRestDialog
                scorecards={[scorecard("7", "Ada Example", "missing")]}
                confirmLabel="DNS the rest and confirm"
                isSubmitting={false}
                onConfirm={onConfirm}
                onClose={vi.fn()}
            />
        );

        expect(
            screen.getByText(
                /Attempts 2 and 3 → DNS · 1 attempt · 1:05.00 left/
            )
        ).toBeTruthy();
        await userEvent.keyboard("{Enter}");

        expect(onConfirm).toHaveBeenCalledWith(["7"]);
    });

    it("ignores the keypress of the Enter that opened it", () => {
        // In a browser the Enter typed in the ID field opens the dialog on
        // keydown, then its keypress lands on whatever has the focus
        const onConfirm = vi.fn();
        const onClose = vi.fn();
        render(
            <DnsTheRestDialog
                scorecards={[scorecard("7", "Ada Example", "missing")]}
                confirmLabel="DNS the rest and confirm"
                isSubmitting={false}
                onConfirm={onConfirm}
                onClose={onClose}
            />
        );

        const focused = document.activeElement as HTMLElement;
        expect(focused.tagName).not.toBe("BUTTON");
        fireEvent.keyPress(focused, {
            key: "Enter",
            code: "Enter",
            charCode: 13,
        });
        fireEvent.keyDown(focused, { key: "Enter", repeat: true });

        expect(onConfirm).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("backs out on Enter while the group is still solving", async () => {
        const onConfirm = vi.fn();
        const onClose = vi.fn();
        render(
            <DnsTheRestDialog
                scorecards={[scorecard("7", "Ada Example", "groupRunning")]}
                confirmLabel="DNS the rest and confirm"
                isSubmitting={false}
                onConfirm={onConfirm}
                onClose={onClose}
            />
        );

        expect(screen.getByText("Their group is still solving")).toBeTruthy();
        await userEvent.keyboard("{Enter}");

        expect(onConfirm).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
    });

    it("ticks only the groups that are over and leaves out what can't be filled", async () => {
        const onConfirm = vi.fn();
        render(
            <DnsTheRestDialog
                scorecards={[
                    scorecard("1", "Ada Example", "missing"),
                    scorecard("2", "Bo Sample", "groupRunning"),
                    scorecard("3", "Cy Person", "extraWaiting"),
                ]}
                selectable
                confirmLabel="DNS the rest"
                isSubmitting={false}
                onConfirm={onConfirm}
                onClose={vi.fn()}
            />
        );

        expect(screen.queryByText(/Cy Person/)).toBeNull();
        await userEvent.click(
            screen.getByRole("button", { name: "DNS the rest" })
        );
        expect(onConfirm).toHaveBeenLastCalledWith(["1"]);

        await userEvent.click(screen.getByText(/Bo Sample/));
        await userEvent.click(
            screen.getByRole("button", { name: "DNS the rest" })
        );
        expect(onConfirm).toHaveBeenLastCalledWith(["1", "2"]);
    });
});
