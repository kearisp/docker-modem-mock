import {ExecParams} from "./ExecParams";
import {ExecStartParams} from "./ExecStartParams";


export type ExecCall = {
    readonly id: string;
    readonly containerId: string;
    readonly containerName: string;
    readonly params: ExecParams;
    readonly start?: ExecStartParams;
    readonly stdin: Buffer;
    readonly resizes: ReadonlyArray<{h: number; w: number}>;
};
