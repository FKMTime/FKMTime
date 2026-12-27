import { useEffect, useState } from "react";

import { getStationTimer, StationInfo, StationPhase } from "@/lib/liveSolving";

interface Packets {
    current: StationInfo;
    previous: StationInfo | null;
}

/**
 * What every station is doing, by its id. For a page that orders stations by
 * phase: it changes with the packets and once a second, while the card with
 * the clock ticks on its own (useStationTimer).
 */
export const useStationPhases = (stations: StationInfo[]) => {
    const [now, setNow] = useState(() => Date.now());
    const [seen, setSeen] = useState<{
        stations: StationInfo[];
        packets: Map<number, Packets>;
    }>({ stations: [], packets: new Map() });

    if (seen.stations !== stations) {
        setSeen({
            stations,
            packets: new Map(
                stations.map((station) => {
                    const last = seen.packets.get(station.espId);
                    if (!last) {
                        return [
                            station.espId,
                            { current: station, previous: null },
                        ];
                    }
                    const isNew =
                        last.current.serverReceivedAt !==
                        station.serverReceivedAt;
                    return [
                        station.espId,
                        isNew
                            ? { current: station, previous: last.current }
                            : last,
                    ];
                })
            ),
        });
    }

    const hasStations = stations.length > 0;
    useEffect(() => {
        if (!hasStations) return;
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
    }, [hasStations]);

    return new Map(
        [...seen.packets].map(([espId, { current, previous }]) => [
            espId,
            getPhase(
                current,
                getStationTimer(
                    current,
                    previous,
                    // A packet can be newer than the last tick
                    Math.max(now, current.serverReceivedAt)
                ).phase
            ),
        ])
    );
};

/**
 * A station that went quiet with its timer running hasn't stopped: only the
 * packets have. Its last time isn't a result.
 */
export const getPhase = (
    station: StationInfo,
    phase: StationPhase
): StationPhase =>
    phase === "finished" && station.timerRunning ? "solving" : phase;
