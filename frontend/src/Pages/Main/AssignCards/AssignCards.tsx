import { CircleCheck, Nfc, Radio, TriangleAlert } from "lucide-react";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import InlineError from "@/Components/shared/InlineError";
import RequestError from "@/Components/shared/RequestError";
import SearchInput from "@/Components/shared/SearchInput";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger,
    SelectValue,
} from "@/Components/ui/select";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { useToast } from "@/hooks/useToast";
import {
    cardAssignStationsQuery,
    cardAssignUnavailableLabel,
    endCardAssign,
    startCardAssign,
} from "@/lib/devices";
import { CardAssignStation, Person } from "@/lib/interfaces";
import { assignCard, personsWithoutCardSearchQuery } from "@/lib/persons";
import { LIVE_MAX_AGE } from "@/lib/queryCache";
import { playScanSound } from "@/lib/scanSound";
import { cn, getInitials, regionNameByIso2 } from "@/lib/utils";
import PersonsTabs from "@/Pages/Main/Persons/Components/PersonsTabs";

/** The scanner select's value for a USB card reader, today's default */
const COMPUTER_READER = "computer";
/** Stations go on and off and start solves: the picker follows */
const STATIONS_REFRESH_MS = 15_000;
/** While a station is the scanner, its connection is checked more often */
const SCANNER_REFRESH_MS = 5_000;

interface CardAssignedEvent {
    deviceId: string;
    personId: string;
    personName: string;
}

interface CardAssignFailedEvent {
    deviceId: string;
    reason: "taken" | "notSigned" | "phone";
    otherPersonName?: string;
}

/** A tap the station refused: what went wrong, and what to do now */
interface TapFailure {
    message: string;
    nextStep: string;
}

/** The stations grouped by room, in the order the backend sorted them */
const byRoom = (stations: CardAssignStation[]) => {
    const rooms = new Map<string, CardAssignStation[]>();
    stations.forEach((station) => {
        const list = rooms.get(station.room.name) ?? [];
        list.push(station);
        rooms.set(station.room.name, list);
    });
    return [...rooms.entries()];
};

/**
 * Pick a person without a card, scan a card, move on to the next one. The
 * card scanner is a USB reader on this computer, or a station in card mode.
 */
