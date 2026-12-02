import { createRecordLookup, PublicRecords } from "@/lib/liveRecords";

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
