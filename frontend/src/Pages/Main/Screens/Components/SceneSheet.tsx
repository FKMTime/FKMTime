import { useAtomValue } from "jotai";
import { Trash2 } from "lucide-react";
import { FormEvent, ReactNode, useState } from "react";

import SegmentedControl from "@/Components/shared/SegmentedControl";
import { Alert, AlertDescription } from "@/Components/ui/alert";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/Components/ui/select";
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/Components/ui/sheet";
import { useConfirm } from "@/hooks/useConfirm";
import { competitionAtom } from "@/lib/atoms";
import {
    createScene,
    deleteScene,
    Scene,
    SCENE_TEMPLATES,
    SceneChanges,
    scheduleActivityOptions,
    updateScene,
} from "@/lib/scenes";
import { formatTimeRange } from "@/lib/schedule";
import {
    defaultProgram,
    describeProgram,
    Program,
    ScreenView,
} from "@/lib/screens";

import ProgramFields from "./ProgramFields";

const BY_HAND = "by-hand";

interface SceneSheetProps {
    isOpen: boolean;
    onClose: () => void;
    screens: ScreenView[];
    /** Null for a new scene */
    scene: Scene | null;
    /** A competition keeps at least one scene */
    canDelete: boolean;
}

/**
 * One program per screen, a program for every other screen, and an
 * optional schedule activity whose start asks to apply it (SPEC-022).
 * Only one program is open for editing at a time.
 */
