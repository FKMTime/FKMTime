import { APIRequestContext, Page } from "@playwright/test";

import { expect, freshDatabase, signedInAs, test } from "../fixtures";
import {
    createAttempt,
    createAttempts,
    getPersonByRegistrantId,
    getResult,
} from "../helpers/api";
import {
    attemptAction,
    attemptTime,
    chooseResultAction,
    openAttempt,
} from "../helpers/resultPage";
import { confirm, dropFinished, expectToast } from "../helpers/ui";

freshDatabase();
signedInAs("delegate");

const ROUND = "333-r1";

/** A competitor with the given attempts, and their result page open */
const openResult = async (
    page: Page,
    api: APIRequestContext,
    registrantId: number,
    values: number[]
) => {
    const person = await getPersonByRegistrantId(api, registrantId);
    const result = await createAttempts(api, ROUND, person.id, values);
    await page.goto(`/results/${result.id}`);
    await expect(
        page.getByRole("main").getByRole("heading", { name: person.name })
    ).toBeVisible();
    return { person, result };
};

const attemptsTable = (page: Page) =>
    page.getByRole("region", { name: "Attempts" }).getByRole("table");

test.describe("a competitor's result", () => {
    test("summarises the attempts", async ({ page, api }) => {
        await openResult(page, api, 10, [1000, 1100, 1200, 1300, 1400]);
        const summary = page.getByRole("region", { name: "Summary" });
        await expect(summary).toContainText("12.00");
        await expect(summary).toContainText("10.00");
        await expect(attemptsTable(page).getByRole("row")).toHaveCount(6);
    });

    test("enters the next attempt for this competitor", async ({
        page,
        api,
    }) => {
        const { person } = await openResult(page, api, 11, [1000]);
        await page
            .getByRole("main")
            .getByRole("button", { name: "Enter attempt" })
            .click();
        const dialog = page.getByRole("dialog", { name: "Enter attempt" });
        // The competitor is fixed and attempt 2 is next
        await expect(dialog.getByText("Select person...")).toHaveCount(0);
        await expect(
            dialog.getByRole("radio", { name: "Attempt 2", exact: true })
        ).toHaveAttribute("aria-checked", "true");
        await dialog.getByLabel("Time").fill("987");
        await dialog.getByRole("button", { name: "Save attempt" }).click();
        await expectToast(page, "Attempt saved");
        await expect(attemptTime(page, "Attempt 2")).toHaveText("9.87");
        const result = await getResult(api, ROUND, person.id);
        expect(result.attempts.map((a) => a.value).sort()).toEqual([1000, 987]);
    });

    test("edits an attempt and shows its edit history", async ({
        page,
        api,
    }) => {
        await openResult(page, api, 12, [1500, 1600]);
        await openAttempt(page, "Attempt 2");
        await attemptAction(page, "Edit").click();
        const dialog = page.getByRole("dialog", { name: "Edit attempt" });
        await expect(dialog.getByLabel("Time")).toHaveValue("16.00");
        await dialog.getByLabel("Time").fill("1555");
        await dialog.getByRole("button", { name: "Save attempt" }).click();
        await expectToast(page, "Attempt updated");
        await expect(attemptTime(page, "Attempt 2")).toHaveText("15.55");

        await attemptAction(page, "History").click();
        const history = page.getByRole("dialog", { name: "Edit history" });
        await expect(history).toContainText("15.55");
        await expect(history).toContainText("16.00");
    });

    test("reorders two attempts", async ({ page, api }) => {
        const { person } = await openResult(page, api, 13, [2100, 2200]);
        await page.getByRole("button", { name: "Reorder" }).click();
        const reorder = page.getByRole("region", { name: "Reorder attempts" });

        await reorder
            .getByRole("button", { name: "Move attempt 2 up" })
            .click();
        // The drag library adds a status region of its own
        await expect(
            reorder.getByRole("status", { name: "Time changes" })
        ).toHaveText("Attempt 1: 21.00 → 22.00. Attempt 2: 22.00 → 21.00");
        await reorder.getByRole("button", { name: "Done" }).click();
        await expectToast(page, "Attempts saved");
        await expect(attemptTime(page, "Attempt 1")).toHaveText("22.00");
        await expect(attemptTime(page, "Attempt 2")).toHaveText("21.00");

        const result = await getResult(api, ROUND, person.id);
        const byNumber = Object.fromEntries(
            result.attempts.map((a) => [a.attemptNumber, a.value])
        );
        expect(byNumber).toEqual({ 1: 2200, 2: 2100 });
    });

    test("drops an extra that counts nowhere on an attempt", async ({
        page,
        api,
    }) => {
        const { person } = await openResult(page, api, 24, [1000, 1100]);
        await createAttempt(api, {
            roundId: ROUND,
            competitorId: person.id,
            attemptNumber: 1,
            value: 950,
            type: "EXTRA_ATTEMPT",
        });
        await page.reload();
        await page.getByRole("button", { name: "Reorder" }).click();
        const reorder = page.getByRole("region", { name: "Reorder attempts" });
        const rowOf = (name: string) =>
            reorder.getByRole("listitem").filter({
                has: page.getByRole("button", { name: `Drag ${name}` }),
            });

        // Onto attempt 1's own row, not between rows
        const from = await reorder
            .getByRole("button", { name: "Drag extra 1" })
            .boundingBox();
        const to = await rowOf("attempt 1").boundingBox();
        await page.mouse.move(
            from!.x + from!.width / 2,
            from!.y + from!.height / 2
        );
        await page.mouse.down();
        await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, {
            steps: 20,
        });
        await expect(
            reorder.getByRole("status", { name: "Time changes" })
        ).toHaveText("Attempt 1: 10.00 → 9.50");
        await page.mouse.up();
        await dropFinished(page);

        await reorder.getByRole("button", { name: "Done" }).click();
        await expectToast(page, "Attempts saved");
        const result = await getResult(api, ROUND, person.id);
        const first = result.attempts.find(
            (a) => a.type === "STANDARD_ATTEMPT" && a.attemptNumber === 1
        );
        expect(first?.replacedBy).toBe(1);
    });

    test("counts the original time again instead of its extra", async ({
        page,
        api,
    }) => {
        const person = await getPersonByRegistrantId(api, 21);
        await createAttempt(api, {
            roundId: ROUND,
            competitorId: person.id,
            attemptNumber: 1,
            value: 1000,
            status: "EXTRA_GIVEN",
            replacedBy: 1,
        });
        await createAttempt(api, {
            roundId: ROUND,
            competitorId: person.id,
            attemptNumber: 1,
            value: 1050,
            type: "EXTRA_ATTEMPT",
        });
        const { id } = await getResult(api, ROUND, person.id);
        await page.goto(`/results/${id}`);

        await page
            .getByRole("button", { name: "Use 10.00 for attempt 1" })
            .click();
        await expectToast(page, "10.00 now counts for attempt 1");
        await expect(
            page.getByRole("button", { name: "Use extra 1 for an attempt" })
        ).toBeVisible();

        const result = await getResult(api, ROUND, person.id);
        const attempt = result.attempts.find(
            (a) => a.type === "STANDARD_ATTEMPT"
        );
        expect(attempt?.status).toBe("STANDARD");
        expect(attempt?.replacedBy).toBeNull();
    });

    test("grants an extra attempt with a comment", async ({ page, api }) => {
        const { person } = await openResult(page, api, 14, [1800]);
        await openAttempt(page, "Attempt 1");
        await attemptAction(page, "Give extra").click();
        const dialog = page.getByRole("dialog", { name: "Give extra attempt" });
        // The comment label is not tied to its input
        await dialog
            .getByPlaceholder("Comment")
            .fill("Timer reset by accident");
        await dialog.getByRole("button", { name: "Submit" }).click();
        await expectToast(page, "Extra granted");
        const attempts = page.getByRole("region", { name: "Attempts" });
        await expect(attempts).toContainText("Waiting for the extra");
        await expect(attempts).toContainText("Timer reset by accident");
        const result = await getResult(api, ROUND, person.id);
        expect(result.attempts[0].status).toBe("EXTRA_GIVEN");
    });

    test("grants an extra attempt with a quick action", async ({
        page,
        api,
    }) => {
        const { person } = await openResult(page, api, 15, [1900]);
        await openAttempt(page, "Attempt 1");
        await attemptAction(page, "Give extra").click();
        const dialog = page.getByRole("dialog", { name: "Give extra attempt" });
        await dialog.getByRole("button", { name: "Judge fault" }).click();
        await expect(dialog).toBeHidden();
        await expect
            .poll(
                async () =>
                    (await getResult(api, ROUND, person.id)).attempts[0].status
            )
            .toBe("EXTRA_GIVEN");
    });

    test("toggles +2 and DNF on an attempt", async ({ page, api }) => {
        const { person } = await openResult(page, api, 16, [1000, 2000]);
        const time = attemptTime(page, "Attempt 2");
        const plusTwo = page.getByRole("button", { name: "+2 on attempt 2" });
        const dnf = page.getByRole("button", { name: "DNF on attempt 2" });
        await expect(time).toHaveText("20.00");

        await plusTwo.click();
        await expect(plusTwo).toHaveAttribute("aria-pressed", "true");
        await expect(time).toHaveText("20.00+2 = 22.00");

        await dnf.click();
        await expect(time).toHaveText("DNF (20.00)");
        await dnf.click();
        await expect(dnf).toHaveAttribute("aria-pressed", "false");

        const result = await getResult(api, ROUND, person.id);
        expect(
            result.attempts.find((a) => a.attemptNumber === 2)?.penalty
        ).toBe(0);
    });

    test("deletes an attempt", async ({ page, api }) => {
        const { person } = await openResult(page, api, 17, [1000, 1200]);
        await openAttempt(page, "Attempt 2");
        await attemptAction(page, "Delete").click();
        await confirm(page, "Delete attempt");
        await expect(attemptTime(page, "Attempt 2")).toHaveCount(0);
        expect((await getResult(api, ROUND, person.id)).attempts).toHaveLength(
            1
        );
    });

    test("assigns DNS on the remaining attempts", async ({ page, api }) => {
        const { person } = await openResult(page, api, 18, [1000, 1100]);
        await chooseResultAction(page, "Assign DNS on remaining attempts");
        await confirm(page, "Assign DNS");
        await expectToast(page, "DNS assigned");
        await expect(attemptTime(page, "Attempt 5")).toHaveText("DNS");
        const result = await getResult(api, ROUND, person.id);
        expect(result.attempts.filter((a) => a.penalty === -2)).toHaveLength(3);
    });

    test("deletes the whole result", async ({ page, api }) => {
        await openResult(page, api, 19, [1000]);
        await chooseResultAction(page, "Delete result");
        await confirm(page, "Delete result");
        await expectToast(page, "Successfully deleted result.");
        await expect(page).toHaveURL(new RegExp(`/results/round/${ROUND}$`));
    });

    test("makes an extra that counts for no attempt count for one", async ({
        page,
        api,
    }) => {
        const person = await getPersonByRegistrantId(api, 20);
        await createAttempts(api, ROUND, person.id, [1000]);
        await createAttempt(api, {
            roundId: ROUND,
            competitorId: person.id,
            attemptNumber: 1,
            value: 1050,
            type: "EXTRA_ATTEMPT",
        });
        const result = await getResult(api, ROUND, person.id);
        await page.goto(`/results/${result.id}`);
        await expect(attemptTime(page, "Extra 1")).toHaveText("10.50");
        await page
            .getByRole("button", { name: "Use extra 1 for an attempt" })
            .click();
        // Picked from a list, not dragged into place
        await page.getByRole("menuitem", { name: /^Attempt 1/ }).click();
        await expectToast(page, "10.50 now counts for attempt 1");
        await expect(
            page.getByRole("button", { name: "Use 10.00 for attempt 1" })
        ).toBeVisible();

        const saved = await getResult(api, ROUND, person.id);
        const original = saved.attempts.find(
            (a) => a.type === "STANDARD_ATTEMPT"
        );
        expect(original?.replacedBy).toBe(1);
    });
});

