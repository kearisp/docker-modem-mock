import {Duplex} from "stream";
import {Container} from "../types/Container";
import {ExecCall} from "../types/ExecCall";
import {ExecParams} from "../types/ExecParams";
import {ExecReply} from "../types/ExecReply";
import {ExecStartParams} from "../types/ExecStartParams";
import {StreamType} from "../types/StreamType";
import {frame} from "../utils/frame";
import {generateId} from "../utils/generateId";
import {toChunks} from "../utils/toChunks";


export class Exec implements ExecCall {
    public readonly id = generateId();
    public readonly containerId: string;
    public containerName: string;
    public readonly resizes: {h: number; w: number}[] = [];
    public start?: ExecStartParams;
    public running = false;
    public exitCode: number | null = null;
    protected readonly input: Buffer[] = [];
    protected stream?: Duplex;

    public constructor(
        container: Container,
        public readonly params: ExecParams
    ) {
        this.containerId = container.Id;
        this.containerName = container.Name;
    }

    public get stdin(): Buffer {
        return Buffer.concat(this.input);
    }

    public open(reply: ExecReply): Duplex {
        const {
            AttachStdin,
            AttachStdout,
            AttachStderr,
            Tty
        } = this.params;
        const {stdin, Detach} = this.start || {};
        const waitStdin = !Detach && (reply.waitStdin ?? !!(AttachStdin && stdin));

        const complete = () => {
            if(!this.running) {
                return;
            }

            const write = (type: StreamType, attached: boolean | undefined, chunks: Buffer[]) => {
                if(!attached || Detach) {
                    return;
                }

                for(const chunk of chunks) {
                    stream.push(Tty ? chunk : frame(type, chunk));
                }
            };

            write(StreamType.STDOUT, AttachStdout, toChunks(reply.stdout));
            write(StreamType.STDERR, AttachStderr, toChunks(reply.stderr));

            this.finish(reply.exitCode ?? 0);
        };

        const stream = new Duplex({
            read: () => undefined,
            write: (chunk, _encoding, callback) => {
                if(AttachStdin) {
                    this.input.push(Buffer.from(chunk));
                }

                callback();
            },
            final: (callback) => {
                if(waitStdin) {
                    complete();
                }

                callback();
            }
        });

        // The client is gone, so nobody will close stdin anymore
        stream.on("close", complete);

        this.stream = stream;

        if(!this.running) {
            stream.push(null);
        }
        else if(!waitStdin) {
            setImmediate(complete);
        }

        return stream;
    }

    public finish(exitCode: number): void {
        if(!this.running) {
            return;
        }

        this.running = false;
        this.exitCode = exitCode;

        if(this.stream && !this.stream.destroyed) {
            this.stream.push(null);
        }
    }
}
