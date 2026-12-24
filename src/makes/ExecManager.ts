import {Duplex} from "stream";
import {HttpException} from "../exceptions/HttpException";
import {Container} from "../types/Container";
import {CommandMatch} from "../types/CommandMatch";
import {ExecCall} from "../types/ExecCall";
import {ExecControl} from "../types/ExecControl";
import {ExecHandler} from "../types/ExecHandler";
import {ExecParams} from "../types/ExecParams";
import {ExecQueue} from "../types/ExecQueue";
import {ExecReply} from "../types/ExecReply";
import {ExecStartParams} from "../types/ExecStartParams";
import {matchCommand} from "../utils/matchCommand";
import {DockerStorage} from "./DockerStorage";
import {Exec} from "./Exec";


const KILLED_EXIT_CODE = 137;

export class ExecManager implements ExecControl {
    protected execs: Exec[] = [];
    /** The last one to get its replies goes last. */
    protected rules: ExecManager.Rule[] = [];

    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public get calls(): readonly ExecCall[] {
        return [...this.execs];
    }

    public for(containerName: string, command?: CommandMatch): ExecQueue {
        const manager = this;
        const isSame = (rule: ExecManager.Rule): boolean => {
            return rule.containerName === containerName && this.commandKey(rule.command) === this.commandKey(command);
        };

        return {
            reply(...replies) {
                manager.rules = manager.rules.filter((rule) => !isSame(rule));

                if(replies.length > 0) {
                    manager.rules.push({containerName, command, replies});
                }
            },
            get calls() {
                return manager.execs.filter((exec) => {
                    return exec.containerName === containerName
                        && (command === undefined || matchCommand(command, exec.params.Cmd || []));
                });
            }
        };
    }

    public create(container: Container, params: ExecParams): string {
        const {Cmd} = params;

        if(!Array.isArray(Cmd) || Cmd.length === 0) {
            throw new HttpException(400, Cmd && !Array.isArray(Cmd)
                ? "invalid JSON: Cmd must be an array of strings"
                : "No exec command specified");
        }

        this.checkContainer(container);

        const exec = new Exec(container, {...params});

        this.execs.push(exec);

        return exec.id;
    }

    public async start(id: string, params: ExecStartParams): Promise<Duplex> {
        const exec = this.get(id),
              container = this.storage.getContainer(exec.containerId);

        if(!container) {
            throw new HttpException(404, `No such container: ${exec.containerId}`);
        }

        if(exec.start) {
            throw new HttpException(409, `Error: Exec command ${id} ${exec.running ? "is already running" : "has already run"}`);
        }

        this.checkContainer(container);

        exec.start = {...params};
        exec.running = true;

        const reply = this.takeReply(container.Name, exec.params.Cmd || []);

        try {
            return exec.open((typeof reply === "function" ? await reply(exec) : reply) || {});
        }
        catch(err) {
            exec.finish(126);

            throw err;
        }
    }

    public inspect(id: string) {
        const exec = this.get(id),
              [entrypoint = "", ...args] = exec.params.Cmd || [];

        return {
            ID: exec.id,
            Running: exec.running,
            ExitCode: exec.exitCode,
            ProcessConfig: {
                tty: !!exec.params.Tty,
                entrypoint,
                arguments: args,
                privileged: !!exec.params.Privileged,
                user: exec.params.User
            },
            OpenStdin: !!exec.params.AttachStdin,
            OpenStdout: !!exec.params.AttachStdout,
            OpenStderr: !!exec.params.AttachStderr,
            CanRemove: false,
            ContainerID: exec.containerId,
            DetachKeys: exec.params.DetachKeys || "",
            Pid: 0
        };
    }

    public resize(id: string, size: {h: number; w: number}): void {
        const exec = this.get(id);

        if(isNaN(size.h) || isNaN(size.w)) {
            throw new HttpException(400, "invalid resize height or width");
        }

        if(!exec.running) {
            throw new HttpException(500, `exec ${id} is not running`);
        }

        exec.resizes.push(size);
    }

    public getRunningIds(container: Container): string[] | null {
        const ids = this.execs
            .filter((exec) => exec.running && exec.containerId === container.Id)
            .map((exec) => exec.id);

        return ids.length > 0 ? ids : null;
    }

    public stopContainer(container: Container): void {
        this.rules = this.rules.filter((rule) => rule.containerName !== container.Name);
        this.interrupt(container);
    }

    /** Replies already prepared for the new name take precedence. */
    public renameContainer(container: Container, name: string): void {
        const prepared = this.rules.filter((rule) => rule.containerName === name),
              keys = prepared.map((rule) => this.commandKey(rule.command));

        const moved = this.rules
            .filter((rule) => rule.containerName === container.Name && rule.containerName !== name)
            .filter((rule) => !keys.includes(this.commandKey(rule.command)))
            .map((rule) => ({...rule, containerName: name}));

        this.rules = [
            ...this.rules.filter((rule) => ![container.Name, name].includes(rule.containerName)),
            ...moved,
            ...prepared
        ];

        for(const exec of this.execs) {
            if(exec.containerId === container.Id) {
                exec.containerName = name;
            }
        }
    }

    public interrupt(container: Container): void {
        for(const exec of this.execs) {
            if(exec.containerId === container.Id) {
                exec.finish(KILLED_EXIT_CODE);
            }
        }
    }

    public reset(): void {
        const execs = this.execs;

        this.execs = [];
        this.rules = [];

        for(const exec of execs) {
            exec.finish(KILLED_EXIT_CODE);
        }
    }

    protected get(id: string): Exec {
        const exec = this.execs.find((exec) => exec.id === id);

        if(!exec) {
            throw new HttpException(404, `No such exec instance: ${id}`);
        }

        return exec;
    }

    protected checkContainer(container: Container): void {
        if(!container.State.Running) {
            throw new HttpException(409, `container ${container.Id} is not running`);
        }

        if(container.State.Paused) {
            throw new HttpException(409, `Container ${container.Id} is paused, unpause the container before exec`);
        }
    }

    protected takeReply(containerName: string, cmd: string[]): ExecReply | ExecHandler | undefined {
        const rules = this.rules.filter((rule) => rule.containerName === containerName).reverse(),
              rule = rules.find(({command}) => command !== undefined && matchCommand(command, cmd))
                  ?? rules.find(({command}) => command === undefined);

        if(!rule) {
            return undefined;
        }

        return rule.replies.length > 1 ? rule.replies.shift() : rule.replies[0];
    }

    protected commandKey(command?: CommandMatch): string {
        return command instanceof RegExp ? `${command}` : JSON.stringify(command) ?? "";
    }
}

export namespace ExecManager {
    export type Rule = {
        containerName: string;
        command?: CommandMatch;
        replies: Array<ExecReply | ExecHandler>;
    };
}
