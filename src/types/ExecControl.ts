import {CommandMatch} from "./CommandMatch";
import {ExecCall} from "./ExecCall";
import {ExecQueue} from "./ExecQueue";


export interface ExecControl {
    /** Replies for one container are dropped when it stops. */
    for(containerName: string, command?: CommandMatch): ExecQueue;
    readonly calls: readonly ExecCall[];
}
