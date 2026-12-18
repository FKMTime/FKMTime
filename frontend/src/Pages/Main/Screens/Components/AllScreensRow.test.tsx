import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
    commonProgram,
    defaultProgram,
    Program,
    ScreenView,
} from "@/lib/screens";

import AllScreensRow from "./AllScreensRow";

const { updateScreen } = vi.hoisted(() => ({ updateScreen: vi.fn() }));
vi.mock("@/lib/screens", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/screens")>()),
    updateScreen,
}));

vi.mock("@/Components/screen/ScreenStage", () => ({ default: () => null }));

const tv = (id: string, name: string, program: Program): ScreenView => ({
    id,
    name,
    roomId: null,
    roomName: null,
    program,
    theme: "light",
    soundEnabled: false,
    volume: 70,
    announcements: true,
    sceneOverride: false,
    online: false,
    lastSeenAt: null,
    status: null,
});

const entrance = tv("entrance", "Entrance TV", defaultProgram());
const stage = tv("stage", "Stage TV", { kind: "blank" });

const renderRow = (screens: ScreenView[]) =>
    render(<AllScreensRow screens={screens} rooms={[]} now={Date.now()} />);

const choice = (name: string) =>
    within(screen.getByRole("region", { name: "What it shows" })).getByRole(
        "button",
        { name }
    );

describe("AllScreensRow", () => {
    beforeEach(() => {
        updateScreen.mockReset();
        updateScreen.mockResolvedValue({ ok: true });
    });

    it("finds the program every screen shows, or none when they differ", () => {
        expect(
            commonProgram([entrance, { ...stage, program: defaultProgram() }])
        ).toEqual(defaultProgram());
        expect(commonProgram([entrance, stage])).toBeNull();
    });

    it("says when the screens show different things", () => {
        renderRow([entrance, stage]);
        expect(
            screen.getByRole("region", { name: "All screens" }).textContent
        ).toContain("Different things");
    });

    it("puts every screen on one slide in a click", async () => {
        renderRow([entrance, stage]);
        await userEvent.click(
            screen.getByRole("button", { name: "Change what they all show" })
        );
        // Neither way is marked while they differ
        expect(
            screen.getByRole("button", {
                name: "Slides in turn",
                pressed: false,
            })
        ).not.toBeNull();
        await userEvent.click(choice("One slide"));
        // Picking the way sends nothing until the slide is picked
        expect(updateScreen).not.toHaveBeenCalled();
        await userEvent.click(choice("Schedule"));
        const program = { kind: "pinned", slide: { type: "schedule" } };
        expect(updateScreen).toHaveBeenCalledWith("entrance", { program });
        expect(updateScreen).toHaveBeenCalledWith("stage", { program });
        expect(updateScreen).toHaveBeenCalledTimes(2);
    });

    it("sends a message to every screen", async () => {
        renderRow([entrance, stage]);
        await userEvent.click(
            screen.getByRole("button", { name: "Change what they all show" })
        );
        await userEvent.click(choice("Message"));
        await userEvent.type(
            screen.getByRole("textbox", { name: "Message" }),
            "Lunch break, back at 13:00{Enter}"
        );
        const program = {
            kind: "message",
            text: "Lunch break, back at 13:00",
            subtitle: null,
        };
        expect(updateScreen).toHaveBeenCalledTimes(2);
        expect(updateScreen).toHaveBeenCalledWith("entrance", { program });
        expect(updateScreen).toHaveBeenCalledWith("stage", { program });
    });
});
