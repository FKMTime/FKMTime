import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ScheduleActivityOption } from "@/lib/scenes";

import SceneActivityPicker from "./SceneActivityPicker";

const activities: ScheduleActivityOption[] = [
    {
        id: 1,
        name: "Lunch",
        roomName: "Main Hall",
        startTime: "2026-03-07T11:30:00Z",
        endTime: "2026-03-07T12:15:00Z",
        timezone: "Europe/Warsaw",
    },
    {
        id: 2,
        name: "Skewb, Round 1",
        roomName: "Main Hall",
        startTime: "2026-03-07T12:15:00Z",
        endTime: "2026-03-07T13:00:00Z",
        timezone: "Europe/Warsaw",
    },
    {
        id: 3,
        name: "Lunch",
        roomName: "Main Hall",
        startTime: "2026-03-08T11:00:00Z",
        endTime: "2026-03-08T11:45:00Z",
        timezone: "Europe/Warsaw",
    },
];

describe("SceneActivityPicker", () => {
    it("groups the schedule by day and picks the activity typed for", async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(
            <SceneActivityPicker
                activities={activities}
                value={null}
                onChange={onChange}
            />
        );

        const trigger = screen.getByRole("combobox");
        expect(trigger.textContent).toContain("Never: I apply it myself");
        await user.click(trigger);
        expect(screen.getByText("Saturday 7 March")).toBeTruthy();
        expect(screen.getByText("Sunday 8 March")).toBeTruthy();

        await user.type(
            screen.getByPlaceholderText("Search the schedule…"),
            "skewb"
        );
        expect(screen.queryByText("Lunch")).toBeNull();
        await user.click(screen.getByText("Skewb, Round 1"));

        expect(onChange).toHaveBeenCalledWith(2);
    });

    it("tells the same activity on two days apart and goes back to by hand", async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(
            <SceneActivityPicker
                activities={activities}
                value={3}
                onChange={onChange}
            />
        );

        const trigger = screen.getByRole("combobox");
        expect(trigger.textContent).toContain("Lunch starts · Main Hall");

        await user.click(trigger);
        expect(screen.getAllByText("Lunch")).toHaveLength(2);
        await user.click(screen.getByRole("option", { name: /Lunch.*12:30/ }));
        expect(onChange).toHaveBeenLastCalledWith(1);

        await user.click(trigger);
        await user.click(screen.getByRole("option", { name: /Lunch.*12:00/ }));
        expect(onChange).toHaveBeenLastCalledWith(3);

        await user.click(trigger);
        await user.click(
            screen.getByRole("option", { name: /never: i apply it myself/i })
        );

        expect(onChange).toHaveBeenCalledWith(null);
    });
});
