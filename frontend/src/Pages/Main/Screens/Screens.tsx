import { MonitorUp, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { roomsQuery } from "@/lib/rooms";
import { screensQuery, ScreenView } from "@/lib/screens";

import ScreenCard from "./Components/ScreenCard";
import ScreenModal from "./Components/ScreenModal";

type Editing =
    | { code: string }
    | { screen: ScreenView; only?: "program" }
    | null;

/**
 * The venue's TVs (SPEC-022): add one with the code it shows, then pick
 * what each one shows
 */
const Screens = () => {
    const { data, isError, refetch } = useLiveQuery(screensQuery);
    const { data: rooms = [] } = useLiveQuery(roomsQuery);
    const [editing, setEditing] = useState<Editing>(null);
    const [now, setNow] = useState(() => Date.now());

    useSocketRoom("Screens", {
        invalidateOn: { screensUpdated: [screensQuery.key] },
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

    return (
        <div className="flex flex-col gap-4">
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
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-3">
                    {data.screens.map((screen) => (
                        <ScreenCard
                            key={screen.id}
                            screen={screen}
                            now={now}
                            onEdit={(target, only) =>
                                setEditing({ screen: target, only })
                            }
                        />
                    ))}
                </div>
            )}

            {editing && (
                <ScreenModal
                    // A fresh form for each screen or code
                    key={
                        "code" in editing
                            ? editing.code
                            : `${editing.screen.id}-${editing.only ?? ""}`
                    }
                    isOpen
                    onClose={() => setEditing(null)}
                    rooms={rooms}
                    {...("code" in editing
                        ? { code: editing.code }
                        : { screen: editing.screen, only: editing.only })}
                />
            )}
        </div>
    );
};

export default Screens;
