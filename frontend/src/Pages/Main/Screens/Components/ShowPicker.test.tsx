import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { assert, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { Competition } from "@/lib/interfaces";
import { defaultProgram, Program } from "@/lib/screens";

import ShowPicker from "./ShowPicker";

const renderPicker = (program: Program, roomId: string | null = null) => {
    const store = createStore();
    store.set(competitionAtom, {
        wcif: {
            events: [
                { id: "333oh", rounds: [{ id: "333oh-r1", format: "h" }] },
                { id: "333", rounds: [{ id: "333-r1" }, { id: "333-r2" }] },
            ],
            schedule: { venues: [] },
        },
    } as unknown as Competition);
    const onShow = vi.fn();
    render(
        <Provider store={store}>
            <ShowPicker
                program={program}
                roomId={roomId}
                rooms={[
                    {
                        id: "hall",
                        name: "Main Hall",
                        currentGroupIds: ["333-r2-g1"],
                        color: "#000",
                    },
                    {
                        id: "side",
                        name: "Side Room",
                        currentGroupIds: ["333oh-r1-g1"],
                        color: "#000",
                    },
                ]}
                onShow={onShow}
            />
        </Provider>
    );
    return { onShow };
};

const tile = (name: string) =>
    within(screen.getByRole("region", { name: "What it shows" })).getByRole(
        "button",
        { name }
    );

describe("ShowPicker", () => {
    it("holds the first of the slides taking turns as the one slide", async () => {
        const { onShow } = renderPicker(defaultProgram());
        await userEvent.click(tile("One slide"));
        expect(onShow).toHaveBeenCalledWith({
            kind: "pinned",
            slide: { type: "live" },
        });
    });

    it("puts one slide up in a single click", async () => {
        const { onShow } = renderPicker({ kind: "blank" });
        await userEvent.click(tile("Schedule"));
        expect(onShow).toHaveBeenCalledWith({
            kind: "pinned",
            slide: { type: "schedule" },
        });
    });

    it("starts results on the round in progress in the screen's room", async () => {
        const { onShow } = renderPicker({ kind: "blank" }, "hall");
        await userEvent.click(tile("Results"));
        expect(onShow).toHaveBeenCalledWith({
            kind: "pinned",
            slide: { type: "results", roundId: "333-r2" },
        });
    });

    it("offers head-to-head rounds only for head-to-head", async () => {
        const { onShow } = renderPicker({ kind: "blank" }, "hall");
        await userEvent.click(tile("Head-to-head"));
        expect(onShow).toHaveBeenCalledWith({
            kind: "pinned",
            slide: { type: "h2h", roundId: "333oh-r1" },
        });
    });

    it("marks what the screen is set to, and lets the round change", () => {
        renderPicker({
            kind: "pinned",
            slide: { type: "results", roundId: "333-r1" },
        });
        expect(
            screen.getByRole("button", { name: "Results", pressed: true })
        ).not.toBeNull();
        expect(
            screen.getByRole("button", { name: "Clock", pressed: false })
        ).not.toBeNull();
        expect(
            screen.getByRole("button", { name: /Find a round/ }).textContent
        ).toContain("3x3x3 Cube · Round 1");
    });

    it("keeps the slides a screen already takes turns with", async () => {
        const { onShow } = renderPicker(defaultProgram());
        await userEvent.click(tile("Slides in turn"));
        expect(onShow).not.toHaveBeenCalled();
    });

    it("sends a message once it's written, not while typing", async () => {
        const { onShow } = renderPicker(defaultProgram());
        await userEvent.click(tile("Message"));
        await userEvent.type(
            screen.getByRole("textbox", { name: "Message" }),
            "Lunch until 13:00{Enter}"
        );
        expect(onShow).toHaveBeenCalledTimes(1);
        expect(onShow).toHaveBeenCalledWith({
            kind: "message",
            text: "Lunch until 13:00",
            subtitle: null,
        });
    });

    it("switches the slides taking turns right away", async () => {
        const { onShow } = renderPicker(defaultProgram());
        await userEvent.click(
            within(
                screen.getByRole("group", { name: "Slides taking turns" })
            ).getByRole("button", { name: "Schedule" })
        );
        const [program] = onShow.mock.calls[0];
        expect(program.kind).toBe("rotation");
        expect(
            program.slides.find(
                (slide: { type: string }) => slide.type === "schedule"
            ).enabled
        ).toBe(true);
    });

    it("keeps results to the top places from its tile", async () => {
        const { onShow } = renderPicker(defaultProgram());
        await userEvent.click(
            screen.getByRole("button", { name: /Results: top 13 only/ })
        );
        const [program] = onShow.mock.calls[0];
        expect(
            program.slides.find(
                (slide: { type: string }) => slide.type === "results"
            ).topOnly
        ).toBe(true);
    });

    it("changes every slide's seconds when the field is left", async () => {
        const initial = defaultProgram();
        assert(initial.kind === "rotation");
        const expected = initial.slides.map((slide) => ({
            ...slide,
            seconds: 30,
        }));
        const { onShow } = renderPicker(initial);
        const seconds = screen.getByRole("spinbutton", {
            name: "Seconds each slide stays up",
        });
        await userEvent.clear(seconds);
        await userEvent.type(seconds, "30");
        expect(onShow).not.toHaveBeenCalled();
        await userEvent.tab();
        expect(onShow).toHaveBeenCalledWith({
            kind: "rotation",
            slides: expected,
        });
    });
});
