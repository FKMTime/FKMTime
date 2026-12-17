import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Scene } from "@/lib/scenes";
import { defaultProgram, ScreenView } from "@/lib/screens";
import { ConfirmProvider } from "@/providers/ConfirmProvider";

import ScreenCard from "./ScreenCard";

const { resetScreenToScene, sendScreenCommand } = vi.hoisted(() => ({
    resetScreenToScene: vi.fn(),
    sendScreenCommand: vi.fn(),
}));
vi.mock("@/lib/screens", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/screens")>()),
    sendScreenCommand,
}));
vi.mock("@/lib/scenes", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/scenes")>()),
    resetScreenToScene,
}));

// The live view of an online screen loads the competition's data
vi.mock("@/Components/screen/ScreenStage", () => ({ default: () => null }));

const tv = (changes: Partial<ScreenView> = {}): ScreenView => ({
    id: "screen-1",
    name: "TV by the stage",
    roomId: null,
    roomName: null,
    program: { kind: "blank" },
    theme: "light",
    soundEnabled: false,
    volume: 70,
    announcements: true,
    sceneOverride: true,
    online: true,
    lastSeenAt: null,
    status: null,
    ...changes,
});

const lunch: Scene = {
    id: "lunch",
    name: "Lunch break",
    programs: {},
    otherScreens: { kind: "message", text: "Lunch", subtitle: null },
    activityId: null,
    promptAnsweredAt: null,
};

const renderCard = (screenView: ScreenView, activeScene: Scene | null) =>
    render(
        <ConfirmProvider>
            <ScreenCard
                screen={screenView}
                activeScene={activeScene}
                rooms={[]}
                now={Date.now()}
                onEdit={() => undefined}
            />
        </ConfirmProvider>
    );

describe("ScreenCard and scenes", () => {
    beforeEach(() => {
        resetScreenToScene.mockReset().mockResolvedValue({ ok: true });
    });

    it("marks a screen changed by hand and resets it to the scene", async () => {
        renderCard(tv(), lunch);
        expect(screen.getByText("Changed from Lunch break")).not.toBeNull();
        await userEvent.click(
            screen.getByRole("button", { name: "Reset to scene" })
        );
        expect(resetScreenToScene).toHaveBeenCalledWith("screen-1");
    });

    it("says nothing when it still shows the scene, or no scene is on", () => {
        renderCard(tv({ sceneOverride: false }), lunch);
        expect(screen.queryByText(/Changed from/)).toBeNull();
    });

    it("says nothing when the scene keeps the screen as it is", () => {
        renderCard(tv({ program: defaultProgram() }), {
            ...lunch,
            otherScreens: null,
        });
        expect(
            screen.queryByRole("button", { name: "Reset to scene" })
        ).toBeNull();
    });
});

describe("ScreenCard", () => {
    beforeEach(() => {
        sendScreenCommand.mockReset().mockResolvedValue({ ok: true });
    });

    it("says what showing the name does, and sends it", async () => {
        renderCard(tv(), null);
        await userEvent.click(
            screen.getByRole("button", { name: "Show device name on TV" })
        );
        expect(sendScreenCommand).toHaveBeenCalledWith("screen-1", "identify");
    });

    it("takes the name off the TV with a second click", async () => {
        renderCard(
            tv({
                status: {
                    showing: { kind: "identify" },
                    soundAllowed: true,
                    size: null,
                },
            }),
            null
        );
        await userEvent.click(
            screen.getByRole("button", {
                name: "Hide device name on TV",
                pressed: true,
            })
        );
        expect(sendScreenCommand).toHaveBeenCalledWith("screen-1", "hideName");
    });

    it("opens the screen's view large, beside what it shows", async () => {
        renderCard(tv({ online: false }), null);
        await userEvent.click(
            screen.getByRole("button", { name: "Change what it shows" })
        );
        expect(
            screen.getByRole("dialog", { name: "TV by the stage" })
        ).not.toBeNull();
        expect(
            screen.getByRole("button", { name: "Full screen" })
        ).not.toBeNull();
        expect(
            screen.getByRole("button", { name: "Clock", pressed: true })
        ).not.toBeNull();
    });
});
