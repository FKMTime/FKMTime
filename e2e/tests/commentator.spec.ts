import { APIRequestContext, Page } from "@playwright/test";

import { apiAs, expect, freshDatabase, test } from "../fixtures";
import {
    ApiPerson,
    assignCard,
    createAttempt,
    createDevice,
    getAllPersons,
    getRoom,
    setCurrentGroups,
} from "../helpers/api";
import { Station } from "../helpers/station";
import { socketEventSent } from "../helpers/ui";

/** A final of one round, with a cutoff everyone here makes */
const ROUND = "clock-r1";
const GROUP = `${ROUND}-g1`;
const ESP_ID = 0xc031;
const CARD = "35001";

freshDatabase();

interface Finalist {
    person: ApiPerson;
    solves: number[];
}

/** The people in the final as the page itself is told, slowest solves last */
const getFinalists = async (api: APIRequestContext): Promise<Finalist[]> => {
    const response = await api.get(
        `result/public/round/${ROUND}/personal-bests`
    );
    const people: { person: { id: string } }[] = await response.json();
    const all = await getAllPersons(api);
    return people.map(({ person }, index) => ({
        person: all.find((p) => p.id === person.id)!,
        solves: [0, 30, -20, 10, 5].map((d) => 900 + index * 60 + d),
    }));
};

const enter = (
    api: APIRequestContext,
    { person, solves }: Finalist,
    solve: number,
    value = solves[solve]
) =>
    createAttempt(api, {
        roundId: ROUND,
        competitorId: person.id,
        attemptNumber: solve + 1,
        value,
    });

const openLive = async (page: Page, path: string) => {
    const joined = socketEventSent(page, "joinResults");
    await page.goto(path);
    await joined;
};

test.describe.serial("commentator view (signed out)", () => {
    let finalists: Finalist[];

    test.beforeAll(async () => {
        const api = await apiAs("admin");
        const room = await getRoom(api);
        await setCurrentGroups(api, { [room.name]: [GROUP] });
        await createDevice(api, {
            name: "Station 31",
            espId: ESP_ID,
            roomId: room.id,
        });
        finalists = await getFinalists(api);
        await api.dispose();
    });

    test("opens the running final and leads there from its results", async ({
        page,
    }) => {
        await page.goto("/public/commentator");
        await expect(page).toHaveURL(`/public/commentator/${ROUND}`);
        await expect(
            page.getByRole("heading", { name: "Commentator view" })
        ).toBeVisible();
        await expect(page.getByRole("combobox", { name: "Final" })).toHaveText(
            /Clock · Round 1/
        );
        await expect(page.getByText("Still to solve")).toBeVisible();

        await page.goto(`/public/results/${ROUND}`);
        await page.getByRole("link", { name: "Commentator view" }).click();
        await expect(page).toHaveURL(`/public/commentator/${ROUND}`);
    });

    test("follows a last solve from the clock to the result", async ({
        page,
        api,
    }) => {
        test.setTimeout(120_000);
        const challenger = finalists[3];
        // Everyone's first four solves, then the last one of the top three
        for (let solve = 0; solve < 5; solve++) {
            const solving = solve < 4 ? finalists : finalists.slice(0, 3);
            await Promise.all(solving.map((f) => enter(api, f, solve)));
        }
        await assignCard(api, challenger.person.id, CARD);

        await openLive(page, `/public/commentator/${ROUND}`);
        const main = page.getByRole("main");
        await expect(main).toContainText(`${finalists.length} competitors`);

        const station = await Station.connect();
        const report = (info: Partial<Parameters<Station["currentTime"]>[0]>) =>
            station.currentTime({
                espId: ESP_ID,
                competitorCardId: CARD,
                groupId: GROUP,
                timerRunning: false,
                inspectionRunning: false,
                ...info,
            });
        try {
            await report({ timeCs: 5000, timerRunning: true });
            const card = page.getByRole("region", {
                name: `${challenger.person.name}, solving`,
            });
            await expect(card).toContainText("Solve 5/5");
            await expect(card).toContainText("BPA");

            // Stopped, with a +2 the judge has picked but not submitted
            await report({ timeCs: 8000, penalty: 2 });
            const stopped = page.getByRole("region", {
                name: `${challenger.person.name}, stopped`,
            });
            await expect(stopped).toContainText("10.00");
            await expect(stopped).toContainText("Includes +2");
            await expect(stopped).toContainText("Awaiting judge confirmation");

            // Entered, while the station still shows the time
            await enter(api, challenger, 4, 1000);
            await expect(stopped).toBeHidden();
            await expect(
                page.getByRole("region", { name: "What changed" })
            ).toContainText(challenger.person.name);
        } finally {
            station.close();
        }
    });

    test("shows a chosen competitor's targets and profile", async ({
        page,
    }) => {
        await openLive(page, `/public/commentator/${ROUND}`);
        const { name } = finalists[4].person;
        await page.getByRole("button", { name, exact: true }).click();
        const panel = page.getByRole("region", { name, exact: true });
        await expect(panel).toContainText("Place targets on solve 5 of 5");
        await panel.getByRole("radio", { name: "Profile" }).click();
        await expect(panel).toContainText("Records set across all events");
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
    });

    test("fits a phone, and ends with the winner", async ({ page, api }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openLive(page, `/public/commentator/${ROUND}`);
        for (const finalist of finalists.slice(4)) {
            await enter(api, finalist, 4);
        }
        await expect(
            page.getByRole("heading", {
                name: `${finalists[0].person.name} wins`,
            })
        ).toBeVisible();
        await expect(page.getByRole("main")).toContainText("all solves are in");
        const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
    });
});