test.describe("a result beside the round's table", () => {
    test("opens next to the table, which stays usable", async ({
        page,
        api,
    }) => {
        const first = await getPersonByRegistrantId(api, 22);
        const second = await getPersonByRegistrantId(api, 23);
        await createAttempts(api, ROUND, first.id, [1000, 2000]);
        await createAttempts(api, ROUND, second.id, [1500]);
        await page.goto(`/results/round/${ROUND}`);
        const table = page.getByRole("main").getByRole("table").first();
        const panel = page.getByRole("complementary", { name: "Result" });

        const rowOf = (name: string) =>
            table.getByRole("row").filter({ hasText: name });

        // Anywhere on the row opens it
        await rowOf(first.name).getByRole("cell").nth(2).click();
        await expect(
            panel.getByRole("heading", { name: first.name })
        ).toBeVisible();
        await expect(page).toHaveURL(/\?result=/);

        // A penalty in the panel shows in the table too
        await panel.getByRole("button", { name: "+2 on attempt 2" }).click();
        await expect(rowOf(first.name)).toContainText("22.00");

        // No overlay: the table's next competitor swaps the panel
        await rowOf(second.name).click();
        await expect(
            panel.getByRole("heading", { name: second.name })
        ).toBeVisible();

        // The panel's name goes to the person
        await expect(
            panel.getByRole("link", { name: second.name })
        ).toHaveAttribute("href", `/persons/${second.id}`);

        await panel.getByRole("button", { name: "Close" }).click();
        await expect(panel).toBeHidden();
        await expect(page).toHaveURL(new RegExp(`/results/round/${ROUND}$`));
    });
});
