import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import CompetitorPicker, { PickableCompetitor } from "./CompetitorPicker";

const competitors: PickableCompetitor[] = [
    { registrantId: 1, name: "Ada Example", problem: null },
    { registrantId: 12, name: "Bea Example", problem: null },
    { registrantId: 120, name: "Cid Example", problem: null },
    { registrantId: 13, name: "Dan Example", problem: "Has attempts" },
];

const Picker = ({ initial = [] }: { initial?: number[] }) => {
    const [value, setValue] = useState(initial);
    return (
        <CompetitorPicker
            competitors={competitors}
            value={value}
            onChange={setValue}
        />
    );
};

const field = () =>
    screen.getByRole("combobox", { name: "Competitor ID or name" });
const picked = () =>
    within(screen.getByRole("list", { name: "Picked competitors" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);

describe("CompetitorPicker", () => {
    it("takes the competitor with exactly the typed ID on Enter, then the next", async () => {
        render(<Picker />);

        await userEvent.type(field(), "12{Enter}");
        await userEvent.type(field(), "ada{Enter}");

        expect(picked()).toEqual(["12 Bea Example", "1 Ada Example"]);
        expect((field() as HTMLInputElement).value).toBe("");
    });

    it("takes the last one off with Backspace in the empty field", async () => {
        render(<Picker initial={[1, 12]} />);

        await userEvent.type(field(), "{Backspace}");

        expect(picked()).toEqual(["1 Ada Example"]);
    });

    it("shows why someone can't be picked, and doesn't pick them", async () => {
        render(<Picker />);

        await userEvent.type(field(), "13");
        expect(screen.getByText("Has attempts")).toBeTruthy();
        await userEvent.keyboard("{Enter}");

        expect(screen.queryByRole("list", { name: "Picked competitors" })).toBe(
            null
        );
    });

    it("says when nobody has the typed ID", async () => {
        render(<Picker />);

        await userEvent.type(field(), "99");

        expect(
            screen.getByText("Nobody with ID 99 in this round")
        ).toBeTruthy();
    });
});
