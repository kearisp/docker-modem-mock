const UNITS: {[unit: string]: number} = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000
};

/**
 * Reads the time that Docker accepts in filters: a duration before now (`1h30m`), seconds since the epoch or a date.
 * Returns milliseconds since the epoch.
 */
export const parseTime = (value: string, now: number = Date.now()): number | undefined => {
    if(/^(\d+(\.\d+)?(ms|s|m|h))+$/.test(value)) {
        return [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)].reduce((time, [, amount, unit]) => {
            return time - parseFloat(amount) * UNITS[unit];
        }, now);
    }

    if(/^\d+(\.\d+)?$/.test(value)) {
        return parseFloat(value) * 1000;
    }

    const time = /^\d{4}-\d{2}-\d{2}/.test(value) ? Date.parse(value) : NaN;

    return isNaN(time) ? undefined : time;
};
