import { useAtomValue } from "jotai";
import { SlidersHorizontal, UserPlus } from "lucide-react";
import { useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import SearchInput from "@/Components/shared/SearchInput";
import SectionLoading from "@/Components/shared/SectionLoading";
import ToggleChip from "@/Components/shared/ToggleChip";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
} from "@/Components/ui/sheet";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useInfiniteScroll } from "@/hooks/useInfiniteScroll";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useIsMobile } from "@/hooks/useMobile";
import { competitionAtom } from "@/lib/atoms";
import { Person } from "@/lib/interfaces";
import { isAdmin, isOrganizerOrDelegate } from "@/lib/permissions";
import { PERSONS_PAGE_SIZE, personsPageQuery } from "@/lib/persons";
import { LIVE_MAX_AGE } from "@/lib/queryCache";

import AddPersonModal from "./Components/AddPersonModal";
import AssignCardModal from "./Components/AssignCardModal";
import DisplayGroupsModal from "./Components/DisplayGroupsModal";
import DisplayWarningsModal from "./Components/DisplayWarningsModal";
import IssueWarningModal from "./Components/IssueWarningModal";
import PersonsList, { PersonDialog } from "./Components/PersonsList";
import PersonsTabs from "./Components/PersonsTabs";
import RefreshPhonesButton from "./Components/RefreshPhonesButton";

const SEARCH_DEBOUNCE_MS = 250;

interface Filters {
    search: string;
    registrantId: string;
    cardId: string;
    onlyNewcomers: boolean;
    onlyNotCheckedIn: boolean;
    onlyFirstFKMTimeCompetition: boolean;
}

