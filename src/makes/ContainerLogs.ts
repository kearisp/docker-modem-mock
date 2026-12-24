import {Readable} from "stream";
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

        const follower: ContainerLogs.Follower = {
            containerId: container.Id,
            write: (line) => {
                if(isVisible(line)) {
                    stream.push(format(line));
                }
            },
            end: () => stream.push(null)
        };

        const timeout = until - Date.now(),
              timer = timeout > 0 && timeout <= MAX_TIMEOUT
                  ? setTimeout(() => this.endFollower(follower), timeout)
                  : undefined;

        // The same error an aborted response of a real Docker emits
        const onAbort = () => {
            stream.destroy(Object.assign(new Error("aborted"), {code: "ECONNRESET"}));
        };

        this.followers.push(follower);
        signal?.addEventListener("abort", onAbort, {once: true});

        stream.on("close", () => {
            clearTimeout(timer);
            this.followers = this.followers.filter((other) => other !== follower);
            signal?.removeEventListener("abort", onAbort);
        });

        return stream;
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

    /** Ends the streams that follow the container, the logs stay. */
    public end(container: Container): void {
        for(const follower of this.followers.filter(({containerId}) => containerId === container.Id)) {
            this.endFollower(follower);
        }
    }

    public remove(container: Container): void {
        this.end(container);
        this.lines.delete(container.Id);
    }

    public reset(): void {
        this.followers.forEach((follower) => this.endFollower(follower));
        this.lines.clear();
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
