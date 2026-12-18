import { FormEvent, useState } from "react";

import { Modal } from "@/Components/Modal";
import SegmentedControl from "@/Components/shared/SegmentedControl";
import SwitchRow from "@/Components/shared/SwitchRow";
import { Button } from "@/Components/ui/button";
import { Checkbox } from "@/Components/ui/checkbox";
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
    addAnnouncementPreset,
    AnnouncementPreset,
    createAnnouncement,
} from "@/lib/announcements";
import { Room } from "@/lib/interfaces";
import { ScreenView } from "@/lib/screens";

const ALL_SCREENS = "ALL";
const CHOSEN_SCREENS = "CHOSEN";

const DURATIONS = {
    short: { label: "20 s", seconds: 20 },
    long: { label: "10 min", seconds: 600 },
    untilCleared: { label: "Until cleared", seconds: null },
} as const;
type Duration = keyof typeof DURATIONS;

interface AnnounceModalProps {
    isOpen: boolean;
    onClose: () => void;
    rooms: Room[];
    screens: ScreenView[];
    /** The saved messages, to start from */
    presets: AnnouncementPreset[];
}

/**
 * Put a message over the screens (SPEC-022): on every screen, a room's, or
 * chosen ones, for a moment or until someone clears it
 */
const AnnounceModal = ({
    isOpen,
    onClose,
    rooms,
    screens,
    presets,
}: AnnounceModalProps) => {
    const [title, setTitle] = useState("");
    const [subtitle, setSubtitle] = useState("");
    const [target, setTarget] = useState(ALL_SCREENS);
    const [screenIds, setScreenIds] = useState<string[]>([]);
    const [chime, setChime] = useState(true);
    const [duration, setDuration] = useState<Duration>("untilCleared");
    const [save, setSave] = useState(false);
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (target === CHOSEN_SCREENS && screenIds.length === 0) {
            setError("Pick at least one screen");
            return;
        }
        setSaving(true);
        const outcome = await createAnnouncement({
            title: title.trim(),
            subtitle: subtitle.trim() || null,
            roomId:
                target === ALL_SCREENS || target === CHOSEN_SCREENS
                    ? null
                    : target,
            screenIds: target === CHOSEN_SCREENS ? screenIds : [],
            chime,
            seconds: DURATIONS[duration].seconds,
        });
        if (!outcome.ok) {
            setSaving(false);
            setError(outcome.message);
            return;
        }
        if (save) {
            const saved = await addAnnouncementPreset({
                title: title.trim(),
                subtitle: subtitle.trim() || null,
            });
            if (!saved.ok) {
                // It's up; only saving it failed
                setSaving(false);
                setSave(false);
                setError(`It's on the screens, but ${saved.message}`);
                return;
            }
        }
        setSaving(false);
        onClose();
    };

    const toggleScreen = (id: string, checked: boolean) =>
        setScreenIds((current) =>
            checked ? [...current, id] : current.filter((s) => s !== id)
        );

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Announce" error={error}>
            <form onSubmit={onSubmit} className="flex flex-col gap-5">
                {presets.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {presets.map((preset) => (
                            <Button
                                key={preset.id}
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setTitle(preset.title);
                                    setSubtitle(preset.subtitle ?? "");
                                }}
                            >
                                {preset.title}
                            </Button>
                        ))}
                    </div>
                )}
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="announcement-title">Text</Label>
                    <Input
                        id="announcement-title"
                        required
                        maxLength={120}
                        placeholder="Lunch break"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="announcement-subtitle">
                        Subtitle (optional)
                    </Label>
                    <Input
                        id="announcement-subtitle"
                        maxLength={200}
                        placeholder="We start again at 13:30"
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="announcement-target">Show on</Label>
                    <Select value={target} onValueChange={setTarget}>
                        <SelectTrigger id="announcement-target">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={ALL_SCREENS}>
                                Every screen
                            </SelectItem>
                            {rooms.map((room) => (
                                <SelectItem key={room.id} value={room.id}>
                                    Screens in {room.name}
                                </SelectItem>
                            ))}
                            {screens.length > 0 && (
                                <SelectItem value={CHOSEN_SCREENS}>
                                    Chosen screens
                                </SelectItem>
                            )}
                        </SelectContent>
                    </Select>
                    {target === CHOSEN_SCREENS && (
                        <ul className="flex flex-col gap-2 pt-1">
                            {screens.map((screen) => (
                                <li
                                    key={screen.id}
                                    className="flex items-center gap-2"
                                >
                                    <Checkbox
                                        id={`announce-on-${screen.id}`}
                                        checked={screenIds.includes(screen.id)}
                                        onCheckedChange={(checked) =>
                                            toggleScreen(
                                                screen.id,
                                                checked === true
                                            )
                                        }
                                    />
                                    <Label
                                        htmlFor={`announce-on-${screen.id}`}
                                        className="font-normal"
                                    >
                                        {screen.name}
                                    </Label>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <SegmentedControl
                    label="How long"
                    variant="choice"
                    options={Object.entries(DURATIONS).map(
                        ([value, { label }]) => ({
                            value: value as Duration,
                            label,
                        })
                    )}
                    value={duration}
                    onValueChange={setDuration}
                />
                <div className="flex items-center gap-2">
                    <Checkbox
                        id="announcement-save"
                        checked={save}
                        onCheckedChange={(checked) => setSave(checked === true)}
                    />
                    <Label htmlFor="announcement-save" className="font-normal">
                        Save it to put up again in one click
                    </Label>
                </div>
                <SwitchRow
                    label="Chime"
                    description="On the screens with sound on"
                    checked={chime}
                    onCheckedChange={setChime}
                />
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="submit" disabled={saving}>
                        Announce
                    </Button>
                </div>
            </form>
        </Modal>
    );
};

export default AnnounceModal;
