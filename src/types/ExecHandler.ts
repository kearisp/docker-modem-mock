import {ExecCall} from "./ExecCall";
import {ExecReply} from "./ExecReply";


export type ExecHandler = (call: ExecCall) => ExecReply | void | Promise<ExecReply | void>;
