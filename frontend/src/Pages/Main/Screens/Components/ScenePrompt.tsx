import { useAtomValue } from "jotai";
import { CalendarClock } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { competitionAtom } from "@/lib/atoms";
import { roomsQuery } from "@/lib/rooms";
import {
    answerScenePromptNotNow,
    applyScene,
    scenePromptNow,
    scenesQuery,
} from "@/lib/scenes";

/** Someone else may answer: check for their answer this often */
const REFETCH_MS = 60_000;

/**
 * "Lunch starts: apply Lunch break?" when a scheduled scene's activity
 * starts (SPEC-022). It only asks, and stays until someone answers.
 */
const ScenePrompt = () => {
    const competition = useAtomValue(competitionAtom);
    const { toast } = useToast();
    const { data: scenes } = useLiveQuery(scenesQuery, {
        refetchInterval: REFETCH_MS,
    });
    const { data: rooms } = useLiveQuery(roomsQuery);
    const [now, setNow] = useState(() => Date.now());
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(tick);
    }, []);

    const prompt =
        scenes && rooms && competition?.wcif
            ? scenePromptNow(scenes, competition.wcif, rooms, now)
            : null;
    if (!prompt) return null;

    const answer = async (apply: boolean) => {
        setBusy(true);
        const outcome = apply
            ? await applyScene(prompt.scene.id)
            : await answerScenePromptNotNow(prompt.scene.id);
        setBusy(false);
        if (!outcome.ok) {
            toast({
                title: apply
                    ? "Couldn't apply the scene"
                    : "Couldn't save the answer",
                description: outcome.message,
                variant: "destructive",
            });
        }
    };

    return (
        <div
            role="status"
            className="flex flex-col gap-2.5 rounded-xl border border-primary-muted bg-primary-soft px-3.5 py-3 md:flex-row md:items-center md:gap-3 md:py-2.5 md:pl-4 md:pr-2.5"
        >
            <span className="flex flex-1 items-center gap-2.5 text-sm">
                <CalendarClock className="size-5 shrink-0 text-primary" />
                <span>
                    {prompt.activityName} starts: apply{" "}
                    <b className="font-semibold">{prompt.scene.name}</b> on the
                    screens?
                </span>
            </span>
            <div className="flex gap-2">
                <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void answer(true)}
                >
                    Apply
                </Button>
                <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void answer(false)}
                >
                    Not now
                </Button>
            </div>
        </div>
    );
};

export default ScenePrompt;
