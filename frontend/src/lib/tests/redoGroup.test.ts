import { describe, expect, it } from "vitest";
import { Competition } from "wcif-helpers";

import { getRedoGroupId } from "@/lib/activities";

const group = (id: number, activityCode: string) => ({
    id,
    activityCode,
    childActivities: [],
});

const wcif = {
    persons: [
        {
            registrantId: 1,
            assignments: [
                { activityId: 21, assignmentCode: "staff-judge" },
                { activityId: 11, assignmentCode: "staff-judge" },
                { activityId: 12, assignmentCode: "competitor" },
            ],
        },
        { registrantId: 2, assignments: [] },
    ],
    schedule: {
        venues: [
            {
                rooms: [
                    {
                        activities: [
                            {
                                id: 10,
                                activityCode: "333-r1",
                                childActivities: [
                                    group(11, "333-r1-g1"),
                                    group(12, "333-r1-g2"),
                                    group(13, "333-r1-g3"),
                                ],
                            },
                            {
                                id: 20,
                                activityCode: "pyram-r1",
                                childActivities: [group(21, "pyram-r1-g1")],
                            },
                        ],
                    },
                ],
            },
        ],
    },
} as unknown as Competition;

describe("getRedoGroupId (SPEC-007)", () => {
    it("takes the competitor's own group, ignoring staff assignments", () => {
        expect(getRedoGroupId("333-r1", 1, wcif)).toBe("333-r1-g2");
    });

    it("falls back to the round's last group", () => {
        expect(getRedoGroupId("333-r1", 2, wcif)).toBe("333-r1-g3");
        expect(getRedoGroupId("333-r1", undefined, wcif)).toBe("333-r1-g3");
        expect(getRedoGroupId("pyram-r1", 1, wcif)).toBe("pyram-r1-g1");
    });
});
