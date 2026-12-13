import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { defaultProgram, ScreenView } from "@/lib/screens";

import ScreenThumbnail from "./ScreenThumbnail";

const now = new Date("2026-12-13T12:00:00Z").getTime();

const tv = (changes: Partial<ScreenView> = {}): ScreenView => ({
    id: "screen-1",
    name: "TV by the stage",
    roomId: null,
    roomName: null,
    program: defaultProgram(),
    theme: "light",
    soundEnabled: false,
    volume: 70,
    announcements: true,
    sceneOverride: false,
    online: true,
    lastSeenAt: null,
    status: null,
    ...changes,
});

describe("ScreenThumbnail", () => {
    it("shows the message as the screen does", () => {
        render(
            <ScreenThumbnail
                now={now}
                screen={tv({
                    status: {
                        showing: {
                            kind: "message",
                            text: "Lunch break",
                            subtitle: "Back at 13:00",
                        },
                        soundAllowed: true,
                        size: null,
                    },
                })}
            />
        );
        expect(screen.getByText("Lunch break")).toBeTruthy();
        expect(screen.getByText("Back at 13:00")).toBeTruthy();
    });

    it("names the round a slide shows", () => {
        render(
            <ScreenThumbnail
                now={now}
                screen={tv({
                    status: {
                        showing: { kind: "results", roundId: "333-r1" },
                        soundAllowed: true,
                        size: null,
                    },
                })}
            />
        );
        expect(screen.getByText("Results: 3x3x3 Cube, Round 1")).toBeTruthy();
    });

    it("says how long an offline screen has been gone", () => {
        render(
            <ScreenThumbnail
                now={now}
                screen={tv({
                    online: false,
                    lastSeenAt: "2026-12-13T11:48:00Z",
                })}
            />
        );
        expect(screen.getByText("Offline for 12 min")).toBeTruthy();
    });
});