const SceneSheet = ({
    isOpen,
    onClose,
    screens,
    scene,
    canDelete,
}: SceneSheetProps) => {
    const competition = useAtomValue(competitionAtom);
    const confirm = useConfirm();
    const activities = competition?.wcif
        ? scheduleActivityOptions(competition.wcif)
        : [];

    const [name, setName] = useState(scene?.name ?? "");
    const [programs, setPrograms] = useState<Record<string, Program>>(
        scene?.programs ?? {}
    );
    const [otherScreens, setOtherScreens] = useState<Program | null>(
        scene ? scene.otherScreens : defaultProgram()
    );
    const [activityId, setActivityId] = useState<number | null>(
        scene?.activityId ?? null
    );
    /** "others" or a screen id */
    const [open, setOpen] = useState<string | null>(null);
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);

    const startFrom = (template: (typeof SCENE_TEMPLATES)[number]) => {
        setName(template.name);
        setPrograms(template.scene.programs ?? {});
        setOtherScreens(template.scene.otherScreens ?? null);
        setOpen(null);
    };

    const setScreenProgram = (screenId: string, program: Program | null) =>
        setPrograms((current) => {
            const next = { ...current };
            if (program) next[screenId] = program;
            else delete next[screenId];
            return next;
        });

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        const changes: SceneChanges = {
            name: name.trim(),
            // Only screens that are still there
            programs: Object.fromEntries(
                Object.entries(programs).filter(([id]) =>
                    screens.some((screen) => screen.id === id)
                )
            ),
            otherScreens,
            activityId,
        };
        const outcome = scene
            ? await updateScene(scene.id, changes)
            : await createScene(changes);
        setSaving(false);
        if (outcome.ok) onClose();
        else setError(outcome.message);
    };

    const remove = async () => {
        if (!scene) return;
        const confirmed = await confirm({
            title: `Delete ${scene.name}?`,
            description:
                "The screens keep what they show now. Only the saved scene goes.",
            confirmLabel: "Delete",
        })
            .then(() => true)
            .catch(() => false);
        if (!confirmed) return;
        const outcome = await deleteScene(scene.id);
        if (outcome.ok) onClose();
        else setError(outcome.message);
    };

    const othersLabel = otherScreens
        ? describeProgram(otherScreens)
        : "Keep as is";

    return (
        <Sheet open={isOpen} onOpenChange={(value) => !value && onClose()}>
            <SheetContent
                side="right"
                className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-xl"
            >
                <SheetHeader className="pr-10">
                    <SheetTitle>{scene ? scene.name : "New scene"}</SheetTitle>
                    <SheetDescription>
                        What each screen shows when the scene is applied.
                        Announcements still show over it.
                    </SheetDescription>
                </SheetHeader>
                <form onSubmit={onSubmit} className="flex flex-col gap-5">
                    {error && (
                        <Alert variant="destructive">
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}
                    {!scene && (
                        <div className="flex flex-col gap-1.5">
                            <span className="text-sm font-medium">
                                Start from
                            </span>
                            <div className="flex flex-wrap gap-2">
                                {SCENE_TEMPLATES.map((template) => (
                                    <Button
                                        key={template.name}
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => startFrom(template)}
                                    >
                                        {template.name}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="scene-name">Name</Label>
                        <Input
                            id="scene-name"
                            required
                            maxLength={60}
                            placeholder="Finals"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </div>

                    <section className="flex flex-col gap-2">
                        <h3 className="text-sm font-medium">Screens</h3>
                        <SceneRow
                            title="Every screen"
                            summary={othersLabel}
                            isOpen={open === "others"}
                            onToggle={() =>
                                setOpen(open === "others" ? null : "others")
                            }
                        >
                            <SegmentedControl
                                label="Every screen"
                                variant="choice"
                                options={[
                                    { value: "keep", label: "Keep as is" },
                                    { value: "show", label: "Show" },
                                ]}
                                value={otherScreens ? "show" : "keep"}
                                onValueChange={(value) =>
                                    setOtherScreens(
                                        value === "show"
                                            ? defaultProgram()
                                            : null
                                    )
                                }
                            />
                            {otherScreens && (
                                <ProgramFields
                                    program={otherScreens}
                                    onChange={setOtherScreens}
                                />
                            )}
                        </SceneRow>
                        {screens.map((screen) => {
                            const own = programs[screen.id];
                            return (
                                <SceneRow
                                    key={screen.id}
                                    title={screen.name}
                                    summary={
                                        own
                                            ? describeProgram(own)
                                            : `Like every screen: ${othersLabel}`
                                    }
                                    isOpen={open === screen.id}
                                    onToggle={() =>
                                        setOpen(
                                            open === screen.id
                                                ? null
                                                : screen.id
                                        )
                                    }
                                >
                                    <SegmentedControl
                                        label={screen.name}
                                        variant="choice"
                                        options={[
                                            {
                                                value: "like",
                                                label: "Like every screen",
                                            },
                                            { value: "own", label: "Its own" },
                                        ]}
                                        value={own ? "own" : "like"}
                                        onValueChange={(value) =>
                                            setScreenProgram(
                                                screen.id,
                                                value === "own"
                                                    ? otherScreens ??
                                                          screen.program
                                                    : null
                                            )
                                        }
                                    />
                                    {own && (
                                        <ProgramFields
                                            program={own}
                                            onChange={(program) =>
                                                setScreenProgram(
                                                    screen.id,
                                                    program
                                                )
                                            }
                                        />
                                    )}
                                </SceneRow>
                            );
                        })}
                    </section>

                    {activities.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="scene-activity">
                                Ask to apply it when
                            </Label>
                            <Select
                                value={
                                    activityId === null
                                        ? BY_HAND
                                        : String(activityId)
                                }
                                onValueChange={(value) =>
                                    setActivityId(
                                        value === BY_HAND ? null : Number(value)
                                    )
                                }
                            >
                                <SelectTrigger id="scene-activity">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={BY_HAND}>
                                        Never: I apply it myself
                                    </SelectItem>
                                    {activities.map((activity) => (
                                        <SelectItem
                                            key={activity.id}
                                            value={String(activity.id)}
                                        >
                                            {activity.name} starts ·{" "}
                                            {activity.roomName} ·{" "}
                                            {new Date(
                                                activity.startTime
                                            ).toLocaleDateString("en-GB", {
                                                weekday: "short",
                                                timeZone: activity.timezone,
                                            })}{" "}
                                            {formatTimeRange(
                                                activity.startTime,
                                                activity.endTime,
                                                activity.timezone
                                            )}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <p className="text-[13px] text-muted-foreground">
                                When it starts, the Screens and Home pages ask
                                before switching anything.
                            </p>
                        </div>
                    )}

                    <div className="flex items-center gap-2">
                        {scene && canDelete && (
                            <Button
                                type="button"
                                variant="ghost"
                                className="text-destructive"
                                onClick={() => void remove()}
                            >
                                <Trash2 />
                                Delete
                            </Button>
                        )}
                        <div className="ml-auto flex gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={onClose}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={saving}>
                                Save
                            </Button>
                        </div>
                    </div>
                </form>
            </SheetContent>
        </Sheet>
    );
};

interface SceneRowProps {
    title: string;
    summary: string;
    isOpen: boolean;
    onToggle: () => void;
    children: ReactNode;
}

const SceneRow = ({
    title,
    summary,
    isOpen,
    onToggle,
    children,
}: SceneRowProps) => (
    <div className="rounded-lg border">
        <div className="flex items-center gap-3 px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{title}</span>
                <span className="truncate text-[13px] text-muted-foreground">
                    {summary}
                </span>
            </div>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={isOpen}
                onClick={onToggle}
            >
                {isOpen ? "Done" : "Change"}
            </Button>
        </div>
        {isOpen && (
            <div className="flex flex-col gap-4 border-t px-3 py-3">
                {children}
            </div>
        )}
    </div>
);

export default SceneSheet;
