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
import { competitionAtom } from "@/lib/atoms";
import { getRoundsInScheduleOrder, roundName } from "@/lib/roundOptions";
import {
    defaultProgram,
    PinnedSlide,
    Program,
    SLIDE_LABELS,
    SLIDE_TYPES,
    SlideType,
} from "@/lib/screens";

import RotationFields, { TopOnlyField } from "./RotationFields";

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
                <RotationFields
                    slides={program.slides}
                    onChange={(slides) =>
                        onChange({ kind: "rotation", slides })
                    }
                />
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
