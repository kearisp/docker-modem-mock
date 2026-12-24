import {Output} from "../types/Output";


export const toChunks = (output: Output = []): Buffer[] => {
    return (Array.isArray(output) ? output : [output]).map((chunk) => {
        return typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    });
};
