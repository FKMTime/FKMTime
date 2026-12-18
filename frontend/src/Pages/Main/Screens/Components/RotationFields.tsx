import { ListOrdered } from "lucide-react";
import { useState } from "react";

import { Input } from "@/Components/ui/input";
import {
    changeSlide,
    isTakingTurns,
    MAX_SLIDE_SECONDS,
    MIN_SLIDE_SECONDS,
    RotationSlide,
    SLIDE_LABELS,
    SLIDE_TYPES,
    slideOf,
} from "@/lib/screens";
import { cn } from "@/lib/utils";

import SlideTile from "./SlideTile";
import { SLIDE_ICONS, tileFrame } from "./slideTiles";

interface TopOnlyFieldProps {
    checked: boolean;
    onChange: (topOnly: boolean) => void;
}

/** Results keep to their first page instead of paging through the ranking */
export const TopOnlyField = ({ checked, onChange }: TopOnlyFieldProps) => (
    <SlideTile
        icon={ListOrdered}
        chosen={checked}
        className={cn("self-start", tileFrame(checked))}
        onClick={() => onChange(!checked)}
    >
        <span>
            Results: top 13 only
            <span className="block font-normal text-muted-foreground">
                Without paging through the rest of the ranking
            </span>
        </span>
    </SlideTile>
);

interface SecondsInputProps {
    label: string;
    value: number;
    onChange: (seconds: number) => void;
}

/**
 * Seconds each slide stays up, taken when the field is left or Enter pressed,
 * so a screen doesn't switch on every digit typed
 */
const SecondsInput = ({ label, value, onChange }: SecondsInputProps) => {
    const [text, setText] = useState(String(value));
    const [shown, setShown] = useState(value);
    // Changed elsewhere (another panel, a scene): show the new value
    if (shown !== value) {
        setShown(value);
        setText(String(value));
    }

    const commit = () => {
        const seconds = Math.min(
            MAX_SLIDE_SECONDS,
            Math.max(MIN_SLIDE_SECONDS, Math.round(Number(text)) || value)
        );
        setText(String(seconds));
        if (seconds !== value) onChange(seconds);
    };

    return (
        <Input
            type="number"
            min={MIN_SLIDE_SECONDS}
            max={MAX_SLIDE_SECONDS}
            aria-label={label}
            className="h-9 w-20"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    commit();
                }
            }}
        />
    );
};

interface RotationPaceProps {
    slides: RotationSlide[];
    onChange: (slides: RotationSlide[]) => void;
}

/**
 * How long each slide stays up, one pace for all of them, and whether
 * results keep to the top places. A rotation saved with a pace per slide
 * shows the first slide's, and takes the new one everywhere.
 */
export const RotationPace = ({ slides, onChange }: RotationPaceProps) => {
    const seconds =
        (slides.find((slide) => slide.enabled) ?? slides[0])?.seconds ?? 15;
    const results = slideOf(slides, "results");
    return (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-2 text-sm">
                Change slides every
                <SecondsInput
                    label="Seconds each slide stays up"
                    value={seconds}
                    onChange={(next) =>
                        onChange(
                            SLIDE_TYPES.map((t) => ({
                                ...slideOf(slides, t),
                                seconds: next,
                            }))
                        )
                    }
                />
                <span className="text-muted-foreground">s</span>
            </label>
            {results.enabled && (
                <TopOnlyField
                    checked={results.topOnly === true}
                    onChange={(topOnly) =>
                        onChange(
                            changeSlide(slides, "results", {
                                topOnly: topOnly || undefined,
                            })
                        )
                    }
                />
            )}
        </div>
    );
};

interface RotationFieldsProps {
    slides: RotationSlide[];
    onChange: (slides: RotationSlide[]) => void;
}

/** Which slides take turns on a screen, and how long each stays up */
const RotationFields = ({ slides, onChange }: RotationFieldsProps) => (
    <div className="flex flex-col gap-3">
        <div
            role="group"
            aria-label="Slides taking turns"
            className="grid gap-2 sm:grid-cols-2"
        >
            {SLIDE_TYPES.map((type) => {
                const enabled = isTakingTurns(slides, type);
                return (
                    <SlideTile
                        key={type}
                        icon={SLIDE_ICONS[type]}
                        chosen={enabled}
                        onClick={() =>
                            onChange(
                                changeSlide(slides, type, { enabled: !enabled })
                            )
                        }
                    >
                        {SLIDE_LABELS[type]}
                    </SlideTile>
                );
            })}
        </div>
        <RotationPace slides={slides} onChange={onChange} />
        <p className="text-[13px] text-muted-foreground">
            Results and head-to-head show the rounds in progress in the screen's
            room. Missing volunteers and the next group are skipped while
            there's nothing to show.
        </p>
    </div>
);

export default RotationFields;
