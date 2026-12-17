import { FormEvent, useState } from "react";

import { Modal } from "@/Components/Modal";
import SegmentedControl from "@/Components/shared/SegmentedControl";
import SwitchRow from "@/Components/shared/SwitchRow";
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
import { Room } from "@/lib/interfaces";
import {
    addScreen,
    defaultProgram,
    Program,
    ScreenChanges,
    ScreenTheme,
    ScreenView,
    updateScreen,
} from "@/lib/screens";

import ProgramFields from "./ProgramFields";

const ALL_ROOMS = "ALL";

interface ScreenModalProps {
    isOpen: boolean;
    onClose: () => void;
    rooms: Room[];
    /** The code a new screen shows; adds it */
    code?: string;
    /** The screen to change */
    screen?: ScreenView;
    /**
     * "program" edits what the screen shows, and nothing else; without it
     * the dialog adds or changes the screen itself. A new screen starts on
     * today's slides, changed with Show… afterwards
     */
    only?: "program";
}

/** Add a screen with the code it shows, or change one */
const ScreenModal = ({
    isOpen,
    onClose,
    rooms,
    code,
    screen,
    only,
}: ScreenModalProps) => {
    const [name, setName] = useState(screen?.name ?? "");
    const [roomId, setRoomId] = useState(screen?.roomId ?? ALL_ROOMS);
    const [program, setProgram] = useState<Program>(
        () => screen?.program ?? defaultProgram()
    );
    const [theme, setTheme] = useState<ScreenTheme>(screen?.theme ?? "light");
    const [announcements, setAnnouncements] = useState(
        screen?.announcements ?? true
    );
    const [soundEnabled, setSoundEnabled] = useState(
        screen?.soundEnabled ?? false
    );
    const [volume, setVolume] = useState(screen?.volume ?? 70);
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        const changes: ScreenChanges =
            only === "program"
                ? { program }
                : {
                      name: name.trim(),
                      roomId: roomId === ALL_ROOMS ? null : roomId,
                      theme,
                      announcements,
                      soundEnabled,
                      volume,
                  };
        const outcome = screen
            ? await updateScreen(screen.id, changes)
            : await addScreen(code ?? "", changes);
        setSaving(false);
        if (outcome.ok) onClose();
        else setError(outcome.message);
    };

    const title = screen
        ? only === "program"
            ? `What ${screen.name} shows`
            : `Change ${screen.name}`
        : `Add the screen showing ${code}`;

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={title} error={error}>
            <form onSubmit={onSubmit} className="flex flex-col gap-5">
                {only === "program" ? (
                    <ProgramFields program={program} onChange={setProgram} />
                ) : (
                    <>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="screen-name">Name</Label>
                            <Input
                                id="screen-name"
                                required
                                maxLength={60}
                                placeholder="TV by the stage"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="screen-room">Room</Label>
                            <Select value={roomId} onValueChange={setRoomId}>
                                <SelectTrigger id="screen-room">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={ALL_ROOMS}>
                                        All rooms
                                    </SelectItem>
                                    {rooms.map((room) => (
                                        <SelectItem
                                            key={room.id}
                                            value={room.id}
                                        >
                                            {room.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <SegmentedControl
                            label="Theme"
                            variant="choice"
                            options={[
                                { value: "light", label: "Light" },
                                { value: "dark", label: "Dark" },
                            ]}
                            value={theme}
                            onValueChange={setTheme}
                        />
                        <div className="flex flex-col">
                            <SwitchRow
                                label="Announcements"
                                description="Cards over the slides when a group starts in the screen's room, and the messages you announce"
                                checked={announcements}
                                onCheckedChange={setAnnouncements}
                            />
                            <SwitchRow
                                label="Sound"
                                description="A chime with each announcement. The browser asks for one click on the screen first."
                                checked={soundEnabled}
                                onCheckedChange={setSoundEnabled}
                            />
                        </div>
                        {soundEnabled && (
                            <div className="flex items-center gap-3">
                                <Label htmlFor="screen-volume">Volume</Label>
                                <input
                                    id="screen-volume"
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    value={volume}
                                    onChange={(e) =>
                                        setVolume(Number(e.target.value))
                                    }
                                    className="flex-1 accent-primary"
                                />
                                <span className="w-10 text-right text-sm tabular-nums">
                                    {volume}%
                                </span>
                            </div>
                        )}
                    </>
                )}

                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="submit" disabled={saving}>
                        {screen ? "Save" : "Add screen"}
                    </Button>
                </div>
            </form>
        </Modal>
    );
};

export default ScreenModal;
