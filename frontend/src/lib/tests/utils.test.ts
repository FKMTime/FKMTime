import { describe } from "vitest";

import { Attempt, AttemptStatus, AttemptType } from "@/lib/interfaces";
import {
    calculateTotalPages,
    formatDocumentTitle,
    getInitials,
    getSubmittedAttempts,
    letterToNumber,
    numberToLetter,
    prettyAvailableDeviceType,
    prettyDeviceType,
    prettyGender,
    prettyRoundFormat,
    prettyUserRoleName,
    regionNameByIso2,
    shortName,
} from "@/lib/utils.ts";

describe("calculateTotalPages", () => {
    it("calculates the total number of pages", () => {
        expect(calculateTotalPages(100, 10)).toEqual(10);
    });
    it("calculates the total number of pages with a remainder", () => {
        expect(calculateTotalPages(101, 10)).toEqual(11);
    });
});

describe("prettyGender", () => {
    it("return gender name", () => {
        expect(prettyGender("m")).toEqual("Male");
    });
    it("return other for unknown", () => {
        expect(prettyGender("unknown")).toEqual("Other");
    });
});

describe("regionNameByIso2", () => {
    it("return region name by iso2", () => {
        expect(regionNameByIso2("US")).toEqual("United States");
    });
});

describe("prettyDeviceType", () => {
    it("return pretty device type", () => {
        expect(prettyDeviceType("STATION")).toEqual("Station");
    });
});

describe("prettyAvailableDeviceType", () => {
    it("return pretty available device type", () => {
        expect(prettyAvailableDeviceType("STAFF_ATTENDANCE")).toEqual(
            "Staff attendance device"
        );
    });
});

describe("prettyUserRoleName", () => {
    it("return pretty user role name", () => {
        expect(prettyUserRoleName("ADMIN")).toEqual("Admin");
    });
});

describe("getInitials", () => {
    it("takes the first and last name initials", () => {
        expect(getInitials("Anna Maria Nowak")).toBe("AN");
    });

    it("handles single names and missing names", () => {
        expect(getInitials("cher")).toBe("C");
        expect(getInitials("  ")).toBe("?");
        expect(getInitials(undefined)).toBe("?");
    });
});

describe("formatDocumentTitle", () => {
    it("joins the page and competition names", () => {
        expect(formatDocumentTitle("Results", "Example Open 2026")).toBe(
            "Results · Example Open 2026"
        );
    });

    it("skips missing parts", () => {
        expect(formatDocumentTitle(undefined, "Example Open 2026", " ")).toBe(
            "Example Open 2026"
        );
    });

    it("falls back to the app name", () => {
        expect(formatDocumentTitle()).toBe("FKMTime");
        expect(formatDocumentTitle(null, "")).toBe("FKMTime");
    });
});

describe("getSubmittedAttempts", () => {
    const attempt = (overrides: Partial<Attempt>) =>
        ({
            replacedBy: null,
            type: AttemptType.STANDARD_ATTEMPT,
            status: AttemptStatus.STANDARD,
            ...overrides,
        }) as Attempt;

    it("leaves out an extra that is itself waiting for an extra", () => {
        const submitted = getSubmittedAttempts([
            attempt({
                id: "s1",
                attemptNumber: 1,
                replacedBy: 1,
                status: AttemptStatus.EXTRA_GIVEN,
            }),
            attempt({
                id: "e1",
                attemptNumber: 1,
                type: AttemptType.EXTRA_ATTEMPT,
                status: AttemptStatus.EXTRA_GIVEN,
            }),
            attempt({ id: "s2", attemptNumber: 2 }),
        ]);

        expect(submitted.map((a) => a.id)).toEqual(["s2"]);
    });

    it("leaves out a voided attempt", () => {
        const submitted = getSubmittedAttempts([
            attempt({ id: "s1", attemptNumber: 1 }),
            attempt({
                id: "s2",
                attemptNumber: 2,
                status: AttemptStatus.VOIDED,
            }),
        ]);

        expect(submitted.map((a) => a.id)).toEqual(["s1"]);
    });
});

describe("scramble set letters", () => {
    it.each([
        [1, "A"],
        [26, "Z"],
        [27, "AA"],
        [28, "AB"],
        [52, "AZ"],
        [53, "BA"],
        [702, "ZZ"],
        [703, "AAA"],
    ])("letters set %i as %s and back", (number, letters) => {
        expect(numberToLetter(number)).toBe(letters);
        expect(letterToNumber(letters)).toBe(number);
    });

    it("gives every set up to 1000 its own letters, in order", () => {
        const all = Array.from({ length: 1000 }, (_, i) =>
            numberToLetter(i + 1)
        );
        expect(new Set(all).size).toBe(1000);
        expect(all.map(letterToNumber)).toEqual(
            Array.from({ length: 1000 }, (_, i) => i + 1)
        );
    });
});

describe("prettyRoundFormat", () => {
    it("names a head-to-head round", () => {
        expect(prettyRoundFormat("h")).toBe("Head to head");
    });
});

describe("shortName (SPEC-017)", () => {
    it("keeps a name of up to 20 characters", () => {
        expect(shortName("Mira Quellbrook")).toBe("Mira Quellbrook");
    });

    it("shortens the first name of a longer one to its initial", () => {
        expect(shortName("Wilhelmina Castellanos-Brightwater")).toBe(
            "W. Castellanos-Brightwater"
        );
    });

    it("keeps a long single name, which has nothing to shorten", () => {
        expect(shortName("Aaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(
            "Aaaaaaaaaaaaaaaaaaaaaaaaa"
        );
    });
});
