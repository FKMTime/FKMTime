import { useAtomValue } from "jotai";

import SegmentedControl from "@/Components/shared/SegmentedControl";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/Components/ui/select";
import { Switch } from "@/Components/ui/switch";
import { competitionAtom } from "@/lib/atoms";
import { getRoundsInScheduleOrder, roundName } from "@/lib/roundOptions";
import {
    defaultProgram,
    MAX_SLIDE_SECONDS,
    MIN_SLIDE_SECONDS,
    PinnedSlide,
    Program,
    SLIDE_LABELS,
    SLIDE_TYPES,
    SlideType,
} from "@/lib/screens";

type Kind = Program["kind"];

const KINDS: { value: Kind; label: string }[] = [
    { value: "rotation", label: "Slides in turn" },
    { value: "pinned", label: "One slide" },
    { value: "message", label: "Message" },
    { value: "blank", label: "Clock" },
];

/** A program of the given kind, keeping what fits from the current one */
const switchKind = (program: Program, kind: Kind): Program => {
    if (program.kind === kind) return program;
    switch (kind) {
        case "rotation":
            return defaultProgram();
        case "pinned":
            return { kind, slide: { type: "live" } };
        case "message":
            return { kind, text: "", subtitle: null };
        case "blank":
            return { kind };
    }
};

interface TopOnlyFieldProps {
    id: string;
    checked: boolean;
    onChange: (topOnly: boolean) => void;
}

/** Results keep to their first page instead of paging through the ranking */
const TopOnlyField = ({ id, checked, onChange }: TopOnlyFieldProps) => (
    <div className="flex items-center gap-3 pl-12 text-sm">
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
        <Label htmlFor={id} className="flex-1">
            Top only
            <span className="block text-[13px] font-normal text-muted-foreground">
                The first 13 places, without paging through the rest
            </span>
        </Label>
    </div>
);

interface ProgramFieldsProps {
    program: Program;
    onChange: (program: Program) => void;
}

