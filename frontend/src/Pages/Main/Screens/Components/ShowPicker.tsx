import { useAtomValue } from "jotai";
import {
    Clock,
    Layers,
    LucideIcon,
    MessageSquareText,
    Square,
} from "lucide-react";
import { FormEvent, ReactNode, useState } from "react";

import RoundFinder from "@/Components/shared/RoundFinder";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { competitionAtom } from "@/lib/atoms";
import { Room } from "@/lib/interfaces";
import { getLiveRoundIds, getRoundsInScheduleOrder } from "@/lib/roundOptions";
import {
    changeSlide,
    defaultProgram,
    isTakingTurns,
    pinSlide,
    Program,
    SLIDE_LABELS,
    SLIDE_TYPES,
    SlideType,
} from "@/lib/screens";
import { cn } from "@/lib/utils";

import { getH2hRoundIds } from "../../../Public/publicNavigation";
import { RotationPace, TopOnlyField } from "./RotationFields";
import Tile from "./SlideTile";
import { SLIDE_ICONS } from "./slideTiles";

type RoundSlide = Extract<SlideType, "results" | "h2h">;

interface MessageFormProps {
    program: Program;
    onShow: (program: Program) => void;
}

/** A message in large letters; goes up when sent, not while typing */
const MessageForm = ({ program, onShow }: MessageFormProps) => {
    const current = program.kind === "message" ? program : null;
    const [text, setText] = useState(current?.text ?? "");
    const [subtitle, setSubtitle] = useState(current?.subtitle ?? "");

    const onSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (!text.trim()) return;
        onShow({
            kind: "message",
            text: text.trim(),
            subtitle: subtitle.trim() || null,
        });
    };

    return (
        <form onSubmit={onSubmit} className="flex flex-col gap-2">
            <Input
                aria-label="Message"
                autoFocus
                required
                maxLength={200}
                placeholder="Lunch break until 13:00"
                value={text}
                onChange={(e) => setText(e.target.value)}
            />
            <Input
                aria-label="Second line (optional)"
                maxLength={200}
                placeholder="Second line (optional)"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
            />
            <Button type="submit" size="sm" className="self-end">
                {current ? "Update the message" : "Show the message"}
            </Button>
        </form>
    );
};

interface ShowPickerProps {
    program: Program;
    /** The screen's room, whose round in progress a round slide starts on */
    roomId: string | null;
    rooms: Room[];
    onShow: (program: Program) => void;
    /** The screen's view, which the details of the choice go under */
    view?: ReactNode;
}

type Mode = "turns" | "one" | "message";

const MODES: { mode: Mode; label: string; icon: LucideIcon }[] = [
    { mode: "turns", label: "Slides in turn", icon: Layers },
    { mode: "one", label: "One slide", icon: Square },
    { mode: "message", label: "Message", icon: MessageSquareText },
];

/**
 * What a screen shows: slides taking turns, one slide held, or a message.
 * One set of slide tiles serves both: they pick the slides taking turns,
 * or the one slide. A round's slide starts on the round in progress. Under
 * both, the details: how long each slide stays up, the round, the message.
 */
