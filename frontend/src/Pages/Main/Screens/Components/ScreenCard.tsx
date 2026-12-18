import {
    Pencil,
    RefreshCw,
    ScanEye,
    Trash2,
    Tv,
    Undo2,
    Volume2,
    VolumeX,
} from "lucide-react";
import { useState } from "react";

import RowActions from "@/Components/shared/RowActions";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { useConfirm } from "@/hooks/useConfirm";
import { useToast } from "@/hooks/useToast";
import { Room } from "@/lib/interfaces";
import { resetScreenToScene, Scene, sceneProgramFor } from "@/lib/scenes";
import {
    describeProgram,
    Program,
    removeScreen,
    ScreenCommand,
    ScreenView,
    sendScreenCommand,
    updateScreen,
} from "@/lib/screens";

import ScreenPreview from "./ScreenPreview";
import ScreenViewDialog from "./ScreenViewDialog";

interface ScreenCardProps {
    screen: ScreenView;
    /** The scene applied last, if any */
    activeScene: Scene | null;
    /** For the rounds in progress, listed first when picking one */
    rooms: Room[];
    now: number;
    onEdit: (screen: ScreenView) => void;
}

const ScreenCard = ({
    screen,
    activeScene,
    rooms,
    now,
    onEdit,
}: ScreenCardProps) => {
    const { toast } = useToast();
    const confirm = useConfirm();
    const [enlarged, setEnlarged] = useState(false);

    const report = (outcome: { ok: true } | { ok: false; message: string }) => {
        if (!outcome.ok) {
            toast({
                title: "Couldn't do that",
                description: outcome.message,
                variant: "destructive",
            });
        }
    };

    const show = async (program: Program) =>
        report(await updateScreen(screen.id, { program }));

    const command = async (kind: ScreenCommand) =>
        report(await sendScreenCommand(screen.id, kind));

    const remove = async () => {
        const confirmed = await confirm({
            title: `Remove ${screen.name}?`,
            description:
                "The screen goes back to showing a code, and has to be added again to show anything.",
            confirmLabel: "Remove",
        })
            .then(() => true)
            .catch(() => false);
        if (confirmed) report(await removeScreen(screen.id));
    };

    // The scene's program for it, when it was changed by hand since
    const sceneProgram =
        activeScene && screen.sceneOverride
            ? sceneProgramFor(activeScene, screen.id)
            : null;

    const soundBlocked =
        screen.online &&
        screen.soundEnabled &&
        screen.status?.soundAllowed === false;
    const showingName =
        screen.online && screen.status?.showing?.kind === "identify";

    return (
        <article className="flex flex-col gap-3 rounded-xl border bg-card p-3">
            <button
                type="button"
                className="cursor-zoom-in rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                aria-label={`See ${screen.name} large and change what it shows`}
                title="See it large and change what it shows"
                onClick={() => setEnlarged(true)}
            >
                <ScreenPreview screen={screen} now={now} />
            </button>
            <div className="flex items-start gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h3 className="truncate text-sm font-semibold">
                        {screen.name}
                    </h3>
                    <p className="truncate text-[13px] text-muted-foreground">
                        {screen.roomName ?? "All rooms"} ·{" "}
                        {describeProgram(screen.program)}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        <StatusBadge
                            tone={screen.online ? "success" : "neutral"}
                            withDot
                        >
                            {screen.online ? "Online" : "Offline"}
                        </StatusBadge>
                        {sceneProgram && activeScene && (
                            <StatusBadge tone="neutral">
                                Changed from {activeScene.name}
                            </StatusBadge>
                        )}
                        {soundBlocked && (
                            <StatusBadge tone="warning">
                                Sound blocked: click the screen once
                            </StatusBadge>
                        )}
                    </div>
                </div>
                <RowActions
                    subject={screen.name}
                    items={[
                        {
                            label: "Test sound",
                            icon: screen.soundEnabled ? Volume2 : VolumeX,
                            onSelect: () => void command("testSound"),
                            hidden: !screen.soundEnabled,
                        },
                        {
                            label: "Reload",
                            icon: RefreshCw,
                            onSelect: () => void command("reload"),
                        },
                        {
                            label: "Change settings",
                            icon: Pencil,
                            onSelect: () => onEdit(screen),
                        },
                        {
                            label: "Remove",
                            icon: Trash2,
                            onSelect: () => void remove(),
                            destructive: true,
                        },
                    ]}
                />
            </div>
            <div className="flex flex-wrap gap-2">
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setEnlarged(true)}
                >
                    <Tv />
                    Change what it shows
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={showingName}
                    title={
                        showingName
                            ? "Takes the name off this TV"
                            : "Shows the name across this TV for 10 seconds, so you can tell which one it is"
                    }
                    onClick={() =>
                        void command(showingName ? "hideName" : "identify")
                    }
                >
                    <ScanEye />
                    {showingName
                        ? "Hide device name on TV"
                        : "Show device name on TV"}
                </Button>
                {sceneProgram && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () =>
                            report(await resetScreenToScene(screen.id))
                        }
                    >
                        <Undo2 />
                        Reset to scene
                    </Button>
                )}
            </div>
            {enlarged && (
                <ScreenViewDialog
                    screen={screen}
                    rooms={rooms}
                    now={now}
                    onShow={(program) => void show(program)}
                    onClose={() => setEnlarged(false)}
                />
            )}
        </article>
    );
};

export default ScreenCard;
