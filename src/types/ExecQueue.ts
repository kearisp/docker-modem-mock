import {ExecCall} from "./ExecCall";
import {ExecHandler} from "./ExecHandler";
import {ExecReply} from "./ExecReply";


export interface ExecQueue {
    /** Replaces the replies: one for each of the next commands, the last one is for all that follow. */
    reply(...replies: Array<ExecReply | ExecHandler>): void;
    readonly calls: readonly ExecCall[];
}
