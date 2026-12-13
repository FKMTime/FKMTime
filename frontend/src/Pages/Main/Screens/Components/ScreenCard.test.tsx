import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Scene } from "@/lib/scenes";
import { defaultProgram, ScreenView } from "@/lib/screens";
import { ConfirmProvider } from "@/providers/ConfirmProvider";

import ScreenCard from "./ScreenCard";

const { resetScreenToScene } = vi.hoisted(() => ({
    resetScreenToScene: vi.fn(),
}));
vi.mock("@/lib/scenes", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/scenes")>()),
    resetScreenToScene,
}));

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
