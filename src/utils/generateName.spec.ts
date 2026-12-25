import {describe, it, expect} from "@jest/globals";
import {generateName} from "./generateName";


describe("generateName", () => {
    it("should add a number while the name is taken", () => {
        const checked: string[] = [],
              name = generateName((name) => checked.push(name) < 3);

        expect(checked[0]).toMatch(/^[a-z]+_[a-z]+$/);
        expect(checked).toEqual([checked[0], `${checked[0]}1`, `${checked[0]}2`]);
        expect(name).toBe(checked[2]);
    });
});
