import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { importCompetition, syncCompetition } from "./competition";
import { QueryError } from "./queryError";
import {
    BACKEND_ORIGIN,
    backendRequest,
    scramblingDeviceBackendRequest,
} from "./request";

const fetchMock = vi.fn();

beforeEach(() => {
    fetchMock.mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
});

describe("backend request paths", () => {
    it.each([
        "person/../competition/settings",
        "person/..%2Fcompetition%2Fsettings",
        "person/%2E%2e/competition",
        "person/.%2e%2Fcompetition",
        "person/..\\competition",
        "person/.\t./competition",
        "person/./card",
        "person/..",
        "person/..?page=1",
        "person/..#top",
        "person/..\u0001",
        "person/.. ",
    ])("refuses %j", async (path) => {
        await expect(backendRequest(path, "GET", true)).rejects.toEqual(
            new QueryError(404)
        );
        await expect(
            scramblingDeviceBackendRequest(path, "GET")
        ).rejects.toEqual(new QueryError(404));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        "person/1f0c",
        "result/round/333-r1",
        "person/all?search=../a",
        "person/all?search=J.%20Example%20..",
        "competition/activities?date=2026-01-02T10:00:00.000Z",
        "scrambling/room/.hidden/...",
        "files/firmware.v1..2",
    ])("sends %j as it is", async (path) => {
        await backendRequest(path, "GET", true);
        expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_ORIGIN}/${path}`);
    });
});

it("imports and syncs with a POST", async () => {
    await importCompetition("MockOpen2026");
    await syncCompetition("MockOpen2026");
    expect(
        fetchMock.mock.calls.map(([url, init]) => [url, init.method])
    ).toEqual([
        [`${BACKEND_ORIGIN}/competition/import/MockOpen2026`, "POST"],
        [`${BACKEND_ORIGIN}/competition/sync/MockOpen2026`, "POST"],
    ]);
});
