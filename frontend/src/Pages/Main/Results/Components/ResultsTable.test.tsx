import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { updateAttempt } from "@/lib/attempt";
import { refreshMyDelegateGrants } from "@/lib/delegateGrants";
import { Attempt, Result } from "@/lib/interfaces";
import { RankedResult } from "@/lib/ranking";
import { deleteResultById } from "@/lib/results";
import { ConfirmProvider } from "@/providers/ConfirmProvider";

import ResultsTable, { ResultsTableLive } from "./ResultsTable";

vi.mock("@/lib/results", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    deleteResultById: vi.fn(async () => 204),
}));
vi.mock("@/lib/attempt", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    updateAttempt: vi.fn(async () => ({ status: 200 })),
}));
vi.mock("@/hooks/useDelegateAccess", () => ({
    useDelegateAccess: () => ({
        active: access.active,
        can: () => true,
        canEditResult: () => true,
    }),
}));
vi.mock("@/lib/delegateGrants", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    refreshMyDelegateGrants: vi.fn(async () => undefined),
}));

const access = vi.hoisted(() => ({ active: [] as { id: string }[] }));

/** The phone row's own button, which opens its attempts */
const rowToggle = () =>
    screen
        .getAllByRole("button")
        .find((button) => button.hasAttribute("aria-controls"))!;

const attempt = (attemptNumber: number, value: number, minute: number) =>
    ({
        id: `a${attemptNumber}`,
        attemptNumber,
        value,
        penalty: 0,
        type: "STANDARD_ATTEMPT",
        status: "STANDARD",
        replacedBy: null,
        solvedAt: `2026-05-01T10:${String(minute).padStart(2, "0")}:00Z`,
        createdAt: `2026-05-01T10:${String(minute).padStart(2, "0")}:00Z`,
    }) as unknown as Attempt;

const row = {
    result: {
        id: "res1",
        roundId: "333-r1",
        person: { name: "Anna Example", registrantId: 7 },
        attempts: [],
    } as unknown as Result,
    position: 1,
    submitted: [],
    average: 1000,
} as RankedResult;

