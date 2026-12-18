import ScreenStage from "@/Components/screen/ScreenStage";
import { previewProgram, ScreenView } from "@/lib/screens";
import { cn } from "@/lib/utils";

import ScreenThumbnail from "./ScreenThumbnail";

interface ScreenPreviewProps {
    screen: ScreenView;
    now: number;
}

/**
 * The screen's own view, small: the slide it reports showing now, in its
 * theme and room, with the announcement or its name on top as on the TV.
 * Silent. A screen that is offline or hasn't said what it shows yet gets
 * the plain tile instead.
 */
const ScreenPreview = ({ screen, now }: ScreenPreviewProps) => {
    const showing = screen.status?.showing;
    if (!screen.online || !showing) {
        return <ScreenThumbnail screen={screen} now={now} />;
    }

    return (
        <div
            // Its own theme, whatever the panel's
            className={cn(
                screen.theme,
                "pointer-events-none overflow-hidden rounded-lg border select-none"
            )}
            role="img"
            aria-label={`${screen.name} now`}
        >
            <ScreenStage
                preview
                screenId={screen.id}
                program={previewProgram(screen)}
                roomId={screen.roomId}
                isLive
                sound={false}
                announcements={screen.announcements}
                identify={showing.kind === "identify" ? screen.name : null}
            />
        </div>
    );
};

export default ScreenPreview;
