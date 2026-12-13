import { useState } from "react";

import ScreenStage from "@/Components/screen/ScreenStage";
import { useTvSocket } from "@/hooks/useTvSocket";
import { useTvTheme } from "@/hooks/useTvTheme";
import { defaultProgram } from "@/lib/screens";

/**
 * What the TV's address asks for: `?room=<id>` for one room's stations,
 * rounds and announcements, `?sound=on` for the announcement chime and
 * `?theme=dark` (SPEC-017, SPEC-022)
 */
const readTvOptions = () => {
    const params = new URLSearchParams(window.location.search);
    return {
        roomId: params.get("room"),
        sound: params.get("sound") === "on",
        theme: params.get("theme") === "dark" ? "dark" : "light",
    } as const;
};

interface PublicTvProps {
    /** Live solving alone, without results or head-to-head slides */
    liveOnly?: boolean;
}

/**
 * Venue TV / projector view by address alone: every slide in turn. A screen
 * paired in the panel uses /screen instead, and gets its program from there.
 */
const PublicTv = ({ liveOnly = false }: PublicTvProps) => {
    const [{ roomId, sound, theme }] = useState(readTvOptions);
    const [program] = useState(defaultProgram);
    useTvTheme(theme);
    const isLive = useTvSocket();
    return (
        <ScreenStage
            program={program}
            roomId={roomId}
            isLive={isLive}
            sound={sound}
            liveOnly={liveOnly}
        />
    );
};

export default PublicTv;
