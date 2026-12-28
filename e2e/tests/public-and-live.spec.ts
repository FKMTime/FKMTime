import { expect, freshDatabase, signedInAs, test } from "../fixtures";
import {
    assignCard,
    createAttempts,
    createDevice,
    getPersonByRegistrantId,
    getRoom,
    setCurrentGroups,
} from "../helpers/api";
import { Station } from "../helpers/station";
import { socketEventSent } from "../helpers/ui";
import { storageStatePath } from "../helpers/users";

freshDatabase();

test.describe("public display (signed out)", () => {
    test("opens on live solving and links to results", async ({ page }) => {
        const joined = socketEventSent(page, "joinLiveSolving");
        await page.goto("/public");
        await expect(
            page
                .getByText(/No active stations/)
                .or(page.getByRole("article"))
                .first()
        ).toBeVisible();
        await joined;
        const nav = page
            .getByRole("navigation", { name: "Public display" })
            .first();
        await expect(
            nav.getByRole("link", { name: "Live solving" })
        ).toBeVisible();
        await nav.getByRole("link", { name: "Results" }).click();
        await expect(page).toHaveURL(/\/public\/results\/[\w-]+-r\d+$/);
    });

    test("shows a round's results and updates when a result comes in", async ({
        page,
        api,
    }) => {
        const first = await getPersonByRegistrantId(api, 1);
        const second = await getPersonByRegistrantId(api, 2);
        await createAttempts(api, "minx-r1", first.id, [6500, 6600]);

        const joined = socketEventSent(page, "joinResults");
        await page.goto("/public/results/minx-r1");
        await joined;
        await expect(page.getByRole("main")).toContainText(first.name);
        await expect(page.getByRole("main")).toContainText("1:05.00");

        await createAttempts(api, "minx-r1", second.id, [6100, 6200]);
        // Pushed over the socket
        await expect(page.getByRole("main")).toContainText(second.name);
    });

    test("runs the TV view", async ({ page, api }) => {
        await setCurrentGroups(api, {});
        const joined = socketEventSent(page, "joinLiveSolving");
        await page.goto("/public/tv");
        await joined;
        await expect(page).toHaveTitle(/TV/);
        // Live solving alone: the stations get the whole screen, no header
        // (SPEC-017). Stations other tests left behind may still show.
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
    });

    test("fits the TV to the screen, light even when the panel is dark", async ({
        page,
        api,
    }) => {
        const room = await getRoom(api);
        await setCurrentGroups(api, { [room.name]: ["333-r1-g1"] });
        await createDevice(api, {
            name: "Station 41",
            espId: 0xb141,
            roomId: room.id,
        });
        const person = await getPersonByRegistrantId(api, 5);
        await assignCard(api, person.id, "30041");
        await page.addInitScript(() =>
            localStorage.setItem("fkmtime-theme", "dark")
        );

        const joined = socketEventSent(page, "joinLiveSolving");
        await page.goto("/public/tv/live");
        await joined;
        await expect(page.locator("html")).toHaveClass(/\blight\b/);

        const station = await Station.connect();
        try {
            // Stopped at 12.34, the judge picked +2 and hasn't submitted
            await station.currentTime({
                espId: 0xb141,
                timeCs: 12340,
                competitorCardId: "30041",
                groupId: "333-r1-g1",
                penalty: 2,
            });
            const card = page.getByRole("article", { name: "Station 41" });
            await expect(card).toContainText("14.34");
            await expect(card).toContainText("+2");
            // The card's contents scale with the card: the time takes a
            // quarter of its height, not a sliver (a padding measured
            // against the viewport once shrank everything to a few pixels)
            const cardBox = await card.boundingBox();
            const timeBox = await card.getByText("14.34").boundingBox();
            expect(cardBox && timeBox).toBeTruthy();
            expect(timeBox!.height / cardBox!.height).toBeGreaterThan(0.21);
        } finally {
            station.close();
        }
        const scrolls = await page.evaluate(
            () =>
                document.documentElement.scrollHeight > window.innerHeight ||
                document.documentElement.scrollWidth > window.innerWidth
        );
        expect(scrolls).toBe(false);
    });

    test("opens the TV in dark when its address asks for it", async ({
        page,
    }) => {
        await page.goto("/public/tv/live?theme=dark");
        await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    });
});

test.describe("live solving", () => {
    test("shows a station's running timer to staff and the public", async ({
        page,
        browser,
        api,
    }) => {
        const room = await getRoom(api);
        await setCurrentGroups(api, { [room.name]: ["333-r1-g1"] });
        await createDevice(api, {
            name: "Station Live",
            espId: 0xb101,
            roomId: room.id,
        });
        const person = await getPersonByRegistrantId(api, 3);
        await assignCard(api, person.id, "30001");

        const staff = await browser.newContext({
            storageState: storageStatePath("staff"),
        });
        const staffPage = await staff.newPage();
        const staffJoined = socketEventSent(staffPage, "joinLiveSolving");
        const publicJoined = socketEventSent(page, "joinLiveSolving");
        await staffPage.goto("/results/live");
        await page.goto("/public/live");
        await Promise.all([staffJoined, publicJoined]);

        const station = await Station.connect();
        try {
            await station.currentTime({
                espId: 0xb101,
                timeCs: 12340,
                timerRunning: true,
                competitorCardId: "30001",
                groupId: "333-r1-g1",
            });
            await Promise.all(
                [staffPage, page].map(async (view) => {
                    const card = view.getByRole("article", {
                        name: "Station Live: solving",
                    });
                    await expect(card).toBeVisible();
                    await expect(card).toContainText(person.name);
                    const timer = card.getByText(/^\d+\.\d{2}$/);
                    await expect(timer).toBeVisible();
                    const initial = Number(await timer.innerText());
                    expect(initial).toBeGreaterThanOrEqual(12.34);
                    await expect
                        .poll(async () => Number(await timer.innerText()))
                        .toBeGreaterThan(initial);
                })
            );
        } finally {
            station.close();
        }
        await staff.close();
    });
});

test.describe("staff pages", () => {
    signedInAs("delegate");

    test("shows competition statistics", async ({ page, api }) => {
        const person = await getPersonByRegistrantId(api, 4);
        await createAttempts(api, "333-r1", person.id, [1000, 1100]);
        await page.goto("/statistics");
        const main = page.getByRole("main");
        for (const tile of [
            "Total solves",
            "Manually entered",
            "Competitors",
        ]) {
            await expect(main.getByText(tile, { exact: true })).toBeVisible();
        }
        await expect(
            main.getByRole("region", { name: "By round" })
        ).toContainText("3x3x3 Cube · Round 1");
    });

    test("opens a round from the bare results routes", async ({ page }) => {
        await page.goto("/results/round");
        await expect(page).toHaveURL(/\/results\/round\/[\w-]+-r\d+$/);
        // The round is named by the breadcrumb heading
        await expect(
            page.getByRole("heading", { level: 1, name: / · Round \d/ })
        ).toBeVisible();

        await page.goto("/results/public");
        await expect(page).toHaveURL(/\/results\/public\/[\w-]+-r\d+$/);
        // With no round of the event running, its last round opens
        await page.getByRole("radio", { name: "2x2x2 Cube" }).click();
        await expect(
            page.getByRole("heading", { name: "2x2x2 Cube · Round 2" })
        ).toBeVisible();
    });

    test("answers unknown pages with a 404", async ({ page }) => {
        await page.goto("/this-page-does-not-exist");
        await expect(page.getByText("Error 404")).toBeVisible();
        await expect(page.getByText("Page not found")).toBeVisible();
    });
});
