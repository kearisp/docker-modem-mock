import {Duplex, Readable} from "stream";
import {HttpException} from "../exceptions/HttpException";
import {Container} from "../types/Container";
import {ContainerOutput} from "../types/ContainerOutput";
import {StreamType} from "../types/StreamType";
import {createAbortError} from "../utils/createAbortError";
import {frame} from "../utils/frame";
import {isTrue} from "../utils/isTrue";
import {splitLines} from "../utils/splitLines";
import {toChunks} from "../utils/toChunks";


// A longer delay overflows, and setTimeout fires at once
const MAX_TIMEOUT = 2 ** 31 - 1;

export class ContainerLogs {
    protected lines = new Map<string, ContainerLogs.Line[]>();
    protected inputs = new Map<string, ContainerLogs.Input>();
    protected followers: ContainerLogs.Follower[] = [];

    public read(container: Container, options: ContainerLogs.Options = {}, signal?: AbortSignal): Buffer | Readable {
        if(signal?.aborted) {
            throw createAbortError();
        }

        const types: StreamType[] = [
            ...isTrue(options.stdout) ? [StreamType.STDOUT] : [],
            ...isTrue(options.stderr) ? [StreamType.STDERR] : []
        ];

        if(types.length === 0) {
            throw new HttpException(400, "Bad parameters: you must choose at least one stream");
        }

        const since = Number(options.since || 0) * 1000,
              until = Number(options.until || 0) * 1000,
              tail = parseInt(`${options.tail ?? "all"}`);

        const isVisible = ({type, time}: ContainerLogs.Line): boolean => {
            return types.includes(type)
                && (!since || time.getTime() >= since)
                && (!until || time.getTime() <= until);
        };

        const format = ({type, time, content}: ContainerLogs.Line): Buffer => {
            const line = isTrue(options.timestamps)
                ? Buffer.concat([Buffer.from(`${time.toISOString().replace("Z", "000000Z")} `), content])
                : content;

            return container.Config.Tty ? line : frame(type, line);
        };

        const lines = this.lines.get(container.Id) || [];

        // Like in Docker, the tail is taken from the whole log, before the lines are filtered
        const output = (tail >= 0 ? lines.slice(Math.max(lines.length - tail, 0)) : lines)
            .filter(isVisible)
            .map(format);

        if(!isTrue(options.follow)) {
            return Buffer.concat(output);
        }

        const stream = new Readable({
            read: () => undefined
        });

        for(const chunk of output) {
            stream.push(chunk);
        }

        if(!container.State.Running || (until && until <= Date.now())) {
            stream.push(null);

            return stream;
        }

        const follower = this.follow(container, stream, (line) => {
            if(isVisible(line)) {
                stream.push(format(line));
            }
        }, signal);

        const timeout = until - Date.now(),
              timer = timeout > 0 && timeout <= MAX_TIMEOUT
                  ? setTimeout(() => this.endFollower(follower), timeout)
                  : undefined;

        stream.on("close", () => clearTimeout(timer));

        return stream;
    }

    /** Unlike `read`, the stream of a container that isn't running waits for its next run. */
    public attach(container: Container, options: ContainerLogs.AttachOptions = {}, signal?: AbortSignal): Duplex {
        if(signal?.aborted) {
            throw createAbortError();
        }

        if(container.State.Paused) {
            throw new HttpException(409, `container ${container.Id} is paused, unpause the container before attach`);
        }

        const types: StreamType[] = [
            ...isTrue(options.stdout) ? [StreamType.STDOUT] : [],
            ...isTrue(options.stderr) ? [StreamType.STDERR] : []
        ];

        const hasStdin = isTrue(options.stdin);

        const stream = new Duplex({
            // Like a socket, it can't be written anymore when the output ends
            allowHalfOpen: false,
            read: () => undefined,
            write: (chunk, _encoding, callback) => {
                if(hasStdin && container.Config.OpenStdin) {
                    this.writeInput(container, Buffer.from(chunk));
                }

                callback();
            }
        });

        const write = ({type, content}: ContainerLogs.Line): void => {
            if(types.includes(type)) {
                stream.push(container.Config.Tty ? content : frame(type, content));
            }
        };

        if(isTrue(options.logs)) {
            (this.lines.get(container.Id) || []).forEach(write);
        }

        if(isTrue(options.stream) && (types.length > 0 || hasStdin)) {
            this.follow(container, stream, write, signal);
        }
        else {
            stream.push(null);
        }

        return stream;
    }

