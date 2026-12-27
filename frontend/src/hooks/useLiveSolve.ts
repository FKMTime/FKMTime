import { roundOver10Mins } from "@/lib/average";
import { DNF_VALUE } from "@/lib/constants";
import { describePendingPenalty, StationInfo } from "@/lib/liveSolving";
import { centisecondsToClockFormat } from "@/lib/resultFormatters";

import { getPhase } from "./useStationPhases";
import useStationTimer from "./useStationTimer";

/** What the clock says, and the result it would be once stopped */
export const useLiveSolve = (station: StationInfo) => {
    const timer = useStationTimer(station);
    const phase = getPhase(station, timer.phase);
    const elapsed = timer.displayTime ?? 0;
    const penalty =
        phase === "finished"
            ? describePendingPenalty(station.pendingPenalty)
            : null;
    const result =
        phase !== "finished" || elapsed <= 0
            ? null
            : penalty?.isDnf
              ? DNF_VALUE
              : roundOver10Mins(elapsed) + (penalty?.addCentiseconds ?? 0);
    const text =
        phase === "inspection"
            ? centisecondsToClockFormat(timer.displayInspection ?? 0)
            : centisecondsToClockFormat(
                  result && result > 0 ? result : elapsed
              );
    return {
        phase,
        isRunning: phase === "solving" && timer.isRunning,
        elapsed: phase === "solving" ? elapsed : 0,
        result,
        penalty,
        // A running hundredth can't be read
        text: phase === "finished" ? text : text.slice(0, -1),
    };
};
