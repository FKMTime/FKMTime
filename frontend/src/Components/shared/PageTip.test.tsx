import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { StrictMode } from "react";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useClosePageTipOnLeave } from "@/hooks/usePageTip";
import { competitionAtom } from "@/lib/atoms";
import { Competition } from "@/lib/interfaces";
import { PageTips, turnOffPageTips, turnOnPageTips } from "@/lib/pageTips";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import PageTip from "./PageTip";

const backend = vi.hoisted(() => ({
    tips: { enabled: null, seen: [] } as unknown,
    puts: [] as unknown[],
    isDown: false,
}));

const fakeRequest = vi.hoisted(
    () =>
        async (
            path: string,
            method: string,
            _useAuth: boolean,
            body?: unknown
        ) => {
            if (method === "PUT") {
                if (backend.isDown) throw new Error("Offline");
                backend.puts.push(body);
                backend.tips = body;
            }
            const data = path === "settings/tips" ? backend.tips : [];
            return { ok: true, status: 200, json: async () => data };
        }
);

vi.mock("@/lib/request", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    backendRequest: fakeRequest,
    backendQuery: (path: string) => ({
        key: path,
        fetch: async () => (await fakeRequest(path, "GET", true)).json(),
    }),
}));

const Panel = () => {
    useClosePageTipOnLeave();
    return (
        <main tabIndex={-1}>
            <PageTip />
            <input aria-label="Card" />
            <Link to="/">Home</Link>
            <Link to="/schedule">Schedule</Link>
            <Link to="/persons">Persons</Link>
        </main>
    );
};

const openPanel = (tips: PageTips, path = "/") => {
    backend.tips = tips;
    const store = createStore();
    store.set(competitionAtom, {
        id: "comp",
        useFkmTimeDevices: true,
    } as unknown as Competition);
    return renderWithQueryClient(
        <StrictMode>
            <Provider store={store}>
                <MemoryRouter initialEntries={[path]}>
                    <Panel />
                </MemoryRouter>
            </Provider>
        </StrictMode>
    );
};

const goTo = (name: string) =>
    userEvent.click(screen.getByRole("link", { name }));
const click = (name: string) =>
    userEvent.click(screen.getByRole("button", { name }));
const welcome = () => screen.queryByRole("region", { name: "Welcome" });
const tip = () => screen.queryByRole("region", { name: "Page tip" });

describe("PageTip", () => {
    beforeEach(() => {
        backend.puts = [];
        backend.isDown = false;
        localStorage.setItem(
            "fkmtime-userInfo",
            JSON.stringify({ username: "u", roles: ["DELEGATE"] })
        );
    });
    afterEach(() => {
        clearQueryCache();
        localStorage.clear();
    });

    it("welcomes on Home and shows the first tip once tips are on", async () => {
        openPanel({ enabled: null, seen: [] });
        await screen.findByRole("region", { name: "Welcome" });
        expect(backend.puts).toEqual([]);

        await click("Turn on tips");
        expect(welcome()).toBeNull();
        expect(tip()?.textContent).toContain("Run a group");

        await click("Got it");
        expect(tip()).toBeNull();
        expect(backend.puts).toEqual([
            { enabled: true, seen: [] },
            { enabled: true, seen: ["home"] },
        ]);
    });

    it("keeps keyboard focus on the tip, then moves it to the page", async () => {
        openPanel({ enabled: null, seen: [] });
        await screen.findByRole("region", { name: "Welcome" });
        await userEvent.tab();
        await userEvent.keyboard("{Enter}");
        expect(document.activeElement?.textContent).toBe("Got it");
        await userEvent.keyboard("{Enter}");
        expect(tip()).toBeNull();
        expect(document.activeElement?.tagName).toBe("MAIN");
    });

    it("leaves focus in the field a card is scanned into", async () => {
        openPanel({ enabled: true, seen: [] });
        await screen.findByRole("region", { name: "Page tip" });
        const field = screen.getByRole("textbox", { name: "Card" });
        await userEvent.click(field);
        await click("Got it");
        expect(tip()).toBeNull();
        expect(document.activeElement).toBe(field);
    });

    it("doesn't close the first tip on a double click", async () => {
        openPanel({ enabled: null, seen: [] });
        await screen.findByRole("region", { name: "Welcome" });
        await userEvent.dblClick(
            screen.getByRole("button", { name: "Turn on tips" })
        );
        expect(tip()).not.toBeNull();
    });

    it("shows nothing more after Skip", async () => {
        openPanel({ enabled: null, seen: [] });
        await screen.findByRole("region", { name: "Welcome" });
        await click("Skip");
        await goTo("Schedule");
        await goTo("Home");
        expect(welcome()).toBeNull();
        expect(tip()).toBeNull();
        expect(backend.puts).toEqual([{ enabled: false, seen: [] }]);
    });

    it("takes leaving Home without an answer as Skip", async () => {
        openPanel({ enabled: null, seen: [] });
        await screen.findByRole("region", { name: "Welcome" });
        await goTo("Schedule");
        expect(tip()).toBeNull();
        expect(backend.puts).toEqual([{ enabled: false, seen: [] }]);
    });

    it("waits with the welcome until the user opens Home", async () => {
        openPanel({ enabled: null, seen: [] }, "/schedule");
        await act(async () => {});
        expect(welcome()).toBeNull();
        await goTo("Home");
        expect(welcome()).not.toBeNull();
        expect(backend.puts).toEqual([]);
    });

    it("shows each page's tip on the first visit only", async () => {
        openPanel({ enabled: true, seen: ["home"] });
        await act(async () => {});
        expect(tip()).toBeNull();
        await goTo("Schedule");
        expect(tip()?.textContent).toContain("See what's next");
        await goTo("Persons");
        expect(tip()?.textContent).toContain("Find a competitor");
        await goTo("Schedule");
        expect(tip()).toBeNull();
        expect(backend.puts).toEqual([
            { enabled: true, seen: ["home", "schedule"] },
            { enabled: true, seen: ["home", "schedule", "persons"] },
        ]);
    });

    it("turns off for every page, and starts over when turned on", async () => {
        openPanel({ enabled: true, seen: ["home"] }, "/schedule");
        await screen.findByRole("region", { name: "Page tip" });
        await click("Turn off tips");
        await goTo("Persons");
        expect(tip()).toBeNull();

        act(() => turnOnPageTips());
        await waitFor(() => expect(tip()).not.toBeNull());
        await goTo("Home");
        expect(tip()).not.toBeNull();
        act(() => turnOffPageTips());
        await waitFor(() => expect(tip()).toBeNull());
    });

    it("closes the tip even when the save fails", async () => {
        backend.isDown = true;
        openPanel({ enabled: true, seen: [] });
        await screen.findByRole("region", { name: "Page tip" });
        await click("Got it");
        expect(tip()).toBeNull();
    });
});
