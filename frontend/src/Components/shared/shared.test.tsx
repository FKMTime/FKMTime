import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Pencil, Trash2, UserX } from "lucide-react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import EmptyState from "./EmptyState";
import EventChips from "./EventChips";
import InlineError from "./InlineError";
import PageTabs from "./PageTabs";
import ProgressBar from "./ProgressBar";
import RefreshingRegion from "./RefreshingRegion";
import RowActions from "./RowActions";
import SegmentedControl from "./SegmentedControl";
import StationCard from "./StationCard";

describe("PageTabs", () => {
    const tabs = [
        { value: "open", label: "Open", count: 3, to: "/incidents" },
        {
            value: "resolved",
            label: "Resolved",
            count: 0,
            to: "/incidents/resolved",
        },
    ];

    it("renders route tabs as links with counts and marks the active one", () => {
        render(
            <MemoryRouter>
                <PageTabs tabs={tabs} value="open" label="Incidents" />
            </MemoryRouter>
        );
        const open = screen.getByRole("tab", { name: "Open 3" });
        expect(open.getAttribute("href")).toBe("/incidents");
        expect(open.getAttribute("aria-selected")).toBe("true");
        expect(
            screen
                .getByRole("tab", { name: "Resolved 0" })
                .getAttribute("aria-selected")
        ).toBe("false");
    });

    it("works as controlled in-page tabs", async () => {
        const onValueChange = vi.fn();
        render(
            <PageTabs
                tabs={[
                    { value: "a", label: "Rounds" },
                    { value: "b", label: "Checks" },
                ]}
                value="a"
                onValueChange={onValueChange}
                label="Results"
            />
        );
        await userEvent.click(screen.getByRole("tab", { name: "Checks" }));
        expect(onValueChange).toHaveBeenCalledWith("b");
    });
});

describe("SegmentedControl", () => {
    it("selects an option and shows badges", async () => {
        const onValueChange = vi.fn();
        render(
            <SegmentedControl
                label="Room"
                value="all"
                onValueChange={onValueChange}
                options={[
                    { value: "all", label: "All rooms" },
                    { value: "main", label: "Main Room", badge: 2 },
                ]}
            />
        );
        expect(
            screen
                .getByRole("radio", { name: "All rooms" })
                .getAttribute("aria-checked")
        ).toBe("true");
        await userEvent.click(screen.getByRole("radio", { name: /Main Room/ }));
        expect(onValueChange).toHaveBeenCalledWith("main");
        expect(screen.getByText("2")).toBeTruthy();
    });
});

describe("EventChips", () => {
    it("marks live events and reports the picked event", async () => {
        const onValueChange = vi.fn();
        render(
            <EventChips
                value="333"
                onValueChange={onValueChange}
                events={[
                    { id: "333", label: "3x3", name: "3x3x3 Cube", live: true },
                    { id: "pyram", label: "Pyra", name: "Pyraminx" },
                ]}
            />
        );
        expect(
            screen.getByRole("radio", { name: "3x3x3 Cube, live" })
        ).toBeTruthy();
        await userEvent.click(screen.getByRole("radio", { name: "Pyraminx" }));
        expect(onValueChange).toHaveBeenCalledWith("pyram");
    });
});

describe("RowActions", () => {
    it("shows the primary action and puts destructive items last after a separator", async () => {
        const onEdit = vi.fn();
        const onDelete = vi.fn();
        render(
            <RowActions
                subject="Anna Example"
                primary={{ label: "Edit", icon: Pencil, onSelect: onEdit }}
                items={[
                    {
                        label: "Delete",
                        icon: Trash2,
                        onSelect: onDelete,
                        destructive: true,
                    },
                    { label: "Mark absent", icon: UserX, onSelect: vi.fn() },
                    {
                        label: "Hidden",
                        icon: UserX,
                        onSelect: vi.fn(),
                        hidden: true,
                    },
                ]}
            />
        );

        await userEvent.click(screen.getByRole("button", { name: "Edit" }));
        expect(onEdit).toHaveBeenCalled();

        await userEvent.click(
            screen.getByRole("button", {
                name: "More actions for Anna Example",
            })
        );
        const menu = await screen.findByRole("menu");
        const items = within(menu).getAllByRole("menuitem");
        expect(items.map((i) => i.textContent)).toEqual([
            "Mark absent",
            "Delete",
        ]);
        expect(within(menu).getAllByRole("separator")).toHaveLength(1);

        await userEvent.click(items[1]);
        expect(onDelete).toHaveBeenCalled();
    });

    it("omits the menu when there are no secondary actions", () => {
        render(
            <RowActions
                subject="Anna Example"
                primary={{ label: "Edit", icon: Pencil, onSelect: vi.fn() }}
            />
        );
        expect(
            screen.queryByRole("button", { name: /More actions/ })
        ).toBeNull();
    });
});

