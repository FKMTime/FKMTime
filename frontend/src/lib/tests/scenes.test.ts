import { describe, expect, it } from "vitest";
import { Competition as WCIF } from "wcif-helpers";

import { Room } from "../interfaces";
import { Scene, sceneProgramFor, scenePromptNow, ScenesList } from "../scenes";

const LUNCH_START = "2026-06-06T11:30:00Z";
const LUNCH_END = "2026-06-06T12:30:00Z";

const wcif = {
    schedule: {
        venues: [
            {
                timezone: "UTC",
                rooms: [
                    {
                        name: "Main room",
                        activities: [
                            {
                                id: 7,
                                name: "Lunch",
                                activityCode: "other-lunch",
                                startTime: LUNCH_START,
                                endTime: LUNCH_END,
                                childActivities: [],
                            },
                        ],
                    },
                ],
            },
        ],
    },
} as unknown as WCIF;

const scene = (changes: Partial<Scene> = {}): Scene => ({
    id: "lunch",
    name: "Lunch break",
    programs: {},
    otherScreens: { kind: "message", text: "Lunch", subtitle: null },
    activityId: 7,
    promptAnsweredAt: null,
    ...changes,
});

const room = (currentGroupIds: string[] = []): Room => ({
    id: "r1",
    name: "Main room",
    currentGroupIds,
    color: "#000",
});

const list = (s: Scene, activeSceneId: string | null = null): ScenesList => ({
    scenes: [s],
    activeSceneId,
});

const at = (iso: string) => new Date(iso).getTime();

describe("scenePromptNow", () => {
    it("asks once the activity has started and the room is free", () => {
        expect(
            scenePromptNow(
                list(scene()),
                wcif,
                [room()],
                at("2026-06-06T11:35:00Z")
            )
        ).toMatchObject({ scene: { id: "lunch" }, activityName: "Lunch" });
    });

    it("waits for the activity to start", () => {
        expect(
            scenePromptNow(
                list(scene()),
                wcif,
                [room()],
                at("2026-06-06T11:00:00Z")
            )
        ).toBeNull();
    });

    it("waits while the room still runs a group that went late", () => {
        expect(
            scenePromptNow(
                list(scene()),
                wcif,
                [room(["333-r1-g4"])],
                at("2026-06-06T11:40:00Z")
            )
        ).toBeNull();
    });

    it("doesn't ask again once someone answered, or with the scene on", () => {
        const now = at("2026-06-06T11:40:00Z");
        expect(
            scenePromptNow(
                list(scene({ promptAnsweredAt: "2026-06-06T11:36:00Z" })),
                wcif,
                [room()],
                now
            )
        ).toBeNull();
        expect(
            scenePromptNow(list(scene(), "lunch"), wcif, [room()], now)
        ).toBeNull();
    });

    it("asks again for a new activity after an answer to an earlier one", () => {
        expect(
            scenePromptNow(
                list(scene({ promptAnsweredAt: "2026-06-05T11:36:00Z" })),
                wcif,
                [room()],
                at("2026-06-06T11:40:00Z")
            )
        ).not.toBeNull();
    });

    it("stops asking an hour after the activity's end", () => {
        expect(
            scenePromptNow(
                list(scene()),
                wcif,
                [room()],
                at("2026-06-06T13:29:00Z")
            )
        ).not.toBeNull();
        expect(
            scenePromptNow(
                list(scene()),
                wcif,
                [room()],
                at("2026-06-06T13:31:00Z")
            )
        ).toBeNull();
    });

    it("never asks for a scene with no activity", () => {
        expect(
            scenePromptNow(
                list(scene({ activityId: null })),
                wcif,
                [room()],
                at("2026-06-06T11:40:00Z")
            )
        ).toBeNull();
    });
});

describe("sceneProgramFor", () => {
    it("gives a screen its own program, or the one for every other screen", () => {
        const s = scene({ programs: { tv: { kind: "blank" } } });
        expect(sceneProgramFor(s, "tv")).toEqual({ kind: "blank" });
        expect(sceneProgramFor(s, "other")).toMatchObject({ kind: "message" });
        expect(
            sceneProgramFor(scene({ otherScreens: null }), "other")
        ).toBeNull();
    });
});
