import { waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DelegateAccess } from "@/hooks/useDelegateAccess";
import { quickEntryAtom } from "@/lib/atoms";
import { MyDelegateGrant } from "@/lib/delegateGrants";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import { QuickEntryRound } from "./QuickEnterAttemptModal";
import QuickEntryHost from "./QuickEntryHost";

const access = vi.hoisted(() => ({ current: {} as DelegateAccess }));
vi.mock("@/hooks/useDelegateAccess", () => ({
    useDelegateAccess: () => access.current,
}));
vi.mock("@/lib/rooms", () => ({
    roomsQuery: {
        key: "competition/rooms",
        fetch: () =>
            Promise.resolve([
                { name: "Main room", currentGroupIds: ["333-r1-g2"] },
                { name: "Side room", currentGroupIds: ["444-r1-g1"] },
            ]),
    },
}));
const modal = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock("./QuickEnterAttemptModal", () => ({
    default: (props: Record<string, unknown>) => {
        modal.props = props;
        return null;
    },
}));

const grant = {
    roundId: "333-r1",
    active: true,
    permissions: ["ADD_ATTEMPT"],
    personIds: ["p1"],
} as MyDelegateGrant;

const renderHost = (roundId?: string) => {
    const store = createStore();
    store.set(quickEntryAtom, { isOpen: true, roundId });
    renderWithQueryClient(
        <Provider store={store}>
            <QuickEntryHost />
        </Provider>
    );
};

const roundIds = () =>
    (modal.props.roundOptions as QuickEntryRound[]).map(
        (round) => round.roundId
    );

beforeEach(() => {
    clearQueryCache();
    modal.props = {};
});

describe("QuickEntryHost", () => {
    it("offers a delegate every running round, with no limits", async () => {
        access.current = { isDelegate: true, grants: [] } as never;
        renderHost();
        await waitFor(() => expect(roundIds()).toEqual(["333-r1", "444-r1"]));
        expect(modal.props.scopes).toBeUndefined();
    });

    it("offers a grantee only the rounds their access covers", async () => {
        access.current = { isDelegate: false, grants: [grant] } as never;
        renderHost();
        await waitFor(() => expect(roundIds()).toEqual(["333-r1"]));
        const scopes = modal.props.scopes as Map<string, unknown>;
        expect([...scopes.keys()]).toEqual(["333-r1"]);
    });

    it("falls back to the grantee's rounds from another round's page", async () => {
        access.current = { isDelegate: false, grants: [grant] } as never;
        renderHost("444-r1");
        await waitFor(() => expect(roundIds()).toEqual(["333-r1"]));
        expect(modal.props.roundId).toBeUndefined();
    });

    it("keeps the round of a page inside the grantee's access", () => {
        access.current = { isDelegate: false, grants: [grant] } as never;
        renderHost("333-r1");
        expect(modal.props.roundId).toBe("333-r1");
    });
});
