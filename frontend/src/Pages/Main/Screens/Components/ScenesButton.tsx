import { Layers } from "lucide-react";
import { useState } from "react";

import { Modal } from "@/Components/Modal";
import { Button } from "@/Components/ui/button";
import { ScenesList } from "@/lib/scenes";
import { ScreenView } from "@/lib/screens";

import SceneBar from "./SceneBar";

interface ScenesButtonProps {
    list: ScenesList | undefined;
    screens: ScreenView[];
}

/**
 * The scenes (SPEC-022), from the page's toolbar: the venue's big
 * transitions, kept out of the way of the screens until they're needed.
 * The button names the scene applied last.
 */
const ScenesButton = ({ list, screens }: ScenesButtonProps) => {
    const [open, setOpen] = useState(false);
    const active = list?.scenes.find(
        (scene) => scene.id === list.activeSceneId
    );

    return (
        <>
            <Button
                variant="outline"
                disabled={!list}
                onClick={() => setOpen(true)}
            >
                <Layers />
                Scenes
                {active && (
                    <span className="font-normal text-muted-foreground">
                        · {active.name}
                    </span>
                )}
            </Button>
            {open && list && (
                <Modal
                    isOpen
                    onClose={() => setOpen(false)}
                    title="Scenes"
                    className="sm:max-w-xl"
                >
                    <p className="text-sm text-muted-foreground">
                        A scene puts every screen on its own program in one
                        click. The one applied last is marked.
                    </p>
                    <SceneBar list={list} screens={screens} />
                </Modal>
            )}
        </>
    );
};

export default ScenesButton;