/** What a screen shows: slides in turn, one slide, a message or a clock */
const ProgramFields = ({ program, onChange }: ProgramFieldsProps) => {
    const competition = useAtomValue(competitionAtom);
    const roundIds = competition?.wcif
        ? getRoundsInScheduleOrder(competition.wcif)
        : [];

    const setPinned = (type: SlideType, roundId?: string) => {
        const round = roundId ?? roundIds[0] ?? "";
        // Top only stays when only the round changes
        const topOnly =
            program.kind === "pinned" &&
            program.slide.type === "results" &&
            program.slide.topOnly
                ? { topOnly: true }
                : {};
        const slide: PinnedSlide =
            type === "results"
                ? { type, roundId: round, ...topOnly }
                : type === "h2h"
                  ? { type, roundId: round }
                  : { type };
        onChange({ kind: "pinned", slide });
    };

    return (
        <div className="flex flex-col gap-4">
            <SegmentedControl
                label="What the screen shows"
                variant="choice"
                fullWidth
                options={KINDS}
                value={program.kind}
                onValueChange={(kind) => onChange(switchKind(program, kind))}
            />

            {program.kind === "rotation" && (
                <div className="flex flex-col gap-2">
                    {SLIDE_TYPES.map((type) => {
                        const slide = program.slides.find(
                            (s) => s.type === type
                        ) ?? { type, enabled: false, seconds: 15 };
                        const update = (changes: Partial<typeof slide>) =>
                            onChange({
                                kind: "rotation",
                                slides: SLIDE_TYPES.map((t) =>
                                    t === type
                                        ? { ...slide, ...changes }
                                        : program.slides.find(
                                              (s) => s.type === t
                                          ) ?? {
                                              type: t,
                                              enabled: false,
                                              seconds: 15,
                                          }
                                ),
                            });
                        return (
                            <div key={type} className="flex flex-col gap-2">
                                <div className="flex items-center gap-3 text-sm">
                                    <Switch
                                        id={`slide-${type}`}
                                        checked={slide.enabled}
                                        onCheckedChange={(enabled) =>
                                            update({ enabled })
                                        }
                                    />
                                    <Label
                                        htmlFor={`slide-${type}`}
                                        className="flex-1"
                                    >
                                        {SLIDE_LABELS[type]}
                                    </Label>
                                    <Input
                                        type="number"
                                        min={MIN_SLIDE_SECONDS}
                                        max={MAX_SLIDE_SECONDS}
                                        aria-label={`${SLIDE_LABELS[type]}, seconds on screen`}
                                        className="w-20"
                                        value={slide.seconds}
                                        disabled={!slide.enabled}
                                        onChange={(e) =>
                                            update({
                                                seconds: Number(e.target.value),
                                            })
                                        }
                                    />
                                    <span className="w-6 text-muted-foreground">
                                        s
                                    </span>
                                </div>
                                {type === "results" && slide.enabled && (
                                    <TopOnlyField
                                        id="slide-results-top-only"
                                        checked={slide.topOnly === true}
                                        onChange={(topOnly) =>
                                            update({
                                                topOnly: topOnly || undefined,
                                            })
                                        }
                                    />
                                )}
                            </div>
                        );
                    })}
                    <p className="text-[13px] text-muted-foreground">
                        Results and head-to-head show the rounds in progress in
                        the screen's room. Missing volunteers and the next group
                        are skipped while there's nothing to show.
                    </p>
                </div>
            )}

            {program.kind === "pinned" && (
                <div className="flex flex-col gap-3">
                    <Select
                        value={program.slide.type}
                        onValueChange={(type) =>
                            setPinned(
                                type as SlideType,
                                "roundId" in program.slide
                                    ? program.slide.roundId
                                    : undefined
                            )
                        }
                    >
                        <SelectTrigger aria-label="Slide">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {SLIDE_TYPES.map((type) => (
                                <SelectItem key={type} value={type}>
                                    {SLIDE_LABELS[type]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {program.slide.type === "results" && (
                        <TopOnlyField
                            id="pinned-results-top-only"
                            checked={program.slide.topOnly === true}
                            onChange={(topOnly) =>
                                onChange({
                                    kind: "pinned",
                                    slide: {
                                        type: "results",
                                        roundId:
                                            "roundId" in program.slide
                                                ? program.slide.roundId
                                                : "",
                                        topOnly: topOnly || undefined,
                                    },
                                })
                            }
                        />
                    )}
                    {"roundId" in program.slide && (
                        <Select
                            value={program.slide.roundId}
                            onValueChange={(roundId) =>
                                setPinned(program.slide.type, roundId)
                            }
                        >
                            <SelectTrigger aria-label="Round">
                                <SelectValue placeholder="Pick a round" />
                            </SelectTrigger>
                            <SelectContent>
                                {roundIds.map((roundId) => (
                                    <SelectItem key={roundId} value={roundId}>
                                        {roundName(roundId)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                </div>
            )}

            {program.kind === "message" && (
                <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="screen-message">Message</Label>
                        <Input
                            id="screen-message"
                            maxLength={200}
                            placeholder="Lunch break until 13:00"
                            value={program.text}
                            onChange={(e) =>
                                onChange({ ...program, text: e.target.value })
                            }
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="screen-subtitle">
                            Second line (optional)
                        </Label>
                        <Input
                            id="screen-subtitle"
                            maxLength={200}
                            value={program.subtitle ?? ""}
                            onChange={(e) =>
                                onChange({
                                    ...program,
                                    subtitle: e.target.value || null,
                                })
                            }
                        />
                    </div>
                </div>
            )}

            {program.kind === "blank" && (
                <p className="text-[13px] text-muted-foreground">
                    A large clock. Group announcements still come up if the
                    screen shows them.
                </p>
            )}
        </div>
    );
};

export default ProgramFields;