    /** Everything that was sent to the container since its last start, or before it if nothing was running then. */
    public getInput(container: Container): Buffer {
        return Buffer.concat(this.inputs.get(container.Id)?.chunks || []);
    }

    /** The input of the previous run is dropped. */
    public start(container: Container): void {
        if(this.inputs.get(container.Id)?.finished) {
            this.inputs.delete(container.Id);
        }
    }

    protected writeInput(container: Container, chunk: Buffer): void {
        this.start(container);

        const input = this.inputs.get(container.Id) || {chunks: [], finished: false};

        input.chunks.push(chunk);
        this.inputs.set(container.Id, input);
    }

    protected follow(
        container: Container,
        stream: Readable,
        write: ContainerLogs.Follower["write"],
        signal?: AbortSignal
    ): ContainerLogs.Follower {
        const follower: ContainerLogs.Follower = {
            containerId: container.Id,
            write,
            end: () => stream.push(null)
        };

        // The same error an aborted response of a real Docker emits
        const onAbort = () => {
            stream.destroy(Object.assign(new Error("aborted"), {code: "ECONNRESET"}));
        };

        this.followers.push(follower);
        signal?.addEventListener("abort", onAbort, {once: true});

        stream.on("close", () => {
            this.followers = this.followers.filter((other) => other !== follower);
            signal?.removeEventListener("abort", onAbort);
        });

        return follower;
    }

    public write(container: Container, {stdout, stderr}: ContainerOutput): void {
        const time = new Date(),
              toLines = (type: StreamType, chunks: Buffer[]): ContainerLogs.Line[] => {
                  return splitLines(Buffer.concat(chunks)).map((content) => ({type, time, content}));
              };

        const lines = [
            ...toLines(StreamType.STDOUT, toChunks(stdout)),
            ...toLines(StreamType.STDERR, toChunks(stderr))
        ];

        this.lines.set(container.Id, [...this.lines.get(container.Id) || [], ...lines]);

        for(const follower of this.followers.filter(({containerId}) => containerId === container.Id)) {
            lines.forEach(follower.write);
        }
    }

    /** Ends the streams that follow the container, the logs and the input stay. */
    public end(container: Container): void {
        const input = this.inputs.get(container.Id);

        if(input) {
            input.finished = true;
        }

        for(const follower of this.followers.filter(({containerId}) => containerId === container.Id)) {
            this.endFollower(follower);
        }
    }

    public remove(container: Container): void {
        this.end(container);
        this.lines.delete(container.Id);
        this.inputs.delete(container.Id);
    }

    public reset(): void {
        this.followers.forEach((follower) => this.endFollower(follower));
        this.lines.clear();
        this.inputs.clear();
    }

    protected endFollower(follower: ContainerLogs.Follower): void {
        this.followers = this.followers.filter((other) => other !== follower);
        follower.end();
    }
}

export namespace ContainerLogs {
    export type Line = {
        type: StreamType;
        time: Date;
        content: Buffer;
    };

    export type Input = {
        chunks: Buffer[];
        /** Whether the run that got the input is over. */
        finished: boolean;
    };

    export type AttachOptions = {
        stream?: boolean | string | number;
        logs?: boolean | string | number;
        stdin?: boolean | string | number;
        stdout?: boolean | string | number;
        stderr?: boolean | string | number;
    };

    export type Follower = {
        containerId: string;
        write: (line: Line) => void;
        end: () => void;
    };

    export type Options = {
        follow?: boolean | string | number;
        stdout?: boolean | string | number;
        stderr?: boolean | string | number;
        timestamps?: boolean | string | number;
        since?: string | number;
        until?: string | number;
        tail?: string | number;
    };
}
