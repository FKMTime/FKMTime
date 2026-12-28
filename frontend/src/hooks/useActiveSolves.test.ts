import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommentaryRow } from "@/lib/commentaryRound";
import { StationInfo } from "@/lib/liveSolving";

import { useActiveSolves } from "./useActiveSolves";

const NOW = Date.UTC(2030, 0, 5, 12);

const row = (registrantId: number, solves: number, isDone = false) =>
    ({
        finalist: {
            id: `p${registrantId}`,
            registrantId,
            results: Array(solves).fill(900),
        },
        place: registrantId,
        isDone,
        first: { chance: "open" },
        third: { chance: registrantId > 3 ? "out" : "open" },
    }) as unknown as CommentaryRow;

const station = (
    registrantId: number,
    info: Partial<StationInfo> = {}
): StationInfo =>
    ({
        espId: registrantId,
        registrantId,
        groupId: "333-r3-g1",
        time: null,
        inspection: null,
        timerRunning: false,
        inspectionRunning: false,
        serverReceivedAt: Date.now(),
        ...info,
    }) as StationInfo;

const render = (stations: StationInfo[], rows: CommentaryRow[]) =>
    renderHook(
        (props: { stations: StationInfo[]; rows: CommentaryRow[] }) =>
            useActiveSolves(props.stations, "333-r3", props.rows).map(
                (s) => `${s.row.finalist.id} ${s.phase}`
            ),
        { initialProps: { stations, rows } }
    );

describe("useActiveSolves", () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("lists solving, then stopped, then inspection, contenders first", () => {
        const stations = [
            station(1, { inspection: 4000, inspectionRunning: true }),
            station(2, { time: 9000 }),
            station(4, { time: 3000, timerRunning: true }),
            station(3, { espId: 6, time: 3000, timerRunning: true }),
            station(5),
        ];
        // The contender trails the other solver in the standings.
        const rows = [
            row(1, 4),
            row(2, 4),
            { ...row(3, 4), place: 4 },
            { ...row(4, 4), place: 3 },
            row(5, 4),
        ];
        expect(render(stations, rows).result.current).toEqual([
            "p3 solving",
            "p4 solving",
            "p2 finished",
            "p1 inspection",
        ]);
    });

    it("leaves out other rounds and people who are done", () => {
        const running = { time: 3000, timerRunning: true };
        const stations = [
            station(1, { ...running, groupId: "222-r2-g1" }),
            station(2, running),
        ];
        expect(
            render(stations, [row(1, 4), row(2, 5, true)]).result.current
        ).toEqual([]);
    });

    it("drops a stopped time once its result is entered", () => {
        const { result, rerender } = render(
            [station(1, { time: 9000 })],
            [row(1, 3)]
        );
        expect(result.current).toEqual(["p1 finished"]);
        // The station still shows the time when the result arrives
        const same = [station(1, { time: 9000 })];
        rerender({ stations: same, rows: [row(1, 4)] });
        expect(result.current).toEqual([]);
        // Their next solve counts again
        vi.setSystemTime(NOW + 1000);
        rerender({
            stations: [station(1, { time: 100, timerRunning: true })],
            rows: [row(1, 4)],
        });
        expect(result.current).toEqual(["p1 solving"]);
    });

    it("doesn't take a station that went quiet for a stopped one", () => {
        const { result } = render(
            [station(1, { time: 3000, timerRunning: true })],
            [row(1, 4)]
        );
        act(() => {
            vi.advanceTimersByTime(5_000);
        });
        expect(result.current).toEqual(["p1 solving"]);
        act(() => {
            vi.advanceTimersByTime(30_000);
        });
        expect(result.current).toEqual([]);
    });
});
