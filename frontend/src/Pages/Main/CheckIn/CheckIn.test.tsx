import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Person } from "@/lib/interfaces";
import {
    checkedInCount,
    checkIn,
    getPersonInfoByCardIdWithSensitiveData,
    getPersons,
    undoCheckIn,
} from "@/lib/persons";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import CheckIn from "./CheckIn";
import CheckInPanel from "./Components/CheckInPanel";

vi.mock("@/lib/persons", async (importOriginal) => {
    const { isPhoneRefusal } =
        await importOriginal<typeof import("@/lib/persons")>();
    const countMock = vi.fn();
    const personsMock = vi.fn().mockResolvedValue({ data: [] });
    const pages = new Map<string, object>();
    return {
        checkedInCount: countMock,
        checkIn: vi.fn(),
        isPhoneRefusal,
        getPersonInfoByCardIdWithSensitiveData: vi.fn(),
        getPersons: personsMock,
        undoCheckIn: vi.fn(),
        // The queries call the mocks above, so the tests can stub those
        checkInCountsQuery: {
            key: "person/check-in",
            fetch: () => countMock(),
        },
        personsPageQuery: (params: {
            page: number;
            pageSize: number;
            search?: string;
        }) => {
            const key = JSON.stringify(params);
            const page = pages.get(key) ?? {
                key,
                fetch: () =>
                    personsMock(params.page, params.pageSize, params.search),
            };
            pages.set(key, page);
            return page;
        },
    };
});
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
const showUndo = vi.fn();
vi.mock("@/hooks/useUndoToast", () => ({ useUndoToast: () => showUndo }));

const newcomer = {
    id: "p1",
    registrantId: 7,
    name: "Anna Example",
    countryIso2: "PL",
    canCompete: true,
    gender: "f",
} as Person;

describe("CheckInPanel", () => {
    it("requires a card and every newcomer check before checking in", async () => {
        const onCheckIn = vi.fn();
        render(
            <CheckInPanel
                person={newcomer}
                error=""
                isLoading={false}
                onCheckIn={onCheckIn}
                onCancel={vi.fn()}
            />
        );
        const submit = screen.getByRole("button", {
            name: "Check in and assign card",
        });
        expect((submit as HTMLButtonElement).disabled).toBe(true);

        await userEvent.type(screen.getByLabelText(/Scan a card/), "0004");
        expect((submit as HTMLButtonElement).disabled).toBe(true);

        const checks = screen.getAllByRole("checkbox");
        expect(checks).toHaveLength(4);
        for (const checkbox of checks) await userEvent.click(checkbox);
        for (const checkbox of checks) {
            await userEvent.click(checkbox);
            expect((submit as HTMLButtonElement).disabled).toBe(true);
            await userEvent.click(checkbox);
        }
        const card = screen.getByLabelText(/Scan a card/);
        await userEvent.clear(card);
        expect((submit as HTMLButtonElement).disabled).toBe(true);
        await userEvent.type(card, "0004");
        expect(
            screen.getByRole("checkbox", {
                name: /date of birth .* matches the printed competitor list/,
            })
        ).toBeTruthy();
        await userEvent.click(submit);
        expect(onCheckIn).toHaveBeenCalledWith("0004");
    });

    it("checks in a competitor who already has a card straight away", async () => {
        const onCheckIn = vi.fn();
        render(
            <CheckInPanel
                person={{ ...newcomer, wcaId: "2019EXAM01", cardId: "0009" }}
                error=""
                isLoading={false}
                onCheckIn={onCheckIn}
                onCancel={vi.fn()}
            />
        );
        expect(screen.queryByRole("checkbox")).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "Check in" }));
        expect(onCheckIn).toHaveBeenCalledWith("0009");
    });
});

