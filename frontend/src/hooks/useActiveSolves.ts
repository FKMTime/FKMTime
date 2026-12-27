import { useState } from "react";

import { CommentaryRow } from "@/lib/commentaryRound";
import { StationInfo, StationPhase } from "@/lib/liveSolving";

import { useStationPhases } from "./useStationPhases";

export interface ActiveSolve {
    station: StationInfo;
    row: CommentaryRow;
    phase: StationPhase;
}

const PHASE_ORDER: StationPhase[] = ["solving", "finished", "inspection"];

const contention = ({ first, third }: CommentaryRow) =>
    (third ?? first)?.chance === "out" ? 1 : 0;

/**
 * The round's competitors at a station: solving, then stopped, then in
 * inspection. Those who can still reach the podium come first in each.
 *
 * A stopped time stays on the station for a moment after its result is
 * entered. It's left out then, or it would count twice.
 */
export const useActiveSolves = (
    stations: StationInfo[],
    roundId: string,
    rows: CommentaryRow[]
): ActiveSolve[] => {
    const phases = useStationPhases(stations);
    // How many results each competitor had when their solve started
    const [starts, setStarts] = useState<
        Map<number, { id: string; solves: number }>
    >(new Map());

    const atStations = stations.flatMap((station): ActiveSolve[] => {
        const phase = phases.get(station.espId) ?? "idle";
        const row = rows.find(
            ({ finalist }) =>
                finalist.registrantId !== null &&
                finalist.registrantId === station.registrantId
        );
        const isHere = station.groupId?.split("-g")[0] === roundId;
        return row && isHere && PHASE_ORDER.includes(phase)
            ? [{ station, row, phase }]
            : [];
    });

    const current = new Map(
        atStations.map(({ station, row: { finalist }, phase }) => {
            const known = starts.get(station.espId);
            const isSame = phase === "finished" && known?.id === finalist.id;
            return [
                station.espId,
                isSame
                    ? known
                    : { id: finalist.id, solves: finalist.results.length },
            ];
        })
    );
    const isChanged =
        current.size !== starts.size ||
        [...current].some(([espId, { id, solves }]) => {
            const known = starts.get(espId);
            return known?.id !== id || known.solves !== solves;
        });
    if (isChanged) setStarts(current);

    return atStations
        .filter(
            ({ station, row }) =>
                !row.isDone &&
                row.finalist.results.length <=
                    (current.get(station.espId)?.solves ?? Infinity)
        )
        .sort(
            (a, b) =>
                PHASE_ORDER.indexOf(a.phase) - PHASE_ORDER.indexOf(b.phase) ||
                contention(a.row) - contention(b.row) ||
                (a.row.place ?? Infinity) - (b.row.place ?? Infinity) ||
                a.station.espId - b.station.espId
        );
};
