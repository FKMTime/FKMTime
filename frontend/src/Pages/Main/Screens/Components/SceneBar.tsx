import { Check, ChevronDown, Pencil, Plus } from "lucide-react";
import { FormEvent, useState } from "react";

import { Modal } from "@/Components/Modal";
import { Button } from "@/Components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/Components/ui/dropdown-menu";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import { useToast } from "@/hooks/useToast";
import {
    applyScene,
    saveCurrentAsScene,
    Scene,
    ScenesList,
} from "@/lib/scenes";
import { ScreenView } from "@/lib/screens";
import { cn } from "@/lib/utils";

import SceneDialog from "./SceneDialog";

interface SceneBarProps {
    list: ScenesList;
    screens: ScreenView[];
}

/**
 * The venue's big transitions, one click each (SPEC-022): the scene applied
 * last is marked, and every scene can be edited or a new one saved
 */
const SceneBar = ({ list, screens }: SceneBarProps) => {
    const { toast } = useToast();
    const [editing, setEditing] = useState<Scene | "new" | null>(null);
    const [saving, setSaving] = useState(false);
    const [applying, setApplying] = useState<string | null>(null);

    const apply = async (scene: Scene) => {
        setApplying(scene.id);
        const outcome = await applyScene(scene.id);
        setApplying(null);
        toast(
            outcome.ok
                ? { title: `${scene.name} is on the screens` }
                : {
                      title: "Couldn't apply the scene",
                      description: outcome.message,
                      variant: "destructive",
                  }
        );
    };

    return (
        <section className="flex flex-col gap-2" aria-label="Scenes">
            <div className="flex flex-wrap items-center gap-2">
                {list.scenes.map((scene) => {
                    const active = scene.id === list.activeSceneId;
                    return (
                        <div
                            key={scene.id}
                            className={cn(
                                "inline-flex items-center rounded-lg border",
                                active && "border-primary"
                            )}
                        >
                            <Button
                                variant={active ? "default" : "ghost"}
                                size="sm"
                                className="rounded-r-none"
                                aria-pressed={active}
                                disabled={applying !== null}
                                onClick={() => void apply(scene)}
                            >
                                {active && <Check />}
                                {scene.name}
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="rounded-l-none"
                                aria-label={`Edit ${scene.name}`}
                                onClick={() => setEditing(scene)}
                            >
                                <Pencil />
                            </Button>
                        </div>
                    );
                })}
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm">
                            <Plus />
                            Scene
                            <ChevronDown />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                        <DropdownMenuItem onSelect={() => setEditing("new")}>
                            New scene…
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={screens.length === 0}
                            onSelect={() => setSaving(true)}
                        >
                            Save what the screens show now…
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            {editing && (
                <SceneDialog
                    key={editing === "new" ? "new" : editing.id}
                    isOpen
                    onClose={() => setEditing(null)}
                    screens={screens}
                    scene={editing === "new" ? null : editing}
                    canDelete={list.scenes.length > 1}
                />
            )}
            {saving && <SaveCurrentModal onClose={() => setSaving(false)} />}
        </section>
    );
};

/** Save as scene: a name for what every screen shows now */
const SaveCurrentModal = ({ onClose }: { onClose: () => void }) => {
    const [name, setName] = useState("");
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        const outcome = await saveCurrentAsScene(name.trim());
        setBusy(false);
        if (outcome.ok) onClose();
        else setError(outcome.message);
    };

    return (
        <Modal isOpen onClose={onClose} title="Save as scene" error={error}>
            <form onSubmit={onSubmit} className="flex flex-col gap-5">
                <p className="text-sm text-muted-foreground">
                    Saves what every screen shows now, to put back with one
                    click.
                </p>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="save-scene-name">Name</Label>
                    <Input
                        id="save-scene-name"
                        required
                        maxLength={60}
                        placeholder="Finals"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                </div>
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="submit" disabled={busy}>
                        Save
                    </Button>
                </div>
            </form>
        </Modal>
    );
};

export default SceneBar;
