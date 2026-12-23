import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MyDelegateGrant } from "@/lib/delegateGrants";

import { useDelegateAccess } from "./useDelegateAccess";

const state = vi.hoisted(() => ({
    delegate: false,
    grants: [] as unknown[],
}));

vi.mock("@/lib/permissions", () => ({ isDelegate: () => state.delegate }));
vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: state.grants }),
}));

const grant = (more: Partial<MyDelegateGrant> = {}) => ({
    id: "g1",
    roundId: "333-r1",
    active: true,
    permissions: [],
    personIds: ["p1"],
    ...more,
});
const result = (roundId: string, personId: string) =>
    ({ roundId, person: { id: personId } }) as never;
const access = () => renderHook(() => useDelegateAccess()).result.current;

describe("useDelegateAccess", () => {
    beforeEach(() => {
        state.delegate = false;
        state.grants = [];
    });

    it("includes editing in every active access, and only that", () => {
        state.grants = [grant()];
        expect(access().can("EDIT_ATTEMPT")).toBe(true);
        expect(access().can("GIVE_EXTRA")).toBe(false);
    });

    it("allows nothing before the group starts", () => {
        state.grants = [
            grant({ active: false, permissions: ["EDIT_ATTEMPT"] }),
        ];
        expect(access().can("EDIT_ATTEMPT")).toBe(false);
        expect(access().canEditResult(result("333-r1", "p1"))).toBe(false);
    });

    it("edits only results of the group's competitors in its round", () => {
        state.grants = [grant()];
        const { canEditResult } = access();
        expect(canEditResult(result("333-r1", "p1"))).toBe(true);
        expect(canEditResult(result("333-r1", "p2"))).toBe(false);
        expect(canEditResult(result("333-r2", "p1"))).toBe(false);
    });

    it("lets a delegate edit any result", () => {
        state.delegate = true;
        expect(access().canEditResult(result("333-r2", "p2"))).toBe(true);
    });
});
