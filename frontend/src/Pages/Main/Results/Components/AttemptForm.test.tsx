import {
    cleanup,
    fireEvent,
    render,
    screen,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import {
    Attempt,
    AttemptStatus,
    AttemptType,
    Competition,
} from "@/lib/interfaces";

import AttemptForm from "./AttemptForm";

vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const competition = {
    wcif: { events: [{ id: "333", rounds: [{ id: "333-r1", format: "a" }] }] },
} as unknown as Competition;

const renderForm = (
    attempt?: Attempt,
    existingAttempts?: Pick<Attempt, "attemptNumber" | "type">[],
    canGiveExtra?: boolean,
    canReorder?: boolean
) => {
    const handleSubmit = vi.fn();
    const store = createStore();
    store.set(competitionAtom, competition);
    render(
        <Provider store={store}>
            <AttemptForm
                attempt={attempt}
                competitorId="p1"
                existingAttempts={existingAttempts}
                roundId="333-r1"
                isLoading={false}
                handleSubmit={handleSubmit}
                canGiveExtra={canGiveExtra}
                canReorder={canReorder}
            />
        </Provider>
    );
    return handleSubmit;
};

const typeTime = (time: string) => {
    const input = screen.getByLabelText(/^Time/);
    fireEvent.change(input, { target: { value: time } });
    fireEvent.blur(input);
};

describe("AttemptForm", () => {
    it("starts a new attempt at the competitor's next one", () => {
        renderForm(undefined, [
            { attemptNumber: 1, type: AttemptType.STANDARD_ATTEMPT },
            { attemptNumber: 2, type: AttemptType.STANDARD_ATTEMPT },
        ]);
        expect(
            screen
                .getByRole("radio", { name: "Attempt 3" })
                .getAttribute("aria-checked")
        ).toBe("true");
    });

    it("offers an extra only to who may give one, and keeps one already given", () => {
        const saved = (status: AttemptStatus) =>
            ({
                id: "a1",
                attemptNumber: 1,
                type: AttemptType.STANDARD_ATTEMPT,
                status,
                value: 984,
                penalty: 0,
            }) as unknown as Attempt;
        const extra = () =>
            screen.queryByRole("radio", { name: "Extra granted" });

        renderForm(saved(AttemptStatus.STANDARD));
        expect(extra()).not.toBeNull();
        cleanup();
        renderForm(saved(AttemptStatus.STANDARD), undefined, false);
        expect(extra()).toBeNull();
        cleanup();
        renderForm(saved(AttemptStatus.EXTRA_GIVEN), undefined, false);
        expect(extra()?.getAttribute("aria-checked")).toBe("true");
    });

    describe("without reordering", () => {
        const saved = (fields: Partial<Attempt>) =>
            ({
                id: "a2",
                attemptNumber: 2,
                type: AttemptType.STANDARD_ATTEMPT,
                status: AttemptStatus.STANDARD,
                value: 984,
                penalty: 0,
                replacedBy: null,
                ...fields,
            }) as unknown as Attempt;
        const attemptChips = () =>
            within(screen.getByRole("radiogroup", { name: "Attempt" }))
                .getAllByRole("radio")
                .map((radio) => radio.textContent);
        const save = () =>
            userEvent.click(
                screen.getByRole("button", { name: "Save attempt" })
            );

        it("keeps a saved attempt's number", () => {
            renderForm(saved({}), undefined, true, false);
            expect(attemptChips()).toEqual(["2"]);
        });

        it("keeps a given extra and its replacement when the time changes", async () => {
            const handleSubmit = renderForm(
                saved({ status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 }),
                undefined,
                true,
                false
            );
            expect(screen.queryByRole("radio", { name: "Counts" })).toBeNull();
            expect(screen.queryByText("Replaced by")).toBeNull();
            await userEvent.click(screen.getByRole("radio", { name: "+2" }));
            await save();
            expect(handleSubmit).toHaveBeenCalledWith(
                expect.objectContaining({
                    attemptNumber: 2,
                    penalty: 2,
                    status: AttemptStatus.EXTRA_GIVEN,
                    replacedBy: 1,
                })
            );
        });

        it("corrects the number of an incident only while resolving it", async () => {
            const handleSubmit = renderForm(
                saved({ status: AttemptStatus.UNRESOLVED }),
                undefined,
                true,
                false
            );
            expect(attemptChips()).toEqual(["2"]);
            await userEvent.click(
                screen.getByRole("radio", { name: "Counts" })
            );
            expect(attemptChips()).toEqual(["1", "2", "3", "4", "5"]);
            await userEvent.click(
                screen.getByRole("radio", { name: "Attempt 3" })
            );
            await save();
            expect(handleSubmit).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    attemptNumber: 3,
                    status: AttemptStatus.RESOLVED,
                })
            );
            await userEvent.click(
                screen.getByRole("radio", { name: "Extra granted" })
            );
            await save();
            expect(handleSubmit).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    attemptNumber: 2,
                    status: AttemptStatus.EXTRA_GIVEN,
                })
            );
        });
    });

    it("makes a replaced attempt wait again only for who may give an extra", () => {
        const replaced = {
            id: "a1",
            attemptNumber: 1,
            type: AttemptType.STANDARD_ATTEMPT,
            status: AttemptStatus.EXTRA_GIVEN,
            value: 984,
            penalty: 0,
            replacedBy: 1,
        } as unknown as Attempt;
        const notYet = () => screen.queryByRole("radio", { name: "Not yet" });
        renderForm(replaced);
        expect(notYet()).not.toBeNull();
        cleanup();
        renderForm(replaced, undefined, false);
        expect(notYet()).toBeNull();
    });

    it("saves a counted attempt with type and number from the attempt chips", async () => {
        const handleSubmit = renderForm();
        await userEvent.click(screen.getByRole("radio", { name: "Attempt 3" }));
        typeTime("984");
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(handleSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                type: AttemptType.STANDARD_ATTEMPT,
                attemptNumber: 3,
                status: AttemptStatus.STANDARD,
                value: 984,
                replacedBy: 0,
            })
        );
    });

    it("turns Extra granted into the extra-given status with its replacement", async () => {
        const handleSubmit = renderForm();
        await userEvent.click(
            screen.getByRole("radio", { name: "Extra granted" })
        );
        expect(screen.getByText(/optional/)).toBeTruthy();
        await userEvent.click(
            screen.getByRole("radio", { name: "Replaced by E1" })
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(handleSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                status: AttemptStatus.EXTRA_GIVEN,
                replacedBy: 1,
                type: AttemptType.STANDARD_ATTEMPT,
                attemptNumber: 1,
            })
        );
    });

    it("asks for a time instead of saving an empty counted attempt", async () => {
        const handleSubmit = renderForm();
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(screen.getByRole("alert").textContent).toBe(
            "Enter the time, or choose DNF or DNS."
        );
        expect(handleSubmit).not.toHaveBeenCalled();
    });

    it("keeps an open incident's state and resolves it when it counts", async () => {
        const handleSubmit = renderForm({
            id: "a1",
            type: AttemptType.EXTRA_ATTEMPT,
            attemptNumber: 1,
            status: AttemptStatus.UNRESOLVED,
            value: 1234,
            penalty: 0,
            replacedBy: null,
        } as Attempt);
        expect(
            screen
                .getByRole("radio", { name: "Extra attempt 1" })
                .getAttribute("aria-checked")
        ).toBe("true");
        expect(
            screen
                .getByRole("radio", { name: "Open incident" })
                .getAttribute("aria-checked")
        ).toBe("true");
        await userEvent.click(screen.getByRole("radio", { name: "Counts" }));
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(handleSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                status: AttemptStatus.RESOLVED,
                type: AttemptType.EXTRA_ATTEMPT,
                value: 1234,
            })
        );
    });

    it("saves the typed time when Enter is pressed in the time field", async () => {
        const handleSubmit = renderForm();
        await userEvent.type(screen.getByLabelText(/^Time/), "1102{Enter}");
        await vi.waitFor(() =>
            expect(handleSubmit).toHaveBeenCalledWith(
                expect.objectContaining({ value: 1102 })
            )
        );
    });

    it("focuses the time when entering a new attempt", () => {
        renderForm();
        expect(document.activeElement).toBe(screen.getByLabelText(/^Time/));
    });

    it("leaves the focus alone when editing an attempt", () => {
        renderForm({
            id: "a1",
            attemptNumber: 1,
            type: AttemptType.STANDARD_ATTEMPT,
            status: AttemptStatus.STANDARD,
            value: 1234,
            penalty: 0,
        } as Attempt);
        expect(document.activeElement).not.toBe(screen.getByLabelText(/^Time/));
    });

    it("keeps the number of an attempt saved past the format", async () => {
        const handleSubmit = renderForm({
            id: "a7",
            attemptNumber: 7,
            type: AttemptType.STANDARD_ATTEMPT,
            status: AttemptStatus.STANDARD,
            value: 1234,
            penalty: 0,
        } as Attempt);
        typeTime("1102");
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(handleSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ attemptNumber: 7, value: 1102 })
        );
    });
});
