import {describe, it, expect} from "@jest/globals";
import {humanDuration} from "./humanDuration";


describe("humanDuration", () => {
    const minute = 60,
          hour = 60 * minute,
          day = 24 * hour;

    it.each([
        [0.9, "Less than a second"],
        [1, "1 second"],
        [59, "59 seconds"],
        [minute, "About a minute"],
        [2 * minute, "2 minutes"],
        [59 * minute, "59 minutes"],
        [hour, "About an hour"],
        [2 * hour, "2 hours"],
        [47 * hour, "47 hours"],
        [2 * day, "2 days"],
        [11 * day, "11 days"],
        [14 * day, "2 weeks"],
        [60 * day, "2 months"],
        [730 * day, "2 years"]
    ])("should describe %d seconds as %j", (seconds, expected) => {
        expect(humanDuration(seconds * 1000)).toBe(expected);
    });
});
