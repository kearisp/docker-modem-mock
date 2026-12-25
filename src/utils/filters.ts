import {HttpException} from "../exceptions/HttpException";


export type Filters = Record<string, string[]>;

/** Filters come as an object of arrays, an object of `{value: true}` maps or a JSON string with either of them. */
export const normalizeFilters = (filters: unknown): Filters => {
    if(!filters) {
        return {};
    }

    let source: unknown = filters;

    if(typeof filters === "string") {
        try {
            source = JSON.parse(filters);
        }
        catch(_err) {
            throw new HttpException(400, "invalid filter");
        }
    }

    return Object.fromEntries(
        Object.entries((source || {}) as Record<string, unknown>).map(([key, value]) => {
            if(typeof value !== "object" || value === null) {
                throw new HttpException(400, "invalid filter");
            }

            return [key, (Array.isArray(value) ? value : Object.keys(value)).map(String)];
        })
    );
};

/** Docker matches names as regular expressions. */
export const matchPattern = (pattern: string, value: string): boolean => {
    try {
        return new RegExp(pattern).test(value);
    }
    catch(_err) {
        return value.includes(pattern);
    }
};

/** Every filter is either `key` or `key=value`. */
export const matchLabels = (filters: string[], labels: {[key: string]: string}): boolean => {
    return filters.every((filter) => {
        const index = filter.indexOf("="),
              key = index === -1 ? filter : filter.slice(0, index);

        return key in labels && (index === -1 || labels[key] === filter.slice(index + 1));
    });
};
