import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Competition as WCIF } from "wcif-helpers";

import { GroupPhase, Replacement, ReplacementRole } from "@/lib/attendance";
import { StaffActivity } from "@/lib/interfaces";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import FindReplacementModal from "./FindReplacementModal";

const { backendRequest, toast } = vi.hoisted(() => ({
    backendRequest: vi.fn(),
    toast: vi.fn(),
}));
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/request", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/lib/request")>();
    return {
        ...original,
        backendRequest,
        backendQuery: (path: string) => ({
            key: path,
            fetch: async () => {
                const response = await backendRequest(path, "GET", true);
                if (!response.ok) throw new Error("failed");
                return response.json();
            },
        }),
    };
});

const GROUP = "333-r1-g1";
const wcif = {
    schedule: {
        venues: [
            {
                timezone: "Europe/Warsaw",
                rooms: [
                    {
                        name: "Main",
                        activities: [
                            {
                                activityCode: "333-r1",
                                childActivities: [
                                    {
                                        activityCode: GROUP,
                                        startTime: "2030-05-04T08:00:00Z",
                                        endTime: "2030-05-04T08:30:00Z",
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    },
} as unknown as WCIF;

const free = (name: string, extra: Partial<Replacement> = {}): Replacement => ({
    person: { id: `p-${name}`, name, avatarUrl: null, registrantId: 1 },
    personalBest: null,
    competesAt: null,
    seenToday: true,
    ...extra,
});

const response = (status: number, body: unknown = {}) => ({
    ok: status < 400,
    status,
    json: async () => body,
});

/** Answers the list; `status` is what adding someone gets */
const answer = (lists: object, status = 201) =>
    backendRequest.mockImplementation(async (_path: string, method: string) =>
        method === "GET"
            ? response(200, {
                  recommended: [],
                  experienced: [],
                  others: [],
                  ...lists,
              })
            : response(status)
    );

const missing = {
    id: "row-1",
    person: { id: "p-missing", name: "Invented Missing" },
} as StaffActivity;

const open = ({
    role = "SCRAMBLER",
    phase = "running",
    coverFor,
}: {
    role?: ReplacementRole;
    phase?: GroupPhase;
    coverFor?: StaffActivity;
} = {}) => {
    const props = { onClose: vi.fn(), onAddUnassigned: vi.fn() };
    renderWithQueryClient(
        <FindReplacementModal
            groupId={GROUP}
            role={role}
            phase={phase}
            coverFor={coverFor}
            wcif={wcif}
            {...props}
        />
    );
    return props;
};

const posted = () =>
    backendRequest.mock.calls.filter(([, method]) => method === "POST");

describe("FindReplacementModal", () => {
    beforeEach(() => {
        clearQueryCache();
        backendRequest.mockReset();
        toast.mockReset();
    });

    it("shows the sections in the server's order, with one line per person", async () => {
        answer({
            recommended: [
                free("Ann", { personalBest: { type: "average", value: 3821 } }),
            ],
            experienced: [
                free("Bea", { competesAt: "2030-05-04T09:00:00Z" }),
                free("Cid", { seenToday: false }),
            ],
        });
        open();
        const recommended = await screen.findByRole("region", {
            name: "Recommended",
        });
        expect(recommended.textContent).toContain("38.21 average");
        const experienced = screen.getByRole("region", {
            name: "Experienced competitors",
        });
        expect(experienced.textContent).toContain("Have scrambled before");
        const rows = within(experienced).getAllByRole("listitem");
        expect(rows[0].textContent).toContain("Competes at 11:00");
        expect(rows[1].textContent).toContain("Not seen today");
        expect(screen.queryByRole("region", { name: "Others" })).toBeNull();
        expect(
            screen.getByText("3x3x3 Cube, Round 1, Group 1, running now")
        ).toBeTruthy();
    });

    it("shows five others at first", async () => {
        answer({
            others: ["a", "b", "c", "d", "e", "f", "g"].map((n) => free(n)),
        });
        open({ role: "JUDGE" });
        const others = await screen.findByRole("region", { name: "Others" });
        expect(within(others).getAllByRole("listitem")).toHaveLength(5);
        await userEvent.click(
            screen.getByRole("button", { name: "Show 2 more" })
        );
        expect(within(others).getAllByRole("listitem")).toHaveLength(7);
    });

    it("covers for someone in the running group at once", async () => {
        answer({ recommended: [free("Ann")] });
        const { onClose } = open({ coverFor: missing });
        await userEvent.click(
            await screen.findByRole("button", { name: "Add Ann as scrambler" })
        );
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(posted()).toEqual([
            [
                "attendance/replaced/row-1",
                "POST",
                true,
                { wasPresent: false, replacedById: "p-Ann", expected: false },
            ],
        ]);
        expect(toast.mock.calls[0][0].title).toBe(
            "Ann is covering for Invented Missing"
        );
    });

    it("expects them in a group still ahead", async () => {
        answer({ others: [free("Ann")] });
        const { onClose } = open({
            role: "JUDGE",
            phase: "ahead",
            coverFor: missing,
        });
        await userEvent.click(
            await screen.findByRole("button", { name: "Add Ann as judge" })
        );
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(posted()[0][3]).toMatchObject({ expected: true });
        expect(toast.mock.calls[0][0].title).toBe(
            "Ann will cover for Invented Missing"
        );
    });

    it("adds them as unassigned when nobody needs cover", async () => {
        answer({ others: [free("Ann")] });
        const { onClose } = open({ role: "JUDGE" });
        await userEvent.click(
            await screen.findByRole("button", { name: "Add Ann as judge" })
        );
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(posted()[0].slice(0, 1).concat(posted()[0][3])).toEqual([
            `attendance/unassigned/${GROUP}`,
            { personId: "p-Ann", role: "JUDGE", expected: false },
        ]);
    });

    it("stays open when adding fails", async () => {
        answer({ others: [free("Ann")] }, 500);
        const { onClose } = open({ coverFor: missing });
        const add = await screen.findByRole("button", {
            name: "Add Ann as scrambler",
        });
        await userEvent.click(add);
        expect(
            await screen.findByText("Couldn't add Ann. Try again.")
        ).toBeTruthy();
        expect(add.hasAttribute("disabled")).toBe(false);
        expect(onClose).not.toHaveBeenCalled();
    });

    it("points to adding anyone when nobody is free", async () => {
        answer({});
        const { onAddUnassigned } = open();
        await userEvent.click(
            await screen.findByRole("button", { name: "Add unassigned person" })
        );
        expect(onAddUnassigned).toHaveBeenCalled();
    });

    it("offers a retry when the list doesn't load", async () => {
        backendRequest.mockResolvedValue(response(400));
        open();
        const retry = await screen.findByRole(
            "button",
            { name: "Try again" },
            { timeout: 5000 }
        );
        answer({ others: [free("Ann")] });
        await userEvent.click(retry);
        expect(await screen.findByText("Ann")).toBeTruthy();
    });
});
