import { FormEvent, useState } from "react";

import { Modal } from "@/Components/Modal";
import { WAITING_AREA_INSTRUCTION } from "@/Components/screen/AnnouncementCard";
import SwitchRow from "@/Components/shared/SwitchRow";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import {
    AnnouncementSettings,
    updateAnnouncementSettings,
} from "@/lib/announcements";

interface AnnouncementSettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    settings: AnnouncementSettings;
}

/** How the group cards work at this competition (SPEC-022) */
const AnnouncementSettingsModal = ({
    isOpen,
    onClose,
    settings,
}: AnnouncementSettingsModalProps) => {
    const [seconds, setSeconds] = useState(
        String(settings.announcementSeconds)
    );
    const [announceNextGroup, setAnnounceNextGroup] = useState(
        settings.announceNextGroup
    );
    const [waitingAreaText, setWaitingAreaText] = useState(
        settings.waitingAreaText ?? ""
    );
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        setSaving(true);
        const outcome = await updateAnnouncementSettings({
            announcementSeconds: Number(seconds),
            announceNextGroup,
            waitingAreaText: waitingAreaText.trim() || null,
        });
        setSaving(false);
        if (outcome.ok) onClose();
        else setError(outcome.message);
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Group announcements"
            error={error}
        >
            <form onSubmit={onSubmit} className="flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="announcement-seconds">
                        Each card stays up for (seconds)
                    </Label>
                    <Input
                        id="announcement-seconds"
                        type="number"
                        required
                        min={5}
                        max={120}
                        value={seconds}
                        onChange={(e) => setSeconds(e.target.value)}
                        className="w-28"
                    />
                </div>
                <SwitchRow
                    label="Call the next group"
                    description="When a group starts, a “starting soon” card sends the next one to the waiting area"
                    checked={announceNextGroup}
                    onCheckedChange={setAnnounceNextGroup}
                />
                {announceNextGroup && (
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="waiting-area-text">
                            Where the next group goes
                        </Label>
                        <Input
                            id="waiting-area-text"
                            maxLength={120}
                            placeholder={WAITING_AREA_INSTRUCTION}
                            value={waitingAreaText}
                            onChange={(e) => setWaitingAreaText(e.target.value)}
                        />
                    </div>
                )}
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="submit" disabled={saving}>
                        Save
                    </Button>
                </div>
            </form>
        </Modal>
    );
};

export default AnnouncementSettingsModal;