const Persons = () => {
    const competition = useAtomValue(competitionAtom);
    const isMobile = useIsMobile();
    const [isFiltersOpen, setIsFiltersOpen] = useState(false);
    const [filters, setFilters] = useState<Filters>({
        search: "",
        registrantId: "",
        cardId: "",
        onlyNewcomers: false,
        onlyNotCheckedIn: false,
        onlyFirstFKMTimeCompetition: false,
    });
    // Rows asked for; scrolling to the end asks for one page more
    const [limit, setLimit] = useState(PERSONS_PAGE_SIZE);
    const [refreshKey, setRefreshKey] = useState(0);
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [dialog, setDialog] = useState<{
        type: PersonDialog;
        person: Person;
    } | null>(null);

    const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) => {
        setFilters((current) => ({ ...current, [key]: value }));
        setLimit(PERSONS_PAGE_SIZE);
    };

    const registrantId = parseInt(filters.registrantId);
    // Typing waits until it pauses; the first load doesn't wait
    const params = useDebouncedValue(
        JSON.stringify({
            // All rows so far in one request, so a refresh keeps them in
            // step and a person can't move between two pages and show twice
            page: 1,
            pageSize: limit,
            search: filters.search || undefined,
            registrantId: Number.isNaN(registrantId) ? undefined : registrantId,
            cardId: filters.cardId || undefined,
            onlyNewcomers: filters.onlyNewcomers,
            onlyNotCheckedIn: filters.onlyNotCheckedIn,
            onlyFirstFKMTimeCompetition: filters.onlyFirstFKMTimeCompetition,
        }),
        SEARCH_DEBOUNCE_MS
    );
    // The first page the Assign cards tab loaded moments ago shows at once,
    // and the rows shown stay while more load
    const { data, isError, isPreviousData, refetch } = useLiveQuery(
        personsPageQuery(JSON.parse(params)),
        { maxAge: LIVE_MAX_AGE, keepPreviousData: true }
    );
    const persons = data?.data ?? null;
    const count = data?.count ?? 0;
    const isLoadingMore = isPreviousData;
    const hasMore = !!persons && persons.length < count;
    const loadMoreRef = useInfiniteScroll<HTMLDivElement>({
        onLoadMore: () =>
            setLimit((current) =>
                // Not past what the rows shown asked for: a debounced
                // request still on its way counts as loading
                persons && persons.length >= current
                    ? current + PERSONS_PAGE_SIZE
                    : current
            ),
        hasMore: hasMore && !isLoadingMore,
        itemCount: persons?.length ?? 0,
    });

    if (!competition) return <SectionLoading label="Loading persons" />;

    const refresh = () => {
        setRefreshKey((key) => key + 1);
        void refetch();
    };
    const closeDialog = () => {
        setDialog(null);
        refresh();
    };

    const activeFilterCount = [
        filters.registrantId,
        filters.cardId,
        filters.onlyNewcomers,
        filters.onlyNotCheckedIn,
        filters.onlyFirstFKMTimeCompetition,
    ].filter(Boolean).length;

    const filterControls = (
        <>
            <Input
                value={filters.registrantId}
                onChange={(e) => setFilter("registrantId", e.target.value)}
                inputMode="numeric"
                placeholder="ID"
                aria-label="Registrant ID"
                className="md:w-20"
            />
            {competition.useFkmTimeDevices && (
                <Input
                    value={filters.cardId}
                    onChange={(e) => setFilter("cardId", e.target.value)}
                    placeholder="Card"
                    aria-label="Card ID"
                    className="md:w-28"
                />
            )}
            <ToggleChip
                pressed={filters.onlyNewcomers}
                onPressedChange={(value) => setFilter("onlyNewcomers", value)}
            >
                Newcomers
            </ToggleChip>
            <ToggleChip
                pressed={filters.onlyFirstFKMTimeCompetition}
                onPressedChange={(value) =>
                    setFilter("onlyFirstFKMTimeCompetition", value)
                }
            >
                First FKMTime competition
            </ToggleChip>
            <ToggleChip
                pressed={filters.onlyNotCheckedIn}
                onPressedChange={(value) =>
                    setFilter("onlyNotCheckedIn", value)
                }
            >
                Not checked in
            </ToggleChip>
        </>
    );

    return (
        <div className="flex flex-col gap-4">
            <PersonsTabs value="all" refreshKey={refreshKey} />
            {isError && (
                <RequestError
                    hasData={!!persons}
                    onRetry={() => void refetch()}
                />
            )}

            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                    <SearchInput
                        value={filters.search}
                        onChange={(e) => setFilter("search", e.target.value)}
                        placeholder="Search by name or WCA ID"
                        label="Search persons"
                        className="max-md:flex-1 md:max-w-xs"
                    />
                    {isMobile ? (
                        <Button
                            variant="outline"
                            onClick={() => setIsFiltersOpen(true)}
                            className="shrink-0"
                        >
                            <SlidersHorizontal />
                            Filters
                            {activeFilterCount > 0 && (
                                <span className="rounded-full bg-primary-soft px-1.5 text-xs text-primary">
                                    {activeFilterCount}
                                </span>
                            )}
                        </Button>
                    ) : (
                        filterControls
                    )}
                </div>
                <div className="flex items-center gap-3">
                    {persons && (
                        <span className="text-sm text-muted-foreground">
                            {count} {count === 1 ? "person" : "persons"}
                        </span>
                    )}
                    {isAdmin() && competition.useFkmTimeDevices && (
                        <RefreshPhonesButton onRefreshed={refresh} />
                    )}
                    {isOrganizerOrDelegate() &&
                        competition.useFkmTimeDevices && (
                            <Button
                                onClick={() => setIsAddOpen(true)}
                                className="ml-auto"
                            >
                                <UserPlus />
                                Add person
                            </Button>
                        )}
                </div>
            </div>

            {/* Tabs and filters stay put; only the list waits for data */}
            {!persons ? (
                <SectionLoading label="Loading persons" />
            ) : persons.length === 0 ? (
                <EmptyState>No persons found.</EmptyState>
            ) : (
                <PersonsList
                    persons={persons}
                    competition={competition}
                    onOpenDialog={(type, person) => setDialog({ type, person })}
                />
            )}

            {hasMore && (
                <div
                    ref={loadMoreRef}
                    className="flex flex-col items-center gap-2 py-2"
                >
                    <span className="text-sm text-muted-foreground">
                        Showing {persons.length} of {count}
                    </span>
                    <Button
                        variant="outline"
                        disabled={isLoadingMore}
                        onClick={() =>
                            setLimit(persons.length + PERSONS_PAGE_SIZE)
                        }
                    >
                        {isLoadingMore ? "Loading…" : "Show more"}
                    </Button>
                </div>
            )}

            {isAddOpen && (
                <AddPersonModal
                    isOpen
                    onClose={() => {
                        setIsAddOpen(false);
                        refresh();
                    }}
                />
            )}
            {dialog?.type === "card" && (
                <AssignCardModal
                    isOpen
                    onClose={closeDialog}
                    person={dialog.person}
                />
            )}
            {dialog?.type === "groups" && (
                <DisplayGroupsModal
                    isOpen
                    onClose={closeDialog}
                    person={dialog.person}
                />
            )}
            {dialog?.type === "warnings" && (
                <DisplayWarningsModal
                    isOpen
                    onClose={closeDialog}
                    person={dialog.person}
                />
            )}
            {dialog?.type === "issueWarning" && (
                <IssueWarningModal
                    isOpen
                    onClose={closeDialog}
                    person={dialog.person}
                />
            )}
            <Sheet open={isFiltersOpen} onOpenChange={setIsFiltersOpen}>
                <SheetContent side="bottom" className="gap-4">
                    <SheetHeader>
                        <SheetTitle>Filters</SheetTitle>
                    </SheetHeader>
                    <div className="flex flex-wrap gap-2 [&>input]:min-w-0 [&>input]:flex-1">
                        {filterControls}
                    </div>
                    <div className="flex gap-2">
                        <Button
                            variant="ghost"
                            className="flex-1"
                            disabled={activeFilterCount === 0}
                            onClick={() => {
                                setFilters((current) => ({
                                    ...current,
                                    registrantId: "",
                                    cardId: "",
                                    onlyNewcomers: false,
                                    onlyNotCheckedIn: false,
                                    onlyFirstFKMTimeCompetition: false,
                                }));
                                setLimit(PERSONS_PAGE_SIZE);
                            }}
                        >
                            Clear
                        </Button>
                        <Button
                            className="flex-1"
                            onClick={() => setIsFiltersOpen(false)}
                        >
                            Done
                        </Button>
                    </div>
                </SheetContent>
            </Sheet>
        </div>
    );
};

export default Persons;
