import {constants} from "os";


export const parseSignal = (value: string | number): string | undefined => {
    const name = `${value}`.toUpperCase();

    return Object.entries(constants.signals).find(([signal, number]) => {
        return signal === name || signal === `SIG${name}` || `${number}` === name;
    })?.[0];
};
