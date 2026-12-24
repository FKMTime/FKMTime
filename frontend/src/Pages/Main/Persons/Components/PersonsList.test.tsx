import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Competition, Person } from "@/lib/interfaces";

import PersonsList from "./PersonsList";

const person = {
    id: "p1",
    registrantId: 7,
    name: "Anna Example",
    wcaId: "2019EXAM01",
    canCompete: true,
    gender: "f",
} as Person;

const competition = (useFkmTimeDevices: boolean) =>
    ({ useFkmTimeDevices, wcif: { persons: [] } }) as unknown as Competition;

const loginAs = (roles: string[]) =>
    localStorage.setItem(
        "fkmtime-userInfo",
        JSON.stringify({ username: "u", roles })
    );

const desktopRow = () => screen.getAllByRole("row")[1];

describe("PersonsList", () => {
    afterEach(() => localStorage.clear());

    it("gives delegates card assignment first and the rest in the menu", async () => {
        loginAs(["DELEGATE"]);
        const onOpenDialog = vi.fn();
        render(
            <MemoryRouter>
                <PersonsList
                    persons={[person]}
                    competition={competition(true)}
                    onOpenDialog={onOpenDialog}
                />
            </MemoryRouter>
        );
        const row = desktopRow();
        await userEvent.click(
            within(row).getByRole("button", { name: "Assign card" })
        );
        expect(onOpenDialog).toHaveBeenCalledWith("card", person);

        await userEvent.click(
            within(row).getByRole("button", {
                name: "More actions for Anna Example",
            })
        );
        expect(
            (await screen.findAllByRole("menuitem")).map((i) => i.textContent)
        ).toEqual(["Groups", "Warnings", "Issue warning"]);
    });

    it("shows staff without devices the groups and links the name to the profile", () => {
        loginAs(["STAGE_LEADER"]);
        render(
            <MemoryRouter>
                <PersonsList
                    persons={[person]}
                    competition={competition(false)}
                    onOpenDialog={vi.fn()}
                />
            </MemoryRouter>
        );
        const row = desktopRow();
        expect(
            within(row).getByRole("button", { name: "Groups" })
        ).toBeTruthy();
        expect(
            within(row)
                .getByRole("link", { name: "Anna Example" })
                .getAttribute("href")
        ).toBe("/persons/p1");
        expect(
            within(row).queryByRole("button", {
                name: "More actions for Anna Example",
            })
        ).toBeNull();
        expect(screen.queryByText("Card")).toBeNull();
    });

    it("marks who has a phone linked when the competition uses devices", () => {
        loginAs(["DELEGATE"]);
        render(
            <MemoryRouter>
                <PersonsList
                    persons={[
                        { ...person, hasPhone: true },
                        { ...person, id: "p2", name: "Ben Example" },
                    ]}
                    competition={competition(true)}
                    onOpenDialog={vi.fn()}
                />
            </MemoryRouter>
        );
        expect(
            screen.getByRole("columnheader", { name: "Phone" })
        ).toBeTruthy();
        const [withPhone, withoutPhone] = screen.getAllByRole("row").slice(1);
        expect(within(withPhone).getByLabelText("Phone linked")).toBeTruthy();
        expect(
            within(withPhone).getByLabelText("No card assigned")
        ).toBeTruthy();
        expect(within(withPhone).getByLabelText("Not checked in")).toBeTruthy();
        expect(
            within(withoutPhone).getByLabelText("No phone linked")
        ).toBeTruthy();
    });
});