describe("StationCard", () => {
    it("shows the running time while solving, without saying so", () => {
        render(
            <StationCard
                deviceName="Station 1"
                competitorName="Anna Example"
                phase="solving"
                time="12.34"
            />
        );
        expect(screen.getByText("12.34")).toBeTruthy();
        expect(screen.getByText("AE")).toBeTruthy();
        expect(screen.queryByText("Solving")).toBeNull();
    });

    it("hides the time while waiting or offline", () => {
        const { rerender } = render(
            <StationCard deviceName="Station 2" phase="idle" time="0.00" />
        );
        expect(screen.getByText("Waiting for competitor")).toBeTruthy();
        expect(screen.queryByText("0.00")).toBeNull();

        rerender(
            <StationCard deviceName="Station 2" phase="offline" time="9.99" />
        );
        expect(screen.getByText("Offline")).toBeTruthy();
        expect(screen.queryByText("9.99")).toBeNull();
    });

    it("shows the judge's +2 once, and a DNF in place of the time", () => {
        const { rerender } = render(
            <StationCard
                deviceName="Station 3"
                competitorName="Jan Test"
                phase="finished"
                time="14.34"
                pendingPenalty="+2"
            />
        );
        expect(screen.getByText("14.34")).toBeTruthy();
        expect(screen.getAllByText("+2")).toHaveLength(1);

        rerender(
            <StationCard
                deviceName="Station 3"
                competitorName="Jan Test"
                phase="finished"
                time="12.34"
                pendingPenalty="DNF"
            />
        );
        expect(screen.getByText("DNF")).toBeTruthy();
        expect(screen.queryByText("12.34")).toBeNull();
    });

    it("shows a larger penalty the judge picked as its own mark", () => {
        render(
            <StationCard
                deviceName="Station 3"
                competitorName="Jan Test"
                phase="finished"
                time="16.34"
                pendingPenalty="+4"
            />
        );
        expect(screen.getByText("16.34")).toBeTruthy();
        expect(screen.getByText("+4")).toBeTruthy();
    });

    it("keeps an incident on the card, with a way to resolve it", () => {
        render(
            <MemoryRouter>
                <StationCard
                    deviceName="Station 3"
                    competitorName="Jan Test"
                    phase="idle"
                    incident={{ since: "2 min ago", href: "/incidents/a-1" }}
                    cumulative={{
                        left: "3:12.00",
                        limit: "5:00.00",
                        fraction: 0.64,
                    }}
                />
            </MemoryRouter>
        );
        expect(screen.getByText("Incident")).toBeTruthy();
        expect(screen.getByText(/2 min ago/)).toBeTruthy();
        expect(
            screen.getByRole("link", { name: "Resolve" }).getAttribute("href")
        ).toBe("/incidents/a-1");
        expect(screen.getByText("Cumulative limit left")).toBeTruthy();
        expect(screen.getByText("3:12.00")).toBeTruthy();
    });

    it("shows who did the last solve and which solve it was", () => {
        render(
            <StationCard
                deviceName="Station 4"
                phase="idle"
                lastSolve={{
                    personName: "Ada Example",
                    attempt: "Solve 3",
                    time: "14.34",
                }}
            />
        );
        expect(screen.getByText("Last solve")).toBeTruthy();
        expect(screen.getByText("Ada Example")).toBeTruthy();
        expect(screen.getByText("14.34")).toBeTruthy();
        expect(screen.getByText("Solve 3")).toBeTruthy();
    });
});

describe("small components", () => {
    it("InlineError renders nothing without a message", () => {
        const { container, rerender } = render(<InlineError>{""}</InlineError>);
        expect(container.innerHTML).toBe("");
        rerender(<InlineError>Wrong code</InlineError>);
        expect(screen.getByRole("alert").textContent).toBe("Wrong code");
    });

    it("ProgressBar clamps its fill and exposes the values", () => {
        render(<ProgressBar value={90} max={80} label="Results entered" />);
        const bar = screen.getByRole("progressbar", {
            name: "Results entered",
        });
        expect(bar.getAttribute("aria-valuenow")).toBe("90");
        expect((bar.firstChild as HTMLElement).style.transform).toBe(
            "translateX(0%)"
        );
    });

    it("EmptyState renders its message and action", () => {
        render(
            <EmptyState action={<button>Add</button>}>
                Select an incident to review it.
            </EmptyState>
        );
        expect(
            screen.getByText("Select an incident to review it.")
        ).toBeTruthy();
        expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
    });
});

describe("RefreshingRegion", () => {
    it("keeps the content and marks it busy while the next data loads", () => {
        const { rerender } = render(
            <RefreshingRegion isRefreshing>
                <p>Round 1 results</p>
            </RefreshingRegion>
        );
        const region = screen.getByText("Round 1 results").parentElement!;
        expect(region.getAttribute("aria-busy")).toBe("true");
        rerender(
            <RefreshingRegion isRefreshing={false}>
                <p>Round 1 results</p>
            </RefreshingRegion>
        );
        expect(region.getAttribute("aria-busy")).toBe("false");
    });
});
