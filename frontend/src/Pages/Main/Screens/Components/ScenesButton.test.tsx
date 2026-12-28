import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Scene, ScenesList } from "@/lib/scenes";
import { defaultProgram } from "@/lib/screens";

import ScenesButton from "./ScenesButton";

const { applyScene } = vi.hoisted(() => ({ applyScene: vi.fn() }));
vi.mock("@/lib/scenes", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/scenes")>()),
    applyScene,
}));

const scene = (id: string, name: string): Scene => ({
    id,
    name,
    programs: {},
    otherScreens: defaultProgram(),
    activityId: null,
    promptAnsweredAt: null,
});

const list: ScenesList = {
    scenes: [scene("lunch", "Lunch"), scene("competition", "Competition")],
    activeSceneId: "competition",
};

describe("ScenesButton", () => {
    beforeEach(() => {
        applyScene.mockReset();
        applyScene.mockResolvedValue({ ok: true });
    });

    it("names the scene on now, and lists the scenes only once opened", () => {
        render(<ScenesButton list={list} screens={[]} />);
        expect(
            screen.getByRole("button", { name: /Scenes/ }).textContent
        ).toContain("Competition");
        expect(screen.queryByRole("button", { name: "Lunch" })).toBeNull();
    });

    it("applies a scene from the dialog", async () => {
        render(<ScenesButton list={list} screens={[]} />);
        await userEvent.click(screen.getByRole("button", { name: /Scenes/ }));
        const dialog = screen.getByRole("dialog", { name: "Scenes" });
        expect(
            within(dialog).getByRole("button", {
                name: "Competition",
                pressed: true,
            })
        ).not.toBeNull();
        await userEvent.click(
            within(dialog).getByRole("button", {
                name: "Lunch",
                pressed: false,
            })
        );
        expect(applyScene).toHaveBeenCalledWith("lunch");
    });

    it("waits for the scenes to load", () => {
        render(<ScenesButton list={undefined} screens={[]} />);
        expect(
            (
                screen.getByRole("button", {
                    name: /Scenes/,
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });
});
