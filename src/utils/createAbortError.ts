export const createAbortError = (): Error => {
    return Object.assign(new Error("The operation was aborted"), {
        name: "AbortError",
        code: "ABORT_ERR"
    });
};
