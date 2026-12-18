import { Check, ChevronsUpDown } from "lucide-react";
import { useState } from "react";

import { Button } from "@/Components/ui/button";
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/Components/ui/command";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/Components/ui/popover";
import { ScheduleActivityOption } from "@/lib/scenes";
import { formatTimeRange } from "@/lib/schedule";
import { cn } from "@/lib/utils";

const BY_HAND_LABEL = "Never: I apply it myself";

const dayOf = (activity: ScheduleActivityOption) =>
    new Date(activity.startTime).toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: activity.timezone,
    });

const label = (activity: ScheduleActivityOption) =>
    `${activity.name} starts · ${activity.roomName}`;

interface SceneActivityPickerProps {
    id?: string;
    activities: ScheduleActivityOption[];
    value: number | null;
    onChange: (activityId: number | null) => void;
}

/**
 * Which schedule activity asks to apply a scene: typed to filter, grouped by
 * day, so a two-day schedule isn't one long list
 */
const SceneActivityPicker = ({
    id,
    activities,
    value,
    onChange,
}: SceneActivityPickerProps) => {
    const [open, setOpen] = useState(false);
    // The popover renders inside the dialog, which scrolls and so clips it:
    // keep it within the dialog rather than the window
    const [boundary, setBoundary] = useState<Element | null>(null);
    const selected = activities.find((activity) => activity.id === value);
    const days = new Map<string, ScheduleActivityOption[]>();
    for (const activity of activities) {
        const day = dayOf(activity);
        days.set(day, [...(days.get(day) ?? []), activity]);
    }

    const pick = (activityId: number | null) => {
        onChange(activityId);
        setOpen(false);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    id={id}
                    ref={(node) =>
                        setBoundary(node?.closest("[role=dialog]") ?? null)
                    }
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    className="w-full justify-between font-normal"
                >
                    <span className="truncate">
                        {selected ? label(selected) : BY_HAND_LABEL}
                    </span>
                    <ChevronsUpDown className="opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent
                className="min-w-(--radix-popper-anchor-width) p-0"
                collisionBoundary={boundary}
                collisionPadding={8}
            >
                <Command>
                    <CommandInput placeholder="Search the schedule…" />
                    <CommandList className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))]">
                        <CommandEmpty>
                            Nothing on the schedule matches
                        </CommandEmpty>
                        <CommandGroup>
                            <CommandItem
                                value={BY_HAND_LABEL}
                                onSelect={() => pick(null)}
                            >
                                {BY_HAND_LABEL}
                                <Check
                                    className={cn(
                                        "ml-auto",
                                        value === null
                                            ? "opacity-100"
                                            : "opacity-0"
                                    )}
                                />
                            </CommandItem>
                        </CommandGroup>
                        {[...days].map(([day, dayActivities]) => (
                            <CommandGroup key={day} heading={day}>
                                {dayActivities.map((activity) => (
                                    <CommandItem
                                        key={activity.id}
                                        // Unique, and what typing matches
                                        value={`${label(activity)} ${day} #${activity.id}`}
                                        onSelect={() => pick(activity.id)}
                                    >
                                        <span className="flex min-w-0 flex-col">
                                            <span className="truncate">
                                                {activity.name}
                                            </span>
                                            <span className="text-[13px] text-muted-foreground">
                                                {activity.roomName} ·{" "}
                                                {formatTimeRange(
                                                    activity.startTime,
                                                    activity.endTime,
                                                    activity.timezone
                                                )}
                                            </span>
                                        </span>
                                        <Check
                                            className={cn(
                                                "ml-auto",
                                                value === activity.id
                                                    ? "opacity-100"
                                                    : "opacity-0"
                                            )}
                                        />
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
};

export default SceneActivityPicker;
