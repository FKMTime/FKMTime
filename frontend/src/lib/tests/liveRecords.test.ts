import {
    averageToBeat,
    createRecordLookup,
    PublicRecords,
    singleToBeat,
    standingRecords,
} from "@/lib/liveRecords";

// Invented record values
const data: PublicRecords = {
    fetchedAt: "2026-03-14T05:00:00.000Z",
    records: [
        {
            eventId: "333",
            type: "single",
            scope: "world",
            regionId: "world",
            value: 401,
            setHere: false,
        },
        {
            eventId: "333",
            type: "single",
            scope: "continent",
            regionId: "_Europe",
            value: 455,
            setHere: false,
        },
        {
            eventId: "333",
            type: "single",
            scope: "country",
            regionId: "PL",
            value: 588,
            setHere: false,
        },
        {
            eventId: "333",
            type: "average",
            scope: "country",
            regionId: "PL",
            value: 701,
            setHere: true,
        },
    ],
    continents: { PL: "_Europe", SE: "_Europe" },
};

describe("record tags (SPEC-017)", () => {
    const recordFor = createRecordLookup(data);

    it("tags a national record, a tie included", () => {
        expect(recordFor("333", "single", 570, "PL")).toBe("NR");
        expect(recordFor("333", "single", 588, "PL")).toBe("NR");
        expect(recordFor("333", "single", 589, "PL")).toBeNull();
    });

    it("shows only the highest tag", () => {
        expect(recordFor("333", "single", 450, "PL")).toBe("ER");
        expect(recordFor("333", "single", 400, "PL")).toBe("WR");
    });

    it("keeps singles and averages apart", () => {
        expect(recordFor("333", "average", 700, "PL")).toBe("NR");
        expect(recordFor("333", "average", 570, "SE")).toBeNull();
    });

    it("tags nothing for a DNF, an unknown country or without records", () => {
        expect(recordFor("333", "single", -1, "PL")).toBeNull();
        expect(recordFor("333", "single", 500, null)).toBeNull();
        expect(
            createRecordLookup(undefined)("333", "single", 100, "PL")
        ).toBeNull();
    });
});

describe("personal record tags (SPEC-017)", () => {
    const recordFor = createRecordLookup(data);
    const round = {
        eventId: "333",
        format: "a",
        attempts: [1210, 1030, -1, 990],
        personalBest: { single: 1050, average: 1320 },
    };

    it("tags a value below the competitor's own best PR", () => {
        expect(recordFor("333", "single", 1030, "PL", 1050)).toBe("PR");
        expect(recordFor("333", "average", 1290, "PL", 1320)).toBe("PR");
    });

    it("tags nothing for equalling a personal best or with none to beat", () => {
        expect(recordFor("333", "single", 1050, "PL", 1050)).toBeNull();
        expect(recordFor("333", "single", 1030, "PL", null)).toBeNull();
        expect(recordFor("333", "single", -1, "PL", 1050)).toBeNull();
    });

    it("lets a record outrank a PR", () => {
        expect(recordFor("333", "single", 570, "PL", 1050)).toBe("NR");
    });

    it("lowers the single to beat by the round's earlier solves", () => {
        expect(singleToBeat(round, 0)).toBe(1050);
        expect(singleToBeat(round, 1)).toBe(1050);
        expect(singleToBeat(round, 2)).toBe(1030);
        // A DNF lowers nothing
        expect(singleToBeat(round, 3)).toBe(1030);
        // The time on the station is compared with every solve entered
        expect(singleToBeat(round)).toBe(990);
    });

    it("has nothing to beat for a first result in the event", () => {
        const first = {
            ...round,
            personalBest: { single: null, average: null },
        };
        expect(singleToBeat(first, 2)).toBeNull();
        expect(averageToBeat(first)).toBeNull();
    });

    it("has nothing to beat from a backend without personal bests", () => {
        const older = { ...round, personalBest: undefined };
        expect(singleToBeat(older)).toBeNull();
        expect(averageToBeat(older)).toBeNull();
    });
});

describe("the records a competitor can set", () => {
    it("lists the world, continental and national values", () => {
        expect(standingRecords(data, "333", "PL")).toEqual([
            { tag: "WR", single: 401, average: null },
            { tag: "ER", single: 455, average: null },
            { tag: "NR", single: 588, average: 701 },
        ]);
    });

    it("leaves out what isn't known", () => {
        const none = { single: null, average: null };
        expect(standingRecords(data, "333", null)).toEqual([
            { tag: "WR", single: 401, average: null },
        ]);
        expect(standingRecords(undefined, "333", "PL")).toEqual([
            { tag: "WR", ...none },
            { tag: "NR", ...none },
        ]);
    });
});
