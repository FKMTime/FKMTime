import { Page, WebSocketRoute } from "@playwright/test";

import { expect, freshDatabase, signedInAs, test } from "../fixtures";
import {
    createAttempt,
    getPersonByRegistrantId,
    MAIN_HALL,
    setCurrentGroups,
} from "../helpers/api";
import { createUserInDb, withDb } from "../helpers/db";
import { signInAs } from "../helpers/session";

freshDatabase();
signedInAs("delegate");

// Hold the next handshake until the test has written the missed result.
// Closing a socket during its handshake can leave Socket.IO waiting for a timeout.
const controlSocket = async (page: Page) => {
    let current: WebSocketRoute | undefined;
    let resume: () => void = () => {};
    let available = Promise.resolve();
    await page.routeWebSocket(/socket\.io/, async (ws) => {
        await available;
        ws.connectToServer();
        current = ws;
    });
    const connected = () => expect.poll(() => !!current).toBe(true);
    return {
        connected,
        drop: async () => {
            available = new Promise<void>((resolve) => {
                resume = resolve;
            });
            await current?.close();
            current = undefined;
        },
        restore: async () => {
            resume();
            await connected();
        },
    };
};

// SPEC-003: a page that was on screen through a disconnect catches up with
// what it missed, without a reload
test.describe("after the socket reconnects", () => {
    test("Results shows a result entered while it was down", async ({
        page,
        api,
    }) => {
        const socket = await controlSocket(page);
        const person = await getPersonByRegistrantId(api, 1);
        await page.goto("/results/round/333-r1");
        await expect(page.getByText("No results yet.")).toBeVisible();
        await socket.connected();

        await socket.drop();
        // Sent while the panel is disconnected, so its live event is lost
        await createAttempt(api, {
            roundId: "333-r1",
            competitorId: person.id,
            attemptNumber: 1,
            value: 1234,
        });
        await expect(page.getByText(person.name)).toHaveCount(0);

        await socket.restore();
        await expect(
            page.getByRole("main").getByRole("table").getByText(person.name)
        ).toBeVisible({ timeout: 15_000 });
    });

    test("Home shows an attempt entered while it was down", async ({
        page,
        api,
    }) => {
        await setCurrentGroups(api, { [MAIN_HALL]: ["333-r1-g1"] });
        const socket = await controlSocket(page);
        const person = await getPersonByRegistrantId(api, 2);
        await page.goto("/");
        await expect(
            page.getByRole("main").getByRole("region", { name: MAIN_HALL })
        ).not.toHaveCount(0);
        await socket.connected();
        const result = page
            .getByRole("region", { name: MAIN_HALL })
            .getByRole("link")
            .filter({ hasText: person.name })
            .filter({ hasText: "23.45" });

        await socket.drop();
        await createAttempt(api, {
            roundId: "333-r1",
            competitorId: person.id,
            attemptNumber: 1,
            value: 2345,
        });
        await expect(result).toHaveCount(0);

        const refreshed = page.waitForResponse(
            (response) =>
                response.url().endsWith("/attempt/round/333-r1/recent") &&
                response.ok(),
            { timeout: 15_000 }
        );
        await socket.restore();
        await refreshed;
        await expect(result).toBeVisible();
    });
});

/** The page's own connections, with the messages sent over each */
const recordSockets = (page: Page) => {
    const sockets: { isClosed: boolean; sent: string[] }[] = [];
    page.on("websocket", (ws) => {
        if (!new URL(ws.url()).pathname.endsWith("/socket.io/")) return;
        const socket = { isClosed: false, sent: [] as string[] };
        sockets.push(socket);
        ws.on("framesent", ({ payload }) => socket.sent.push(String(payload)));
        ws.on("close", () => (socket.isClosed = true));
    });
    return {
        sockets,
        /** Waits until the connection opened last has sent `event` */
        lastSent: (event: string, timeout?: number) =>
            expect
                .poll(
                    () =>
                        sockets
                            .at(-1)
                            ?.sent.some((m) => m.includes(`"${event}"`)),
                    { timeout }
                )
                .toBe(true),
    };
};

