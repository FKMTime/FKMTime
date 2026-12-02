import { describe, expect, it } from "vitest";

import {
    getPointedStations,
    joinNames,
    runDifferentGroupSummary,
} from "@/lib/devices";
import { Device, DeviceType } from "@/lib/interfaces";

const device = (overrides: Partial<Device>) =>
    ({
        id: "d",
        name: "Station",
        type: DeviceType.STATION,
        customGroupId: null,
        retiredAt: null,
        ...overrides,
    }) as Device;

describe("stations running another group (SPEC-007)", () => {
    it("finds stations pointed at a group, ignoring retired devices", () => {
        const pointed = device({ id: "1", customGroupId: "333-r1-g2" });
        expect(
            getPointedStations([
                pointed,
                device({ id: "2" }),
                device({
                    id: "3",
                    customGroupId: "333-r1-g2",
                    retiredAt: "2026-05-01T10:00:00Z",
                }),
                device({
                    id: "4",
                    type: DeviceType.ATTENDANCE_RUNNER,
                    customGroupId: "333-r1-g2",
                }),
            ])
        ).toEqual([pointed]);
    });

    it("joins station names the way a sentence would", () => {
        expect(joinNames(["Station 1"])).toBe("Station 1");
        expect(joinNames(["Station 1", "Station 2", "Station 3"])).toBe(
            "Station 1, Station 2 and Station 3"
        );
        expect(joinNames([])).toBe("");
    });

    it("says what pointing does", () => {
        expect(runDifferentGroupSummary(["Station 3"], "333-r1-g2")).toBe(
            "Station 3 will only take attempts for 3x3x3 Cube, Round 1, Group 2. Other stations carry on with their room's groups."
        );
    });
});
