import { useEffect, useRef } from "react";

import { drawScramble } from "@/lib/scrambleImage";
import { cn } from "@/lib/utils";

interface ScrambleImageProps {
    scramble: string;
    eventId: string;
    className?: string;
}

/**
 * What the puzzle looks like once scrambled. The written scramble is what
 * counts, so when there is no image to draw this shows nothing.
 */
const ScrambleImage = ({
    scramble,
    eventId,
    className,
}: ScrambleImageProps) => {
    const container = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const element = container.current;
        let isCurrent = true;
        drawScramble(scramble, eventId)
            .then((player) => {
                if (!isCurrent || !element || !player) return;
                element.replaceChildren(player);
            })
            .catch(() => undefined);
        return () => {
            isCurrent = false;
            // Never leave the previous scramble's image next to a new one
            element?.replaceChildren();
        };
    }, [scramble, eventId]);

    return (
        <div
            ref={container}
            className={cn("h-60 w-80 max-w-full", className)}
        />
    );
};

export default ScrambleImage;
