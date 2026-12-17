import {
    Clock,
    Layers,
    MessageSquareText,
    Pencil,
    RefreshCw,
    ScanEye,
    Trash2,
    Tv,
    Undo2,
    Volume2,
    VolumeX,
} from "lucide-react";

import RowActions from "@/Components/shared/RowActions";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/Components/ui/dropdown-menu";
import { useConfirm } from "@/hooks/useConfirm";
import { useToast } from "@/hooks/useToast";
import { resetScreenToScene, Scene, sceneProgramFor } from "@/lib/scenes";
import {
    defaultProgram,
    describeProgram,
    Program,
    removeScreen,
    ScreenCommand,
    ScreenView,
    sendScreenCommand,
    updateScreen,
} from "@/lib/screens";

import ScreenThumbnail from "./ScreenThumbnail";

interface ScreenCardProps {
    screen: ScreenView;
    /** The scene applied last, if any */
    activeScene: Scene | null;
    now: number;
    onEdit: (screen: ScreenView, only?: "program") => void;
}

const ScreenCard = ({ screen, activeScene, now, onEdit }: ScreenCardProps) => {
    const { toast } = useToast();
    const confirm = useConfirm();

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

    return (
        <article className="flex flex-col gap-3 rounded-xl border bg-card p-3">
            <ScreenThumbnail screen={screen} now={now} />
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
                    primary={{
                        label: "Identify",
                        icon: ScanEye,
                        onSelect: () => void command("identify"),
                    }}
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
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="sm">
                            <Tv />
                            Show…
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                        <DropdownMenuItem
                            onSelect={() => void show(defaultProgram())}
                        >
                            <Layers />
                            All slides in turn
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onSelect={() =>
                                void show({
                                    kind: "pinned",
                                    slide: { type: "live" },
                                })
                            }
                        >
                            <Tv />
                            Live solving only
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onSelect={() => void show({ kind: "blank" })}
                        >
                            <Clock />
                            Clock only
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            onSelect={() => onEdit(screen, "program")}
                        >
                            <MessageSquareText />A message, a round or other
                            slides…
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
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
        </article>
    );
};

export default ScreenCard;
