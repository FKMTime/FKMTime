import { Megaphone, Pencil, Trash2 } from "lucide-react";
import { FormEvent, useState } from "react";

import { Modal } from "@/Components/Modal";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import { useToast } from "@/hooks/useToast";
import {
    addAnnouncementPreset,
    AnnouncementPreset,
    announcePreset,
    removeAnnouncementPreset,
} from "@/lib/announcements";

interface SavedMessagesProps {
    presets: AnnouncementPreset[];
}

/**
 * Saved messages (SPEC-022), each up on every screen in one click, with
 * the chime, until someone clears it under the messages up now
 */
const SavedMessages = ({ presets }: SavedMessagesProps) => {
    const { toast } = useToast();
    const [editing, setEditing] = useState(false);
    const [sending, setSending] = useState<string | null>(null);

    const announce = async (preset: AnnouncementPreset) => {
        setSending(preset.id);
        const outcome = await announcePreset(preset);
        setSending(null);
        toast(
            outcome.ok
                ? { title: `${preset.title} is on every screen` }
                : {
                      title: "Couldn't put the message up",
                      description: outcome.message,
                      variant: "destructive",
                  }
        );
    };

    return (
        <section
            aria-label="Saved messages"
            className="flex flex-wrap items-center gap-2"
        >
            <span className="text-[13px] text-muted-foreground">
                On every screen:
            </span>
            {presets.map((preset) => (
                <Button
                    key={preset.id}
                    variant="outline"
                    size="sm"
                    disabled={sending !== null}
                    title={
                        preset.subtitle
                            ? `${preset.title}: ${preset.subtitle}`
                            : preset.title
                    }
                    onClick={() => void announce(preset)}
                >
                    <Megaphone />
                    {preset.title}
                </Button>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                <Pencil />
                {presets.length === 0
                    ? "Save a message"
                    : "Edit saved messages"}
            </Button>
            {editing && (
                <SavedMessagesModal
                    presets={presets}
                    onClose={() => setEditing(false)}
                />
            )}
        </section>
    );
};

interface SavedMessagesModalProps {
    presets: AnnouncementPreset[];
    onClose: () => void;
}

/** The saved messages, to remove one or save another */
const SavedMessagesModal = ({ presets, onClose }: SavedMessagesModalProps) => {
    const [title, setTitle] = useState("");
    const [subtitle, setSubtitle] = useState("");
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);

    const run = async (action: () => ReturnType<typeof announcePreset>) => {
        setBusy(true);
        const outcome = await action();
        setBusy(false);
        setError(outcome.ok ? undefined : outcome.message);
        return outcome.ok;
    };

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        const saved = await run(() =>
            addAnnouncementPreset({
                title: title.trim(),
                subtitle: subtitle.trim() || null,
            })
        );
        if (saved) {
            setTitle("");
            setSubtitle("");
        }
    };

    return (
        <Modal isOpen onClose={onClose} title="Saved messages" error={error}>
            <div className="flex flex-col gap-5">
                <p className="text-sm text-muted-foreground">
                    One click puts a saved message on every screen, with the
                    chime, until it&apos;s cleared.
                </p>
                {presets.length > 0 && (
                    <ul className="flex flex-col divide-y rounded-lg border">
                        {presets.map((preset) => (
                            <li
                                key={preset.id}
                                className="flex items-center gap-2 py-1.5 pr-1.5 pl-3"
                            >
                                <span className="flex min-w-0 flex-1 flex-col text-sm">
                                    <span className="truncate font-medium">
                                        {preset.title}
                                    </span>
                                    {preset.subtitle && (
                                        <span className="truncate text-[13px] text-muted-foreground">
                                            {preset.subtitle}
                                        </span>
                                    )}
                                </span>
                                <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={`Remove ${preset.title}`}
                                    disabled={busy}
                                    onClick={() =>
                                        void run(() =>
                                            removeAnnouncementPreset(preset.id)
                                        )
                                    }
                                >
                                    <Trash2 />
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
                <form onSubmit={onSubmit} className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="saved-message-title">
                            A new message
                        </Label>
                        <Input
                            id="saved-message-title"
                            required
                            maxLength={120}
                            placeholder="Lunch break, back at 13:00"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                        />
                    </div>
                    <Input
                        aria-label="Subtitle (optional)"
                        maxLength={200}
                        placeholder="Subtitle (optional)"
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                    />
                    <div className="flex justify-end gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onClose}
                        >
                            Done
                        </Button>
                        <Button type="submit" disabled={busy}>
                            Save
                        </Button>
                    </div>
                </form>
            </div>
        </Modal>
    );
};

export default SavedMessages;
