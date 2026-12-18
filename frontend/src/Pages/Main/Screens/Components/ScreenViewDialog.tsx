import { Maximize } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/Components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/Components/ui/dialog";
import { Room } from "@/lib/interfaces";
import { describeProgram, Program, ScreenView } from "@/lib/screens";

import ScreenPreview from "./ScreenPreview";
import ShowPicker from "./ShowPicker";

interface ScreenViewDialogProps {
    screen: ScreenView;
    rooms: Room[];
    now: number;
    onShow: (program: Program) => void;
    onClose: () => void;
}

/**
 * A screen's view, large: what the TV shows now, kept up to date, beside
 * the choices of what it shows, so a switch shows up right there. The view
 * can fill a whole monitor.
 */
const ScreenViewDialog = ({
    screen,
    rooms,
    now,
    onShow,
    onClose,
}: ScreenViewDialogProps) => {
    const viewRef = useRef<HTMLDivElement>(null);

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-w-6xl">
                <DialogHeader className="pr-8">
                    <DialogTitle>{screen.name}</DialogTitle>
                    <DialogDescription>
                        {screen.roomName ?? "All rooms"} ·{" "}
                        {describeProgram(screen.program)}
                    </DialogDescription>
                </DialogHeader>
                <ShowPicker
                    program={screen.program}
                    roomId={screen.roomId}
                    rooms={rooms}
                    onShow={onShow}
                    view={
                        <>
                            <div
                                ref={viewRef}
                                // Full screen centres the 16:9 view on black
                                className="flex items-center justify-center fullscreen:bg-black"
                            >
                                <div className="w-full in-fullscreen:w-[min(100vw,calc(100vh*16/9))]">
                                    <ScreenPreview screen={screen} now={now} />
                                </div>
                            </div>
                            <Button
                                variant="outline"
                                size="sm"
                                className="self-end"
                                disabled={!document.fullscreenEnabled}
                                onClick={() =>
                                    void viewRef.current?.requestFullscreen()
                                }
                            >
                                <Maximize />
                                Full screen
                            </Button>
                        </>
                    }
                />
            </DialogContent>
        </Dialog>
    );
};

export default ScreenViewDialog;
