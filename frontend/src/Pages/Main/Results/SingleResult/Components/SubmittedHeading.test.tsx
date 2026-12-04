import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { IntegratedLiveResultView } from "@/lib/interfaces";

import SubmittedHeading from "./SubmittedHeading";

const rules = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: rules.current }),
}));

const base: IntegratedLiveResultView = {
    resultId: "res1",
    personId: "p1",
    registrationId: 301,
    status: "CONFIRMED",
    error: null,
    sentAt: null,
    advancing: null,
    wcaAttempts: [1000, 1100],
    differs: false,
};

const renderHeading = (view?: IntegratedLiveResultView, differs = false) =>
    render(
        <SubmittedHeading platform="WCA Live" view={view} differs={differs} />
    );

describe("SubmittedHeading", () => {
    it("names where the attempts go", () => {
        renderHeading(base);
        expect(
            screen.getByRole("heading", { name: "Submitted to WCA Live" })
        ).toBeTruthy();
    });

    it("says a matching result is confirmed", () => {
        renderHeading(base);
        expect(screen.getByText("Confirmed")).toBeTruthy();
    });

    it("flags a result the WCA has differently", () => {
        renderHeading({ ...base, wcaAttempts: [1000, -1], differs: true });
        expect(screen.getByText("Differs")).toBeTruthy();
    });

    it("flags a difference from the synced results without integrated results", () => {
        renderHeading(undefined, true);
        expect(screen.getByText("Differs")).toBeTruthy();
    });

    it("gives the reason when the WCA didn't take the result", () => {
        renderHeading({
            ...base,
            status: "NOT_IN_ROUND",
            error: "Didn't advance to 3x3x3 Cube, Round 2 in WCA Integrated Live Results",
            wcaAttempts: null,
        });
        expect(screen.getByText("Not in round")).toBeTruthy();
        expect(
            screen.getByText(
                "Didn't advance to 3x3x3 Cube, Round 2 in WCA Integrated Live Results"
            )
        ).toBeTruthy();
    });

    it("gives the rule when the event isn't on their registration", () => {
        rules.current = {
            eventChangeDeadline: null,
            onTheSpotRegistration: false,
            competitorLimit: null,
        };
        renderHeading({
            ...base,
            status: "NOT_IN_ROUND",
            error: "Not registered for 333 on the WCA website",
            wcaAttempts: null,
        });
        expect(screen.getByText(/WCRP 6\.4\.2\b/)).toBeTruthy();
    });
});