const AssignCards = () => {
    const { toast } = useToast();
    const cardInputRef = useRef<HTMLInputElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const [search, setSearch] = useState("");
    // The list the All persons tab loaded moments ago shows at once, and
    // the last list stays while a new search loads
    const {
        data,
        isError,
        refetch: refetchPersons,
    } = useLiveQuery(personsWithoutCardSearchQuery(search), {
        maxAge: LIVE_MAX_AGE,
        keepPreviousData: true,
    });
    const persons: Person[] | null = data ?? null;
    const [selected, setSelected] = useState<Person | null>(null);
    const [cardId, setCardId] = useState("");
    const [error, setError] = useState("");
    const [assignedCount, setAssignedCount] = useState(0);
    // Row the arrow keys are on; Enter in the search picks it
    const [highlighted, setHighlighted] = useState(0);
    const [highlightedPersons, setHighlightedPersons] = useState(persons);
    if (persons !== highlightedPersons) {
        setHighlightedPersons(persons);
        setHighlighted(0);
    }
    const listRef = useRef<HTMLUListElement>(null);

    // The station in card mode; null for the reader on this computer
    const [scannerId, setScannerId] = useState<string | null>(null);
    const [scannerError, setScannerError] = useState("");
    // With a station: the Card ID input, for a card it won't read
    const [typing, setTyping] = useState(false);
    const [tapFailure, setTapFailure] = useState<TapFailure | null>(null);
    const [lastAssigned, setLastAssigned] = useState<string | null>(null);
    // The station put back to timing once everyone had a card
    const [releasedStation, setReleasedStation] = useState<string | null>(null);
    const { data: stations } = useLiveQuery(cardAssignStationsQuery, {
        refetchInterval: scannerId ? SCANNER_REFRESH_MS : STATIONS_REFRESH_MS,
    });
    const scanner = scannerId
        ? (stations?.find((station) => station.id === scannerId) ?? null)
        : null;
    const scannerName = scanner?.name ?? "The station";
    const isScannerOffline = scanner?.cardAssign.reason === "offline";

    useSocketRoom(scannerId ? "CardAssign" : null, {
        params: scannerId ? { deviceId: scannerId } : undefined,
    });

    // Leaving the page or picking another scanner puts the station back to
    // timing solves
    useEffect(() => {
        if (!scannerId) return;
        return () => void endCardAssign(scannerId);
    }, [scannerId]);

    useEffect(() => {
        listRef.current
            ?.querySelector('[aria-selected="true"]')
            ?.scrollIntoView({ block: "nearest" });
    }, [highlighted]);

    // The scanner as of the latest render, for answers that arrive later
    const scannerIdRef = useRef(scannerId);
    useEffect(() => {
        scannerIdRef.current = scannerId;
    }, [scannerId]);
    // Requests to the station go one after another, so it always ends up
    // asking for the person picked last
    const stationQueue = useRef<Promise<unknown>>(Promise.resolve());

    /** Asks the station for the person; false once it's no longer ours */
    const askStation = (deviceId: string, personId: string | null) => {
        const asked = stationQueue.current.then(async () => {
            const { status, message } = await startCardAssign(
                deviceId,
                personId
            );
            if (status === 200) return true;
            // An answer for a station the organizer already left changes
            // nothing
            if (scannerIdRef.current === deviceId || !scannerIdRef.current) {
                setScannerError(
                    message ??
                        "The station can't assign cards now. Pick another one."
                );
                setScannerId(null);
                setTyping(false);
            }
            return false;
        });
        stationQueue.current = asked;
        return asked;
    };

    const select = (person: Person | null, { askStation: ask = true } = {}) => {
        setSelected(person);
        setCardId("");
        setError("");
        setTyping(false);
        setTapFailure(null);
        if (person) setLastAssigned(null);
        if (scannerId && ask) void askStation(scannerId, person?.id ?? null);
        // With a station there's no input: the card is tapped on it
        if (person && !scannerId)
            setTimeout(() => cardInputRef.current?.focus());
    };

    const pickScanner = async (value: string) => {
        const deviceId = value === COMPUTER_READER ? null : value;
        setScannerError("");
        setTyping(false);
        setTapFailure(null);
        setLastAssigned(null);
        setReleasedStation(null);
        if (deviceId && !(await askStation(deviceId, selected?.id ?? null)))
            return;
        setScannerId(deviceId);
    };

    /**
     * A card went to the person, typed or tapped on the station. After a
     * typed card the station still asks for that person: it's told to wait
     * for the next one, or the next tap would replace the card.
     */
    const handleAssigned = (name: string, { tapped = false } = {}) => {
        playScanSound("success");
        if (scannerId) setLastAssigned(name);
        else toast({ title: `Card assigned to ${name}`, variant: "success" });
        setAssignedCount((count) => count + 1);
        // Back to the search, ready for the next person. After a tap the
        // station is already waiting for them.
        select(null, { askStation: !tapped });
        if (search) setSearch("");
        else void refetchPersons();
        // After the re-render: on phones the list is hidden until then
        setTimeout(() => searchInputRef.current?.focus());
    };

    useSocketEvents({
        cardAssignedOnDevice: (payload) => {
            const event = payload as CardAssignedEvent;
            if (event.deviceId !== scannerId) return;
            handleAssigned(event.personName, { tapped: true });
        },
        // Card mode ended without this page asking: the panel was away too
        // long, the station was deleted, or another tab ended it
        cardAssignEnded: (payload) => {
            const event = payload as { deviceId: string };
            if (event.deviceId !== scannerId) return;
            setScannerError(
                `${scannerName} went back to timing solves. Pick it again to carry on.`
            );
            setScannerId(null);
            setTyping(false);
            setTapFailure(null);
        },
        cardAssignFailed: (payload) => {
            const event = payload as CardAssignFailedEvent;
            if (event.deviceId !== scannerId) return;
            playScanSound("error");
            setTapFailure(
                event.reason === "taken"
                    ? {
                          message: `This card is already assigned to ${event.otherPersonName ?? "someone else"}.`,
                          nextStep: "Tap another card.",
                      }
                    : event.reason === "phone"
                      ? {
                            message: "That was a phone, not a card.",
                            nextStep: "Tap a card.",
                        }
                      : {
                            message: `${scannerName} couldn't sign this card.`,
                            nextStep: "Tap it again, or try another card.",
                        }
            );
        },
        // A new connection, e.g. after a backend restart that forgot card
        // mode: ask the station again
        connect: () => {
            if (scannerId) void askStation(scannerId, selected?.id ?? null);
        },
    });

    const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        const count = persons?.length ?? 0;
        if (!count) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : count - 1;
            setHighlighted((h) => (h + step) % count);
        } else if (event.key === "Enter") {
            event.preventDefault();
            select(persons![Math.min(highlighted, count - 1)]);
        }
    };

    const handleAssign = async (event: FormEvent) => {
        event.preventDefault();
        if (!selected || !cardId.trim()) return;
        const { status, isPhone } = await assignCard(
            selected.id,
            cardId.trim()
        );
        if (status === 200) {
            handleAssigned(selected.name);
        } else if (status === 409) {
            playScanSound("error");
            setError("This card is already assigned to someone else.");
            cardInputRef.current?.select();
        } else if (isPhone) {
            playScanSound("error");
            setError("That is a phone, not a card.");
            cardInputRef.current?.select();
        } else {
            playScanSound("error");
            setError("Something went wrong. Try again.");
        }
    };

    const showCardInput = () => {
        setTyping(true);
        setTimeout(() => cardInputRef.current?.focus());
    };

    const isDone = persons !== null && persons.length === 0 && !search;
    // Everyone has a card: the station goes back to timing solves
    if (isDone && scannerId) {
        setReleasedStation(scannerName);
        setScannerId(null);
    }

    const cardForm = (
        <>
            <div className="flex gap-2">
                <div className="relative flex-1">
                    <Nfc
                        aria-hidden
                        className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-faint"
                    />
                    <Input
                        ref={cardInputRef}
                        value={cardId}
                        onChange={(e) => {
                            setCardId(e.target.value);
                            setError("");
                        }}
                        placeholder="Card ID"
                        aria-label="Card ID"
                        className="pl-10"
                    />
                </div>
                <Button type="submit" disabled={!cardId.trim()}>
                    Assign
                </Button>
            </div>
            <InlineError>{error}</InlineError>
            <p className="text-[13px] text-muted-foreground">
                Tap the card on the reader. Then search for the next person.
            </p>
        </>
    );

    const typeInsteadButton = (
        <button
            type="button"
            className="rounded-sm text-[13px] underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40"
            onClick={showCardInput}
        >
            Type the card ID instead
        </button>
    );

    const stationPrompt = selected && scanner && !isScannerOffline && (
        <>
            <div
                className={cn(
                    "flex items-center gap-3 rounded-xl border px-4 py-3",
                    tapFailure
                        ? "border-destructive/40"
                        : "border-primary/40 bg-primary-soft"
                )}
            >
                <Nfc
                    aria-hidden
                    className={cn(
                        "size-6 shrink-0",
                        tapFailure
                            ? "text-destructive"
                            : "text-primary motion-safe:animate-pulse"
                    )}
                />
                <div className="text-sm">
                    <p className="font-semibold">
                        Tap {selected.name.split(" ")[0]}'s card on{" "}
                        {scanner.name}
                    </p>
                    <p className="text-muted-foreground">
                        {tapFailure?.nextStep ??
                            "It's assigned as soon as the station reads it."}
                    </p>
                </div>
            </div>
            <InlineError>{tapFailure?.message}</InlineError>
            {!typing && (
                <div className="self-start text-muted-foreground hover:text-foreground">
                    {typeInsteadButton}
                </div>
            )}
        </>
    );

    const offlineNotice = selected && scanner && isScannerOffline && (
        <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl bg-warning-soft px-3.5 py-3 text-sm font-medium text-warning"
        >
            <TriangleAlert aria-hidden className="mt-px size-[18px] shrink-0" />
            <div>
                {scanner.name} lost its connection. Taps won't arrive until it's
                back. {!typing && typeInsteadButton}
            </div>
        </div>
    );

    const scannerStatus = scanner && !(isScannerOffline && selected) && (
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            {isScannerOffline ? (
                <TriangleAlert aria-hidden className="size-4 text-warning" />
            ) : (
                <Radio aria-hidden className="size-4 text-success" />
            )}
            {isScannerOffline
                ? `${scanner.name} is offline`
                : `${scanner.name} is in card mode`}
        </p>
    );

    const scannerSelect = (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3 lg:justify-end">
                <Label htmlFor="card-scanner" className="shrink-0">
                    Card scanner
                </Label>
                <Select
                    value={scannerId ?? COMPUTER_READER}
                    onValueChange={(value) => void pickScanner(value)}
                >
                    <SelectTrigger id="card-scanner" className="md:w-72">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={COMPUTER_READER}>
                            Card reader on this computer
                        </SelectItem>
                        {byRoom(stations ?? []).map(([room, list]) => (
                            <SelectGroup key={room}>
                                <SelectLabel>{room}</SelectLabel>
                                {list.map((station) => {
                                    const unavailable =
                                        !station.cardAssign.available &&
                                        station.id !== scannerId;
                                    return (
                                        <SelectItem
                                            key={station.id}
                                            value={station.id}
                                            disabled={unavailable}
                                        >
                                            {station.name}
                                            {unavailable && " "}
                                            {unavailable && (
                                                <span className="text-faint">
                                                    {`(${cardAssignUnavailableLabel(station.cardAssign)})`}
                                                </span>
                                            )}
                                        </SelectItem>
                                    );
                                })}
                            </SelectGroup>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <InlineError>{scannerError}</InlineError>
        </div>
    );

    return (
        <div className="flex flex-col gap-4">
            <PersonsTabs value="cards" refreshKey={assignedCount} />
            {isError && (
                <RequestError
                    hasData={!!persons}
                    onRetry={() => void refetchPersons()}
                />
            )}
            {/* Always there, so screen readers announce what changes in it */}
            <p role="status" className="sr-only">
                {lastAssigned
                    ? `Card assigned to ${lastAssigned}. Pick the next person.`
                    : selected && scanner && !isScannerOffline
                      ? `Tap ${selected.name.split(" ")[0]}'s card on ${scanner.name}.`
                      : ""}
            </p>
            {lastAssigned && (
                <div
                    aria-hidden
                    className="flex items-center gap-2.5 rounded-xl bg-secondary px-3.5 py-3 text-sm font-medium text-foreground [&>svg]:text-success"
                >
                    <CircleCheck aria-hidden className="size-[18px] shrink-0" />
                    Card assigned to {lastAssigned}. Pick the next person.
                </div>
            )}

            {isDone ? (
                <EmptyState icon={<CircleCheck />}>
                    Everyone has a card.
                    {releasedStation && (
                        <span className="block">
                            {releasedStation} is back to timing solves.
                        </span>
                    )}
                </EmptyState>
            ) : (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                    <div
                        className={cn(
                            "flex flex-col gap-3",
                            selected && "max-lg:hidden"
                        )}
                    >
                        <SearchInput
                            ref={searchInputRef}
                            // Ready to type the first name on arrival
                            autoFocus
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            onKeyDown={handleSearchKeyDown}
                            label="Search persons without a card"
                            role="combobox"
                            aria-expanded={!!persons?.length}
                            aria-controls="assign-cards-persons"
                            aria-activedescendant={
                                persons?.[highlighted]
                                    ? `assign-cards-${persons[highlighted].id}`
                                    : undefined
                            }
                        />
                        <ul
                            ref={listRef}
                            id="assign-cards-persons"
                            role="listbox"
                            aria-label="Persons without a card"
                            className="flex flex-col divide-y overflow-hidden rounded-mobile-card border bg-card md:rounded-2xl"
                        >
                            {(persons ?? []).map((person, index) => (
                                <li key={person.id} role="presentation">
                                    <button
                                        type="button"
                                        id={`assign-cards-${person.id}`}
                                        role="option"
                                        tabIndex={-1}
                                        aria-selected={index === highlighted}
                                        onClick={() => select(person)}
                                        onMouseEnter={() =>
                                            setHighlighted(index)
                                        }
                                        aria-current={
                                            person.id === selected?.id ||
                                            undefined
                                        }
                                        className={cn(
                                            "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left",
                                            index === highlighted &&
                                                "bg-accent",
                                            person.id === selected?.id &&
                                                "bg-primary-soft"
                                        )}
                                    >
                                        <span
                                            aria-hidden
                                            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-bold text-muted-foreground"
                                        >
                                            {getInitials(person.name)}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-medium">
                                            {person.name}
                                        </span>
                                        <span className="text-sm text-faint">
                                            {person.registrantId}
                                        </span>
                                    </button>
                                </li>
                            ))}
                            {persons?.length === 0 && (
                                <li
                                    role="presentation"
                                    className="p-6 text-center text-sm text-muted-foreground"
                                >
                                    Nobody matches “{search}”.
                                </li>
                            )}
                        </ul>
                    </div>

                    {/* The scanner in the search's row; on phones above it */}
                    <div
                        className={cn(
                            "flex flex-col gap-3 lg:sticky lg:top-[88px]",
                            !selected && "max-lg:order-first"
                        )}
                    >
                        {scannerSelect}
                        {selected ? (
                            <form
                                onSubmit={handleAssign}
                                className="flex flex-col gap-4 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-[22px]"
                            >
                                {scannerStatus}
                                <div>
                                    <h2 className="text-lg font-bold">
                                        {selected.name}
                                    </h2>
                                    <p className="text-sm text-muted-foreground">
                                        {[
                                            selected.registrantId &&
                                                `ID ${selected.registrantId}`,
                                            selected.countryIso2 &&
                                                regionNameByIso2(
                                                    selected.countryIso2
                                                ),
                                        ]
                                            .filter(Boolean)
                                            .join(" · ")}
                                    </p>
                                </div>
                                {offlineNotice}
                                {stationPrompt}
                                {(!scanner || typing) && cardForm}
                                <Button
                                    type="button"
                                    variant="outline"
                                    className="lg:hidden"
                                    onClick={() => select(null)}
                                >
                                    Back to the list
                                </Button>
                            </form>
                        ) : scanner ? (
                            <div className="flex flex-col gap-3 rounded-mobile-card border bg-card p-4 max-lg:hidden md:rounded-2xl md:p-[22px]">
                                {scannerStatus}
                                <EmptyState
                                    className="min-h-[180px] border-0"
                                    icon={<Nfc />}
                                >
                                    Pick a person. {scanner.name} will ask for
                                    their card.
                                </EmptyState>
                            </div>
                        ) : (
                            <EmptyState className="hidden lg:flex">
                                Pick a person to assign a card.
                            </EmptyState>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default AssignCards;
