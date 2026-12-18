import { Activity, Competition as WCIF } from "wcif-helpers";

import { getActivityName } from "./activities";
import { Room } from "./interfaces";
import { backendQuery } from "./request";
import { defaultProgram, Program, send, SLIDE_TYPES } from "./screens";

/** A saved program for every screen (SPEC-022) */
export interface Scene {
    id: string;
    name: string;
    /** By screen id; a screen left out gets `otherScreens` */
    programs: Record<string, Program>;
    /** What every other screen shows; null keeps them as they are */
    otherScreens: Program | null;
    /** The schedule activity whose start asks to apply it */
    activityId: number | null;
    promptAnsweredAt: string | null;
}

export interface ScenesList {
    scenes: Scene[];
    activeSceneId: string | null;
}

export type SceneChanges = Partial<
    Pick<Scene, "name" | "programs" | "otherScreens" | "activityId">
>;

export const scenesQuery = backendQuery<ScenesList>("scenes", {
    useAuth: true,
});

export const createScene = (scene: SceneChanges) =>
    send("scenes", "POST", scene, "Couldn't save the scene");

export const saveCurrentAsScene = (name: string) =>
    send("scenes/from-current", "POST", { name }, "Couldn't save the scene");

export const updateScene = (id: string, changes: SceneChanges) =>
    send(`scenes/${id}`, "PATCH", changes, "Couldn't save the scene");

export const deleteScene = (id: string) =>
    send(`scenes/${id}`, "DELETE", undefined, "Couldn't delete the scene");

export const applyScene = (id: string) =>
    send(`scenes/${id}/apply`, "POST", {}, "Couldn't apply the scene");

export const answerScenePromptNotNow = (id: string) =>
    send(`scenes/${id}/not-now`, "POST", {}, "Couldn't save the answer");

export const resetScreenToScene = (screenId: string) =>
    send(
        `screens/${screenId}/reset-to-scene`,
        "POST",
        {},
        "Couldn't reset the screen"
    );

/** The program a scene gives a screen; null keeps it as it is */
export const sceneProgramFor = (scene: Scene, screenId: string) =>
    scene.programs[screenId] ?? scene.otherScreens;

/** Offered when adding a scene, not created on their own */
export const SCENE_TEMPLATES: { name: string; scene: SceneChanges }[] = [
    {
        name: "Lunch break",
        scene: {
            programs: {},
            otherScreens: {
                kind: "message",
                text: "Lunch break",
                subtitle: null,
            },
        },
    },
    {
        name: "Awards",
        scene: {
            programs: {},
            otherScreens: {
                kind: "rotation",
                slides: SLIDE_TYPES.map((type) => ({
                    type,
                    enabled: type === "results",
                    seconds: 15,
                })),
            },
        },
    },
    {
        name: "Competition",
        scene: { programs: {}, otherScreens: defaultProgram() },
    },
];

export interface ScheduleActivityOption {
    id: number;
    name: string;
    roomName: string;
    startTime: string;
    endTime: string;
    timezone: string;
}

/**
 * The schedule's activities a scene can wait for, in time order: breaks,
 * lunch, awards and rounds, as the schedule lists them in each room
 */
export const scheduleActivityOptions = (wcif: WCIF): ScheduleActivityOption[] =>
    wcif.schedule.venues
        .flatMap((venue) =>
            venue.rooms.flatMap((room) =>
                room.activities.map((activity: Activity) => ({
                    id: activity.id,
                    name: getActivityName(activity),
                    roomName: room.name,
                    startTime: activity.startTime,
                    endTime: activity.endTime,
                    timezone: venue.timezone,
                }))
            )
        )
        .sort(
            (a, b) =>
                new Date(a.startTime).getTime() -
                new Date(b.startTime).getTime()
        );

/** How long after its scheduled end an activity still asks */
const PROMPT_GRACE_MS = 60 * 60 * 1000;

export interface ScenePrompt {
    scene: Scene;
    activityName: string;
}

/**
 * The scheduled scene to ask about now: its activity's start has passed, its
 * room isn't still running a group (a round running late holds the question
 * back), nobody answered since the activity started, and the scene isn't on
 * already. The panel only asks; it never switches on its own.
 */
export const scenePromptNow = (
    { scenes, activeSceneId }: ScenesList,
    wcif: WCIF,
    rooms: Room[],
    now = Date.now()
): ScenePrompt | null => {
    const activities = scheduleActivityOptions(wcif);
    for (const scene of scenes) {
        if (scene.activityId === null || scene.id === activeSceneId) continue;
        const activity = activities.find((a) => a.id === scene.activityId);
        if (!activity) continue;
        const start = new Date(activity.startTime).getTime();
        const end = new Date(activity.endTime).getTime();
        if (now < start || now > end + PROMPT_GRACE_MS) continue;
        if (
            scene.promptAnsweredAt &&
            new Date(scene.promptAnsweredAt).getTime() >= start
        )
            continue;
        const room = rooms.find((r) => r.name === activity.roomName);
        if (room && room.currentGroupIds.length > 0) continue;
        return { scene, activityName: activity.name };
    }
    return null;
};
