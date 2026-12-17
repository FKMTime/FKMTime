import { Tv } from "lucide-react";
import { useState } from "react";

import { Button } from "@/Components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/Components/ui/dialog";
import { useToast } from "@/hooks/useToast";
import { Room } from "@/lib/interfaces";
import {
    commonProgram,
    describeProgram,
    Program,
    ScreenView,
    updateScreen,
} from "@/lib/screens";

import ScreenPreview from "./ScreenPreview";
import ShowPicker from "./ShowPicker";

interface AllScreensRowProps {
    screens: ScreenView[];
    rooms: Room[];
    now: number;
}

/**
 * Every screen on the same thing at once (SPEC-022), without saving a
 * scene first: slides in turn, one slide, or a message. Each screen gets
 * the program as if it was changed on its own card.
 */
const AllScreensRow = ({ screens, rooms, now }: AllScreensRowProps) => {
    const { toast } = useToast();
    const [open, setOpen] = useState(false);
    const common = commonProgram(screens);
    // What was sent last, until the screens change (they report it back)
    const [sent, setSent] = useState<{
        program: Program;
        over: string;
    } | null>(null);
    const commonKey = JSON.stringify(common);
    const program = sent && sent.over === commonKey ? sent.program : common;

    const show = async (next: Program) => {
        setSent({ program: next, over: commonKey });
        const outcomes = await Promise.all(
            screens.map((screen) => updateScreen(screen.id, { program: next }))
        );
        const failed = outcomes.flatMap((outcome, index) =>
            outcome.ok ? [] : [{ screen: screens[index], outcome }]
        );
        if (failed.length > 0) {
            setSent(null);
            toast({
                title:
                    failed.length === screens.length
                        ? "Couldn't change the screens"
                        : `Couldn't change ${failed
                              .map(({ screen }) => screen.name)
                              .join(", ")}`,
                description: failed[0].outcome.ok
                    ? undefined
                    : failed[0].outcome.message,
                variant: "destructive",
            });
        }
    };

    const summary = program ? describeProgram(program) : "Different things";

    return (
        <section
            aria-label="All screens"
            className="flex flex-col gap-2.5 rounded-xl border bg-card px-3.5 py-3 md:flex-row md:items-center md:gap-3 md:py-2.5 md:pl-4 md:pr-2.5"
        >
            <span className="flex min-w-0 flex-1 items-center gap-2.5 text-sm">
                <Tv className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                    <b className="font-semibold">All screens</b>
                    <span className="text-muted-foreground"> · {summary}</span>
                </span>
            </span>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                Change what they all show
            </Button>
            {open && (
                <Dialog open onOpenChange={(next) => !next && setOpen(false)}>
                    <DialogContent className="max-w-6xl">
                        <DialogHeader className="pr-8">
                            <DialogTitle>All screens</DialogTitle>
                            <DialogDescription>
                                Every screen shows what you pick here.{" "}
                                {program
                                    ? summary
                                    : "They show different things now."}
                            </DialogDescription>
                        </DialogHeader>
                        <ShowPicker
                            program={program}
                            roomId={null}
                            rooms={rooms}
                            onShow={(next) => void show(next)}
                            view={
                                <ul className="grid grid-cols-2 gap-2">
                                    {screens.map((screen) => (
                                        <li
                                            key={screen.id}
                                            className="flex min-w-0 flex-col gap-1"
                                        >
                                            <ScreenPreview
                                                screen={screen}
                                                now={now}
                                            />
                                            <span className="truncate text-[13px] text-muted-foreground">
                                                {screen.name}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            }
                        />
                    </DialogContent>
                </Dialog>
            )}
        </section>
    );
};

export default AllScreensRow;
