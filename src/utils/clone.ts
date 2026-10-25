/** Copies plain JSON data, properties set to `undefined` are dropped. */
export const clone = <T>(value: T): T => {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
};
