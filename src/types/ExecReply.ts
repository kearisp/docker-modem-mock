import {Output} from "./Output";


export type ExecReply = {
    stdout?: Output;
    stderr?: Output;
    exitCode?: number;
    /** Whether the command ends only after its stdin is closed. By default, it does if stdin is attached and opened. */
    waitStdin?: boolean;
};
