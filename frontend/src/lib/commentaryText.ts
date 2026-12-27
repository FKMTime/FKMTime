// How the commentator view words places, times and names.
import { Finalist, Need, PlaceTarget } from "./commentary";
import { RecordTag, RecordType } from "./liveRecords";
import { resultToString } from "./resultFormatters";

const ORDINALS = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "st",
    two: "nd",
    few: "rd",
};

/** 1 → "1st" */
export const ordinal = (place: number) =>
    `${place}${SUFFIXES[ORDINALS.select(place)] ?? "th"}`;

/** "Ann, Bo and Cy" */
export const joinNames = (names: string[]) =>
    names.length < 2
        ? names.join("")
        : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** First names, or full ones for people in the round who share theirs */
export const shortNames = (people: Finalist[], everyone: Finalist[]) => {
    const first = ({ name }: Finalist) => name.split(" ")[0];
    return people.map((person) =>
        everyone.some((p) => p.id !== person.id && first(p) === first(person))
            ? person.name
            : first(person)
    );
};

export const resultText = (result: number | null) =>
    result === null ? "–" : resultToString(result);

/** "~" marks a time that someone still solving can change */
export const needText = (need: Need, isProjected: boolean) => {
    switch (need.kind) {
        case "time":
            return `${isProjected ? "~" : ""}${resultToString(need.value)}`;
        case "finish":
            return "Any time";
        case "sure":
            return "Sure";
        case "none":
            return "Out";
    }
};

/** "Needs one of Ann and Bo to slip" */
export const slipText = ({ blockers, mustSlip }: PlaceTarget) => {
    if (blockers.length === 0) return "";
    const names = joinNames(blockers.map((p) => p.name));
    if (mustSlip >= blockers.length) return `Needs ${names} to slip`;
    return `Needs ${mustSlip === 1 ? "one" : mustSlip} of ${names} to slip`;
};

export const RECORD_NAMES: Record<RecordTag, string> = {
    WR: "World",
    ER: "European",
    AsR: "Asian",
    NAR: "North American",
    SAR: "South American",
    AfR: "African",
    OcR: "Oceanian",
    NR: "National",
    PR: "Personal",
};

/** "National record (average)" */
export const recordText = (tag: RecordTag, type: RecordType) =>
    `${RECORD_NAMES[tag]} ${tag === "PR" ? "best" : "record"} (${type})`;

export const averageLabel = (format: string) =>
    format === "m" ? "Mean" : "Average";
