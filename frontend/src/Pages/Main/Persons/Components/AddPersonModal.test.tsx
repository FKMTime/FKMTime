import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addPerson } from "@/lib/persons";

import AddPersonModal from "./AddPersonModal";

const toast = vi.fn();
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/persons", () => ({
    addPerson: vi.fn(() => Promise.resolve({ status: 201, isPhone: false })),
    getPersonFromWCAByWcaId: vi.fn(),
}));

/** Fills in a staff member with the given card and submits the form */
const addStaffMember = async (cardId: string) => {
    await userEvent.type(screen.getByLabelText("Name"), "Sam Example");
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(await screen.findByRole("option", { name: "Male" }));
    await userEvent.type(screen.getByLabelText("Card"), cardId);
    await userEvent.click(screen.getByRole("button", { name: "Add person" }));
};

describe("AddPersonModal", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("says a phone is not a card", async () => {
        vi.mocked(addPerson).mockResolvedValueOnce({
            status: 400,
            isPhone: true,
        });
        const onClose = vi.fn();
        render(<AddPersonModal isOpen onClose={onClose} />);

        await addStaffMember("9223372036854788153");

        expect(
            await screen.findByText("That is a phone, not a card")
        ).toBeTruthy();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("says nothing of a phone when the person is refused for another reason", async () => {
        vi.mocked(addPerson).mockResolvedValueOnce({
            status: 400,
            isPhone: false,
        });
        render(<AddPersonModal isOpen onClose={vi.fn()} />);

        await addStaffMember("456");

        expect(await screen.findByText("Something went wrong")).toBeTruthy();
    });
});
