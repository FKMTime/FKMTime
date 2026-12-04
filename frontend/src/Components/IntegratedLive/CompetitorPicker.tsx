import { X } from "lucide-react";
import { KeyboardEvent, useId, useState } from "react";

import { Input } from "@/Components/ui/input";
import { cn } from "@/lib/utils";

export interface PickableCompetitor {
    registrantId: number;
    name: string;
    /** Why they can't be picked, or null when they can */
    problem: string | null;
}

interface CompetitorPickerProps {
    competitors: PickableCompetitor[];
    /** Registrant IDs, in the order they were picked */
    value: number[];
    onChange: (value: number[]) => void;
    autoFocus?: boolean;
}

const MAX_SUGGESTIONS = 6;

/**
 * Picks competitors one after another, the way scorecards are typed: an ID or
 * a name, Enter, and they show below; Backspace in the empty field takes the
 * last one off again.
 */
const CompetitorPicker = ({
    competitors,
    value,
    onChange,
    autoFocus,
}: CompetitorPickerProps) => {
    const [query, setQuery] = useState("");
    const [highlighted, setHighlighted] = useState(0);
    const listId = useId();
    const typed = query.trim();
    const isId = /^\d+$/.test(typed);

    const suggestions = typed
        ? competitors
              .filter((c) => !value.includes(c.registrantId))
              .filter((c) =>
                  isId
                      ? String(c.registrantId).startsWith(typed)
                      : c.name.toLowerCase().includes(typed.toLowerCase())
              )
              // The exact ID first, so Enter takes the scorecard's competitor
              .sort(
                  (a, b) =>
                      Number(String(b.registrantId) === typed) -
                          Number(String(a.registrantId) === typed) ||
                      a.registrantId - b.registrantId
              )
              .slice(0, MAX_SUGGESTIONS)
        : [];
    const alreadyPicked =
        isId && value.includes(Number(typed)) ? Number(typed) : null;

    const pick = (competitor: PickableCompetitor) => {
        if (competitor.problem) return;
        onChange([...value, competitor.registrantId]);
        setQuery("");
        setHighlighted(0);
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
            e.preventDefault();
            const competitor = suggestions[highlighted];
            if (competitor) pick(competitor);
        } else if (e.key === "Backspace" && query === "" && value.length > 0) {
            e.preventDefault();
            onChange(value.slice(0, -1));
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlighted((i) => Math.min(i + 1, suggestions.length - 1));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlighted((i) => Math.max(i - 1, 0));
        }
    };

    const byId = new Map(competitors.map((c) => [c.registrantId, c]));

    return (
        <div className="flex flex-col gap-2">
            <Input
                role="combobox"
                aria-label="Competitor ID or name"
                aria-expanded={suggestions.length > 0}
                aria-controls={listId}
                aria-autocomplete="list"
                placeholder="ID or name, then Enter"
                inputMode="search"
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlighted(0);
                }}
                onKeyDown={handleKeyDown}
                autoFocus={autoFocus}
            />
            {suggestions.length > 0 && (
                <ul
                    id={listId}
                    role="listbox"
                    aria-label="Matching competitors"
                    className="flex flex-col rounded-lg border bg-card p-1"
                >
                    {suggestions.map((competitor, index) => (
                        <li
                            key={competitor.registrantId}
                            role="option"
                            aria-selected={index === highlighted}
                            aria-disabled={!!competitor.problem}
                            className={cn(
                                "flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5",
                                index === highlighted && "bg-accent",
                                competitor.problem &&
                                    "cursor-not-allowed opacity-70"
                            )}
                            onMouseDown={(e) => {
                                // Keep focus in the field for the next ID
                                e.preventDefault();
                                pick(competitor);
                            }}
                            onMouseEnter={() => setHighlighted(index)}
                        >
                            <span>
                                <span className="text-faint tabular-nums">
                                    {competitor.registrantId}
                                </span>{" "}
                                {competitor.name}
                            </span>
                            {competitor.problem && (
                                <span className="text-[13px] text-destructive">
                                    {competitor.problem}
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {typed && suggestions.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                    {alreadyPicked !== null
                        ? "Already on the list"
                        : isId
                          ? `Nobody with ID ${typed} in this round`
                          : "Nobody by that name in this round"}
                </p>
            )}
            {value.length > 0 && (
                <ul aria-label="Picked competitors" className="flex flex-col">
                    {value.map((registrantId) => {
                        const competitor = byId.get(registrantId);
                        return (
                            <li
                                key={registrantId}
                                className="flex items-center justify-between gap-3 border-b py-1.5 last:border-b-0"
                            >
                                <span>
                                    <span className="text-faint tabular-nums">
                                        {registrantId}
                                    </span>{" "}
                                    {competitor?.name ?? "Not in this round"}
                                    {competitor?.problem && (
                                        <span className="ml-2 text-[13px] text-destructive">
                                            {competitor.problem}
                                        </span>
                                    )}
                                </span>
                                <button
                                    type="button"
                                    aria-label={`Take ${competitor?.name ?? registrantId} off the list`}
                                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                                    onClick={() =>
                                        onChange(
                                            value.filter(
                                                (id) => id !== registrantId
                                            )
                                        )
                                    }
                                >
                                    <X className="size-4" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

export default CompetitorPicker;
