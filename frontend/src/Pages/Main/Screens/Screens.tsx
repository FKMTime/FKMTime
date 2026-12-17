import { BellRing, Megaphone, MonitorUp, Plus, Settings } from "lucide-react";
import { useEffect, useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/Components/ui/dropdown-menu";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { useToast } from "@/hooks/useToast";
import {
    announcementPresetsQuery,
    announcementSettingsQuery,
    announcementsQuery,
    callNextGroup,
} from "@/lib/announcements";
import { Room } from "@/lib/interfaces";
import { roomsQuery } from "@/lib/rooms";
import { scenesQuery } from "@/lib/scenes";
import { screensQuery, ScreenView } from "@/lib/screens";

import ActiveAnnouncements from "./Components/ActiveAnnouncements";
import AllScreensRow from "./Components/AllScreensRow";
import AnnouncementSettingsModal from "./Components/AnnouncementSettingsModal";
import AnnounceModal from "./Components/AnnounceModal";
import SavedMessages from "./Components/SavedMessages";
import ScenePrompt from "./Components/ScenePrompt";
import ScenesButton from "./Components/ScenesButton";
import ScreenCard from "./Components/ScreenCard";
import ScreenModal from "./Components/ScreenModal";

type Editing = { code: string } | { screen: ScreenView } | null;

/**
 * "Group 4 is starting soon" again, by hand. With more than one room running
 * a group, it asks which room.
 */
const CallNextGroupButton = ({ rooms }: { rooms: Room[] }) => {
    const { toast } = useToast();
    const running = rooms.filter((room) => room.currentGroupIds.length > 0);

    const call = async (room: Room) => {
        const outcome = await callNextGroup(room.id);
        toast(
            outcome.ok
                ? { title: `Called the next group in ${room.name}` }
                : {
                      title: "Couldn't call the next group",
                      description: outcome.message,
                      variant: "destructive",
                  }
        );
    };

    const label = (
        <>
            <BellRing />
            Call next group
        </>
    );
    if (running.length <= 1) {
        return (
            <Button
                variant="outline"
                disabled={running.length === 0}
                title={
                    running.length === 0
                        ? "No room is running a group"
                        : undefined
                }
                onClick={() => void call(running[0])}
            >
                {label}
            </Button>
        );
    }
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline">{label}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
                {running.map((room) => (
                    <DropdownMenuItem
                        key={room.id}
                        onSelect={() => void call(room)}
                    >
                        {room.name}
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
};

/**
 * The venue's TVs (SPEC-022): add one with the code it shows, pick what
 * each one shows or switch them all with a scene from the toolbar, and
 * put announcements over them
 */
const Screens = () => {
    const { data, isError, refetch } = useLiveQuery(screensQuery);
    const { data: rooms = [] } = useLiveQuery(roomsQuery);
    const { data: announcements = [] } = useLiveQuery(announcementsQuery);
    const { data: settings } = useLiveQuery(announcementSettingsQuery);
    const { data: scenes } = useLiveQuery(scenesQuery);
    const { data: presets } = useLiveQuery(announcementPresetsQuery);
    const [editing, setEditing] = useState<Editing>(null);
    const [dialog, setDialog] = useState<"announce" | "settings" | null>(null);
    const [now, setNow] = useState(() => Date.now());

    useSocketRoom("Screens", {
        invalidateOn: {
            screensUpdated: [screensQuery.key],
            announcementsUpdated: [announcementsQuery.key],
            announcementSettingsUpdated: [announcementSettingsQuery.key],
            scenesUpdated: [scenesQuery.key],
            announcementPresetsUpdated: [announcementPresetsQuery.key],
        },
    });

    // "Offline for 5 min" and the clock thumbnails move on
    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(tick);
    }, []);

    if (!data) {
        return isError ? (
            <RequestError onRetry={() => void refetch()} />
        ) : (
            <SectionLoading label="Loading screens" />
        );
    }

    const screenUrl = `${window.location.origin}/screen`;
    const activeScene =
        scenes?.scenes.find((scene) => scene.id === scenes.activeSceneId) ??
        null;

    return (
        <div className="flex flex-col gap-4">
            <ScenePrompt />

            <div className="flex flex-wrap gap-2">
                <Button onClick={() => setDialog("announce")}>
                    <Megaphone />
                    Announce
                </Button>
                <CallNextGroupButton rooms={rooms} />
                <ScenesButton list={scenes} screens={data.screens} />
                <Button
                    variant="ghost"
                    disabled={!settings}
                    onClick={() => setDialog("settings")}
                >
                    <Settings />
                    Group announcements
                </Button>
            </div>

            {presets && <SavedMessages presets={presets} />}

            <ActiveAnnouncements
                announcements={announcements}
                rooms={rooms}
                screens={data.screens}
                now={now}
            />

            {data.waiting.map((waiting) => (
                <div
                    key={waiting.code}
                    className="flex flex-col gap-2.5 rounded-xl border border-primary-muted bg-primary-soft px-3.5 py-3 md:flex-row md:items-center md:gap-3 md:py-2.5 md:pl-4 md:pr-2.5"
                >
                    <span className="flex flex-1 items-center gap-2.5 text-sm">
                        <MonitorUp className="size-5 shrink-0 text-primary" />
                        <span>
                            A screen is waiting to be added, showing{" "}
                            <b className="font-mono font-semibold tracking-widest">
                                {waiting.code}
                            </b>
                        </span>
                    </span>
                    <Button
                        size="sm"
                        onClick={() => setEditing({ code: waiting.code })}
                    >
                        <Plus />
                        Add
                    </Button>
                </div>
            ))}

            <p className="text-[13px] text-muted-foreground">
                To add a TV, open <b className="font-semibold">{screenUrl}</b>{" "}
                on it. It shows a code, and comes up here to add.
            </p>

            {data.screens.length === 0 ? (
                <EmptyState>No screens yet</EmptyState>
            ) : (
                <>
                    {data.screens.length > 1 && (
                        <AllScreensRow
                            screens={data.screens}
                            rooms={rooms}
                            now={now}
                        />
                    )}
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-3">
                        {data.screens.map((screen) => (
                            <ScreenCard
                                key={screen.id}
                                screen={screen}
                                activeScene={activeScene}
                                rooms={rooms}
                                now={now}
                                onEdit={(target) =>
                                    setEditing({ screen: target })
                                }
                            />
                        ))}
                    </div>
                </>
            )}

            {dialog === "announce" && (
                <AnnounceModal
                    isOpen
                    onClose={() => setDialog(null)}
                    rooms={rooms}
                    screens={data.screens}
                    presets={presets ?? []}
                />
            )}
            {dialog === "settings" && settings && (
                <AnnouncementSettingsModal
                    isOpen
                    onClose={() => setDialog(null)}
                    settings={settings}
                />
            )}

            {editing && (
                <ScreenModal
                    // A fresh form for each screen or code
                    key={"code" in editing ? editing.code : editing.screen.id}
                    isOpen
                    onClose={() => setEditing(null)}
                    rooms={rooms}
                    {...("code" in editing
                        ? { code: editing.code }
                        : { screen: editing.screen })}
                />
            )}
        </div>
    );
};

export default Screens;