describe("CheckIn", () => {
    beforeEach(() => {
        clearQueryCache();
        vi.mocked(checkedInCount).mockResolvedValue({
            checkedInPersonsCount: 16,
            totalPersonsCount: 18,
        });
    });

    it("shows card scan problems inline", async () => {
        vi.mocked(getPersonInfoByCardIdWithSensitiveData)
            .mockResolvedValueOnce({ status: 404, data: null })
            .mockResolvedValueOnce({
                status: 200,
                data: { ...newcomer, checkedInAt: new Date() },
            });
        renderWithQueryClient(<CheckIn />);
        const scan = await screen.findByLabelText("Scan the competitor's card");
        expect(screen.getByText("2 to go")).toBeTruthy();

        await userEvent.type(scan, "1111{Enter}");
        expect((await screen.findByRole("alert")).textContent).toBe(
            "This card is not assigned to anyone."
        );

        await userEvent.type(scan, "2222{Enter}");
        expect((await screen.findByRole("alert")).textContent).toBe(
            "Anna Example is already checked in."
        );
    });

    it("checks in a scanned competitor and lists them as just checked in", async () => {
        vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue({
            status: 200,
            data: { ...newcomer, wcaId: "2019EXAM01", cardId: "0009" },
        });
        vi.mocked(checkIn).mockResolvedValue({ status: 200, data: {} });
        renderWithQueryClient(<CheckIn />);
        await userEvent.type(
            await screen.findByLabelText("Scan the competitor's card"),
            "0009{Enter}"
        );
        await userEvent.click(
            await screen.findByRole("button", { name: "Check in" })
        );
        expect(checkIn).toHaveBeenCalledWith("p1", "0009");
        expect(await screen.findByText("Just checked in")).toBeTruthy();
    });

    it("undoes a check-in from the toast, keeping a card they already had", async () => {
        vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue({
            status: 200,
            data: { ...newcomer, wcaId: "2019EXAM01", cardId: "0009" },
        });
        vi.mocked(checkIn).mockResolvedValue({ status: 200, data: {} });
        vi.mocked(undoCheckIn).mockResolvedValue(204);
        showUndo.mockClear();
        renderWithQueryClient(<CheckIn />);
        await userEvent.type(
            await screen.findByLabelText("Scan the competitor's card"),
            "0009{Enter}"
        );
        await userEvent.click(
            await screen.findByRole("button", { name: "Check in" })
        );
        await screen.findByText("Just checked in");
        expect(showUndo).toHaveBeenCalledWith(
            expect.objectContaining({ title: "Anna Example checked in" })
        );

        await act(() => showUndo.mock.calls[0][0].onUndo());
        expect(undoCheckIn).toHaveBeenCalledWith("p1", false);
        expect(screen.queryByText("Just checked in")).toBeNull();
    });

    describe("from the keyboard", () => {
        const returning = { ...newcomer, wcaId: "2019EXAM01", cardId: "0009" };

        beforeEach(() => {
            vi.mocked(checkIn).mockReset().mockResolvedValue({
                status: 200,
                data: {},
            });
        });

        it("keeps the scanned card and checks in on a second Enter", async () => {
            vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue(
                {
                    status: 200,
                    data: returning,
                }
            );
            renderWithQueryClient(<CheckIn />);
            const scan = await screen.findByLabelText(
                "Scan the competitor's card"
            );
            await userEvent.type(scan, "0009{Enter}");
            await screen.findByRole("form", { name: "Check in Anna Example" });
            expect((scan as HTMLInputElement).value).toBe("0009");

            await userEvent.keyboard("{Enter}");
            expect(checkIn).toHaveBeenCalledWith("p1", "0009");
            await screen.findByText("Just checked in");
            expect((scan as HTMLInputElement).value).toBe("");
            expect(document.activeElement).toBe(scan);
        });

        it.each([
            [
                {
                    code: "PHONE_NOT_CARD",
                    message: "That is a phone, not a card",
                },
                "That is a phone, not a card.",
            ],
            [
                { message: "cardId is required" },
                "Something went wrong. Try again.",
            ],
        ])("explains a refused card (%o)", async (data, text) => {
            vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue(
                {
                    status: 200,
                    data: returning,
                }
            );
            vi.mocked(checkIn).mockResolvedValue({ status: 400, data });
            renderWithQueryClient(<CheckIn />);
            const scan = await screen.findByLabelText(
                "Scan the competitor's card"
            );
            await userEvent.type(scan, "0009{Enter}");
            await screen.findByRole("form", { name: "Check in Anna Example" });

            await userEvent.keyboard("{Enter}");
            expect(await screen.findByText(text)).toBeTruthy();
        });

        it("replaces the kept card when the next one is scanned", async () => {
            vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue(
                {
                    status: 200,
                    data: returning,
                }
            );
            renderWithQueryClient(<CheckIn />);
            const scan = await screen.findByLabelText(
                "Scan the competitor's card"
            );
            await userEvent.type(scan, "0009{Enter}");
            await screen.findByRole("form", { name: "Check in Anna Example" });

            await userEvent.keyboard("0010");
            expect((scan as HTMLInputElement).value).toBe("0010");
        });

        it("keeps the name and checks in on a second Enter", async () => {
            vi.mocked(getPersons).mockResolvedValue({ data: [returning] });
            renderWithQueryClient(<CheckIn />);
            const search = await screen.findByLabelText(
                "Find a competitor by name"
            );
            await userEvent.type(search, "Anna");
            await screen.findByRole("button", { name: /Anna Example/ });

            await userEvent.keyboard("{Enter}");
            await screen.findByRole("form", { name: "Check in Anna Example" });
            expect((search as HTMLInputElement).value).toBe("Anna");

            await userEvent.keyboard("{Enter}");
            expect(checkIn).toHaveBeenCalledWith("p1", "0009");
            await screen.findByText("Just checked in");
            expect(document.activeElement).toBe(search);
        });

        it("leaves newcomers to their checks", async () => {
            vi.mocked(getPersonInfoByCardIdWithSensitiveData).mockResolvedValue(
                {
                    status: 200,
                    data: { ...newcomer, cardId: "0004" },
                }
            );
            renderWithQueryClient(<CheckIn />);
            const scan = await screen.findByLabelText(
                "Scan the competitor's card"
            );
            await userEvent.type(scan, "0004{Enter}");
            await screen.findByRole("form", { name: "Check in Anna Example" });

            await userEvent.type(scan, "{Enter}");
            expect(checkIn).not.toHaveBeenCalled();
            expect(
                await screen.findByText(
                    "Tick the newcomer checks to check them in."
                )
            ).toBeTruthy();
        });
    });
});
