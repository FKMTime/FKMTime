import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultProgram, ScreenView } from "@/lib/screens";

import ScreenModal from "./ScreenModal";

const { updateScreen, addScreen } = vi.hoisted(() => ({
    updateScreen: vi.fn(),
    addScreen: vi.fn(),
}));
vi.mock("@/lib/screens", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/screens")>()),
    updateScreen,
    addScreen,
}));

const tv: ScreenView = {
    id: "screen-1",
    name: "TV by the stage",
    roomId: null,
    roomName: null,
    program: { kind: "message", text: "Lunch", subtitle: null },
    theme: "light",
    soundEnabled: false,
    volume: 70,
    announcements: true,
    sceneOverride: false,
    online: true,
    lastSeenAt: null,
    status: null,
};

describe("ScreenModal", () => {
    beforeEach(() => {
        updateScreen.mockReset().mockResolvedValue({ ok: true });
        addScreen.mockReset().mockResolvedValue({ ok: true });
    });

    it("changes the screen's settings without touching what it shows", async () => {
        render(<ScreenModal isOpen onClose={vi.fn()} rooms={[]} screen={tv} />);
        // What the screen shows is changed with Show…, not here
        expect(screen.queryByText("Slides in turn")).toBeNull();

        const name = screen.getByLabelText("Name");
        await userEvent.clear(name);
        await userEvent.type(name, "TV by the door");
        await userEvent.click(screen.getByRole("button", { name: "Save" }));

        expect(updateScreen).toHaveBeenCalledOnce();
        const [, changes] = updateScreen.mock.calls[0];
        expect(changes).toMatchObject({ name: "TV by the door" });
        expect(changes).not.toHaveProperty("program");
    });

    it("adds a screen without a program, so it starts on today's slides", async () => {
        render(<ScreenModal isOpen onClose={vi.fn()} rooms={[]} code="K7QD" />);
        await userEvent.type(screen.getByLabelText("Name"), "TV by the door");
        await userEvent.click(
            screen.getByRole("button", { name: "Add screen" })
        );

        const [code, changes] = addScreen.mock.calls[0];
        expect(code).toBe("K7QD");
        expect(changes).not.toHaveProperty("program");
    });

    it("edits only what the screen shows from Show…", async () => {
        render(
            <ScreenModal
                isOpen
                onClose={vi.fn()}
                rooms={[]}
                screen={{ ...tv, program: defaultProgram() }}
                only="program"
            />
        );
        expect(screen.queryByLabelText("Name")).toBeNull();
        expect(screen.getByText("Slides in turn")).not.toBeNull();

        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(Object.keys(updateScreen.mock.calls[0][1])).toEqual(["program"]);
    });
});