test.describe("when the user's access ends", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("the panel connects once more after a role is taken away", async ({
        page,
        api,
    }) => {
        const person = await getPersonByRegistrantId(api, 3);
        const user = await createUserInDb({
            username: "e2e-fewer-roles",
            password: "fewer-roles-pass-1",
            fullName: "Fay Fewer",
            roles: ["DELEGATE", "ORGANIZER"],
        });
        const { sockets, lastSent } = recordSockets(page);
        await signInAs(page, user, "/results/round/222-r1");
        await lastSent("joinResults");
        expect(sockets).toHaveLength(1);

        await withDb((db) =>
            db.query(`UPDATE users SET roles = '{ORGANIZER}' WHERE id = $1`, [
                user.id,
            ])
        );
        // The server looks for changed access every 15 seconds
        await expect.poll(() => sockets.length, { timeout: 20_000 }).toBe(2);
        expect(sockets[0].isClosed).toBe(true);
        await lastSent("joinResults");

        // The page is live again, and the new connection is left alone
        await createAttempt(api, {
            roundId: "222-r1",
            competitorId: person.id,
            attemptNumber: 1,
            value: 987,
        });
        await expect(
            page.getByRole("main").getByRole("table").getByText(person.name)
        ).toBeVisible();
        await page.waitForTimeout(17_000);
        expect(sockets).toHaveLength(2);
        expect(sockets[1].isClosed).toBe(false);
    });

    test("logging out closes the connection, and the tab stays live for the public pages and the next user", async ({
        page,
        api,
    }) => {
        const first = await getPersonByRegistrantId(api, 4);
        const second = await getPersonByRegistrantId(api, 5);
        const leaving = await createUserInDb({
            username: "e2e-logout-socket",
            password: "logout-socket-pass-1",
            fullName: "Lee Logout",
            roles: ["DELEGATE"],
        });
        const next = await createUserInDb({
            username: "e2e-next-socket",
            password: "next-socket-pass-1",
            fullName: "Nell Next",
            roles: ["ORGANIZER"],
        });
        const { sockets, lastSent } = recordSockets(page);
        await signInAs(page, leaving);
        await lastSent("joinCompetition");

        await page.getByRole("button", { name: "Account" }).click();
        await page.getByRole("menuitem", { name: "Log out" }).click();
        await expect(page).toHaveURL(/\/auth\/login$/);
        await expect.poll(() => sockets.every((s) => s.isClosed)).toBe(true);

        // No page load from here on: the tab keeps its one socket.io client
        await page.getByRole("link", { name: "Public display" }).click();
        await page
            .getByRole("navigation", { name: "Public display" })
            .first()
            .getByRole("link", { name: "Results" })
            .click();
        await lastSent("joinResults");
        const roundId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
        const enterResult = (competitorId: string) =>
            createAttempt(api, {
                roundId,
                competitorId,
                attemptNumber: 1,
                value: 1500,
            });
        await enterResult(first.id);
        await expect(page.getByRole("main")).toContainText(first.name);
        // Nothing of the user who left goes with it
        expect(sockets.at(-1)?.sent.join()).not.toContain("token");

        await page.getByRole("link", { name: "Sign in" }).first().click();
        await page
            .getByRole("textbox", { name: "Username" })
            .fill(next.username);
        await page.getByLabel("Password").fill(next.password);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await lastSent("joinCompetition");
        expect(sockets.filter((s) => !s.isClosed)).toHaveLength(1);
        const userIdOf = (sent: string[]) => {
            const token = /"token":"[^.]+\.([^.]+)\./.exec(sent.join())?.[1];
            return JSON.parse(Buffer.from(token ?? "", "base64url").toString())
                .userId;
        };
        expect(userIdOf(sockets.at(-1)?.sent ?? [])).toBe(next.id);

        await page
            .getByRole("link", { name: "Results", exact: true })
            .first()
            .click();
        await page.evaluate((path) => {
            window.history.pushState({}, "", path);
            window.dispatchEvent(new PopStateEvent("popstate"));
        }, `/results/round/${roundId}`);
        const table = page.getByRole("main").getByRole("table");
        await expect(table.getByText(first.name)).toBeVisible();
        await lastSent("joinResults");
        await enterResult(second.id);
        await expect(table.getByText(second.name)).toBeVisible();
    });
});