const ShowPicker = ({
    program,
    roomId,
    rooms,
    onShow,
    view,
}: ShowPickerProps) => {
    const [composing, setComposing] = useState(false);
    const competition = useAtomValue(competitionAtom);
    const wcif = competition?.wcif;
    const roundIds = wcif ? getRoundsInScheduleOrder(wcif) : [];
    const h2hRoundIds = getH2hRoundIds(wcif);
    const liveRoundIds = getLiveRoundIds(rooms);
    const roomRoundIds = getLiveRoundIds(
        rooms.filter((room) => room.id === roomId)
    );

    const mode: Mode =
        composing || program.kind === "message"
            ? "message"
            : program.kind === "rotation"
              ? "turns"
              : "one";
    const pinned = program.kind === "pinned" ? program.slide : null;
    const choices = (type: RoundSlide) =>
        type === "h2h" ? h2hRoundIds : roundIds;
    const startRound = (type: RoundSlide) => {
        const ids = choices(type);
        return (
            ids.find((id) => roomRoundIds.includes(id)) ??
            ids.find((id) => liveRoundIds.includes(id)) ??
            ids[0]
        );
    };
    const slideTypes = SLIDE_TYPES.filter(
        (type) =>
            (type !== "results" || roundIds.length > 0) &&
            (type !== "h2h" || h2hRoundIds.length > 0)
    );

    const pick = (type: SlideType) => {
        setComposing(false);
        if (pinned?.type === type) return;
        if (type === "results" || type === "h2h") {
            onShow(pinSlide(program, type, startRound(type)));
        } else {
            onShow(pinSlide(program, type));
        }
    };

    const switchTo = (next: Mode) => {
        if (next === mode) return;
        if (next === "message") {
            setComposing(true);
            return;
        }
        setComposing(false);
        if (next === "turns") {
            if (program.kind !== "rotation") onShow(defaultProgram());
        } else if (program.kind === "rotation") {
            // Holds the first of the slides that were taking turns
            pick(
                program.slides.find(
                    (slide) => slide.enabled && slideTypes.includes(slide.type)
                )?.type ?? "live"
            );
        } else if (program.kind === "message") {
            pick("live");
        }
    };

    const roundSlide =
        pinned && (pinned.type === "results" || pinned.type === "h2h")
            ? pinned
            : null;

    const tiles =
        program.kind === "rotation" && mode === "turns" ? (
            <div
                role="group"
                aria-label="Slides taking turns"
                className="grid grid-cols-2 gap-2"
            >
                {slideTypes.map((type) => {
                    const on = isTakingTurns(program.slides, type);
                    return (
                        <Tile
                            key={type}
                            icon={SLIDE_ICONS[type]}
                            chosen={on}
                            onClick={() =>
                                onShow({
                                    kind: "rotation",
                                    slides: changeSlide(program.slides, type, {
                                        enabled: !on,
                                    }),
                                })
                            }
                        >
                            {SLIDE_LABELS[type]}
                        </Tile>
                    );
                })}
            </div>
        ) : mode === "one" ? (
            <div
                role="group"
                aria-label="The slide it shows"
                className="grid grid-cols-2 gap-2"
            >
                {slideTypes.map((type) => (
                    <Tile
                        key={type}
                        icon={SLIDE_ICONS[type]}
                        chosen={pinned?.type === type}
                        onClick={() => pick(type)}
                    >
                        {SLIDE_LABELS[type]}
                    </Tile>
                ))}
                <Tile
                    icon={Clock}
                    chosen={program.kind === "blank"}
                    onClick={() => {
                        if (program.kind !== "blank") onShow({ kind: "blank" });
                    }}
                >
                    Clock
                </Tile>
            </div>
        ) : (
            <MessageForm
                // Sent elsewhere meanwhile: start from that one
                key={program.kind === "message" ? program.text : ""}
                program={program}
                onShow={(message) => {
                    setComposing(false);
                    onShow(message);
                }}
            />
        );

    const details =
        program.kind === "rotation" && mode === "turns" ? (
            <RotationPace
                slides={program.slides}
                onChange={(slides) => onShow({ kind: "rotation", slides })}
            />
        ) : mode === "one" && roundSlide && wcif ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="w-full max-w-md">
                    <RoundFinder
                        events={wcif.events
                            .map((event) => ({
                                ...event,
                                rounds: event.rounds.filter((round) =>
                                    choices(roundSlide.type).includes(round.id)
                                ),
                            }))
                            .filter((event) => event.rounds.length > 0)}
                        liveRoundIds={liveRoundIds}
                        value={roundSlide.roundId}
                        onValueChange={(roundId) =>
                            onShow(pinSlide(program, roundSlide.type, roundId))
                        }
                    />
                </div>
                {roundSlide.type === "results" && (
                    <TopOnlyField
                        checked={roundSlide.topOnly === true}
                        onChange={(topOnly) =>
                            onShow({
                                kind: "pinned",
                                slide: {
                                    ...roundSlide,
                                    topOnly: topOnly || undefined,
                                },
                            })
                        }
                    />
                )}
            </div>
        ) : null;

    return (
        // Phones: the view, the choices, then their details. Wider: the
        // choices beside the view, the details across both under them.
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_21rem] lg:grid-cols-[minmax(0,38rem)_minmax(21rem,1fr)]">
            {view && <div className="flex min-w-0 flex-col gap-3">{view}</div>}
            <section aria-label="What it shows" className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">What it shows</h3>
                <div
                    role="group"
                    aria-label="How it shows"
                    className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/40 p-1"
                >
                    {MODES.map(({ mode: each, label, icon: Icon }) => (
                        <button
                            key={each}
                            type="button"
                            aria-pressed={mode === each}
                            onClick={() => switchTo(each)}
                            className={cn(
                                "flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40",
                                mode === each
                                    ? "bg-primary-soft text-primary shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <Icon className="size-4 shrink-0" />
                            {label}
                        </button>
                    ))}
                </div>
                <p className="text-[13px] text-muted-foreground">
                    {mode === "turns"
                        ? "Pick the slides that take turns."
                        : mode === "one"
                          ? "Pick the slide it keeps on screen."
                          : "Large letters, shown once you send them."}
                </p>
                {tiles}
            </section>
            {details && (
                <section
                    aria-label={mode === "turns" ? "Pace" : "Round"}
                    className="border-t pt-4 md:col-span-2"
                >
                    {details}
                </section>
            )}
        </div>
    );
};

export default ShowPicker;