describe("ResultsTable", () => {
    it("opens the result as the primary action and deletes from the menu", async () => {
        const onChanged = vi.fn();
        render(
            <ConfirmProvider>
                <MemoryRouter initialEntries={["/results/round/333-r1"]}>
                    <Routes>
                        <Route
                            path="/results/round/:id"
                            element={
                                <ResultsTable
                                    rows={[row]}
                                    maxAttempts={5}
                                    format="a"
                                    onChanged={onChanged}
                                />
                            }
                        />
                        <Route
                            path="/results/:id"
                            element={<p>Result page</p>}
                        />
                    </Routes>
                </MemoryRouter>
            </ConfirmProvider>
        );
        const desktopRow = screen.getAllByRole("row")[1];
        expect(desktopRow.textContent).toContain("Anna Example (7)");
        expect(desktopRow.textContent).toContain("10.00");

        await userEvent.click(
            within(desktopRow).getByRole("button", {
                name: "More actions for Anna Example",
            })
        );
        const items = await screen.findAllByRole("menuitem");
        expect(items.map((i) => i.textContent)).toEqual(["Delete result"]);
        await userEvent.click(items[0]);
        const dialog = await screen.findByRole("dialog");
        expect(deleteResultById).not.toHaveBeenCalled();
        await userEvent.click(
            within(dialog).getByRole("button", { name: "Delete result" })
        );
        expect(deleteResultById).toHaveBeenCalledWith("res1");
        expect(onChanged).toHaveBeenCalledOnce();

        await userEvent.click(
            within(desktopRow).getByRole("button", { name: "View attempts" })
        );
        expect(await screen.findByText("Result page")).toBeTruthy();
    });

    it("shows WCA live results flags, badges and results only the WCA has", async () => {
        const onClearOnlyInWca = vi.fn();
        const live: ResultsTableLive = {
            byResultId: new Map([
                [
                    "res1",
                    {
                        resultId: "res1",
                        personId: "p1",
                        registrationId: 301,
                        status: "REJECTED",
                        error: "Not registered for 333 on the WCA website",
                        sentAt: null,
                        advancing: "mayAdvance",
                        wcaAttempts: null,
                        differs: false,
                    },
                ],
            ]),
            onlyInWca: [
                {
                    registrationId: 305,
                    name: "Typed In Example",
                    wcaId: null,
                    attempts: [1500, -1],
                },
            ],
            itemsFor: () => [],
            onClearOnlyInWca,
        };
        render(
            <ConfirmProvider>
                <MemoryRouter>
                    <ResultsTable
                        rows={[row]}
                        maxAttempts={5}
                        format="a"
                        onChanged={vi.fn()}
                        live={live}
                    />
                </MemoryRouter>
            </ConfirmProvider>
        );
        const [, desktopRow, onlyRow] = screen.getAllByRole("row");
        expect(desktopRow.textContent).toContain("May advance");
        expect(
            within(desktopRow).getByTitle(
                "Not registered for 333 on the WCA website"
            ).textContent
        ).toBe("Not accepted");

        expect(onlyRow.textContent).toContain("Typed In Example");
        expect(onlyRow.textContent).toContain("Only in WCA live results");
        expect(onlyRow.textContent).toContain("15.00");
        expect(onlyRow.textContent).toContain("DNF");
        await userEvent.click(
            within(onlyRow).getByRole("button", {
                name: "More actions for Typed In Example",
            })
        );
        await userEvent.click(
            await screen.findByRole("menuitem", {
                name: "Clear in WCA live results",
            })
        );
        expect(onClearOnlyInWca).toHaveBeenCalledWith(live.onlyInWca[0]);
    });

    it("opens a phone row's attempts in place and adds +2 to the last one", async () => {
        const attempts = [
            attempt(1, 912, 1),
            attempt(2, 1044, 3),
            attempt(3, 876, 5),
            attempt(4, 1101, 7),
            attempt(5, 958, 9),
        ];
        const onChanged = vi.fn();
        render(
            <ConfirmProvider>
                <MemoryRouter initialEntries={["/results/round/333-r1"]}>
                    <Routes>
                        <Route
                            path="/results/round/:id"
                            element={
                                <ResultsTable
                                    rows={[
                                        {
                                            ...row,
                                            result: { ...row.result, attempts },
                                            submitted: attempts,
                                            average: 971,
                                        },
                                    ]}
                                    maxAttempts={5}
                                    format="a"
                                    onChanged={onChanged}
                                />
                            }
                        />
                        <Route
                            path="/results/:id"
                            element={<p>Result page</p>}
                        />
                    </Routes>
                </MemoryRouter>
            </ConfirmProvider>
        );
        const toggle = rowToggle();
        expect(toggle.textContent).toContain("Anna Example");
        expect(toggle.textContent).not.toContain("(7)");

        await userEvent.click(toggle);
        expect(toggle.getAttribute("aria-expanded")).toBe("true");
        const strip = screen.getByRole("list", {
            name: "Attempts of Anna Example",
        });
        expect(
            within(strip)
                .getAllByRole("listitem")
                .map((item) => item.textContent)
        ).toEqual(["19.12", "210.44", "3(8.76)", "4(11.01)", "59.58"]);
        expect(screen.getByText("Last attempt: 9.58")).toBeTruthy();

        await userEvent.click(screen.getByRole("button", { name: "+2" }));
        expect(updateAttempt).toHaveBeenCalledWith(
            expect.objectContaining({ id: "a5", penalty: 2 })
        );
        expect(onChanged).toHaveBeenCalled();

        await userEvent.click(
            screen.getByRole("button", { name: "All attempts of Anna Example" })
        );
        expect(await screen.findByText("Result page")).toBeTruthy();
    });

    it("checks again who delegate access covers when a phone row opens", async () => {
        const open = async (active: { id: string }[]) => {
            access.active = active;
            const { unmount } = render(
                <ConfirmProvider>
                    <MemoryRouter>
                        <ResultsTable
                            rows={[row]}
                            maxAttempts={5}
                            format="a"
                            onChanged={vi.fn()}
                        />
                    </MemoryRouter>
                </ConfirmProvider>
            );
            await userEvent.click(rowToggle());
            await userEvent.click(rowToggle());
            unmount();
        };
        await open([]);
        expect(refreshMyDelegateGrants).not.toHaveBeenCalled();
        await open([{ id: "grant1" }]);
        expect(refreshMyDelegateGrants).toHaveBeenCalledTimes(1);
        access.active = [];
    });

    it("says which attempt was entered last in Latest order", () => {
        vi.useFakeTimers({ now: new Date("2026-05-01T10:16:00Z") });
        const attempts = [attempt(1, 912, 1), attempt(2, 1044, 9)];
        render(
            <ConfirmProvider>
                <MemoryRouter>
                    <ResultsTable
                        rows={[
                            {
                                ...row,
                                result: { ...row.result, attempts },
                                submitted: attempts,
                                average: null,
                            },
                        ]}
                        maxAttempts={5}
                        format="a"
                        onChanged={vi.fn()}
                        showLastEntered
                    />
                </MemoryRouter>
            </ConfirmProvider>
        );
        vi.useRealTimers();
        expect(rowToggle().textContent).toContain("Attempt 2, 7 min ago");
    });
});
