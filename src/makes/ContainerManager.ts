import {HttpException} from "../exceptions/HttpException";
import {Container} from "../types/Container";
import {ContainerHandler} from "../types/ContainerHandler";
import {ContainerOutput} from "../types/ContainerOutput";
import {ContainerRun} from "../types/ContainerRun";
import {ContainersControl} from "../types/ContainersControl";
import {ContainerStatus} from "../types/ContainerStatus";
import {createAbortError} from "../utils/createAbortError";
import {ContainerLogs} from "./ContainerLogs";
import {DockerStorage} from "./DockerStorage";
import {ExecManager} from "./ExecManager";


const WAIT_CONDITIONS = ["not-running", "next-exit", "removed"];

export class ContainerManager implements ContainersControl {
    protected scenarios: ContainerManager.Scenario[] = [];
    protected waiters: ContainerManager.Waiter[] = [];

    public constructor(
        protected readonly storage: DockerStorage,
        protected readonly exec: ExecManager,
        protected readonly logs: ContainerLogs
    ) {}

    public onStart(name: string | RegExp, run: ContainerRun | ContainerHandler): void {
        this.scenarios.push({name, run});
    }

    public log(nameOrId: string, output: ContainerOutput): void {
        this.logs.write(this.find(nameOrId), output);
    }

    public exit(nameOrId: string, exitCode: number = 0): void {
        const container = this.find(nameOrId);

        if(!container.State.Running) {
            throw new Error(`Container ${nameOrId} is not running`);
        }

        this.finish(container, exitCode);
    }

    public async start(container: Container): Promise<void> {
        const previous = {...container.State},
              startedAt = new Date();

        Object.assign(container.State, {
            Running: true,
            Status: ContainerStatus.RUNNING,
            StartedAt: startedAt,
            ExitCode: 0
        });

        const isSameRun = () => {
            return container.State.Running
                && container.State.StartedAt === startedAt
                && this.storage.containers.includes(container);
        };

        const run = this.scenarios.filter(({name}) => {
            return typeof name === "string"
                ? name === container.Name
                : container.Name.search(name) !== -1;
        }).pop()?.run;

        let result: ContainerRun | void;

        try {
            result = typeof run === "function"
                ? await run({id: container.Id, name: container.Name, params: container.Params})
                : run;
        }
        catch(err) {
            if(isSameRun()) {
                container.State = previous;
                this.exec.interrupt(container);
                this.logs.end(container);
            }

            throw err;
        }

        if(!result || !isSameRun()) {
            return;
        }

        this.logs.write(container, result);

        if(result.exitCode !== undefined) {
            this.finish(container, result.exitCode);
        }
    }

    public finish(container: Container, exitCode: number): void {
        if(!container.State.Running) {
            return;
        }

        Object.assign(container.State, {
            Running: false,
            Paused: false,
            Status: ContainerStatus.EXITED,
            FinishedAt: new Date(),
            ExitCode: exitCode
        });

        this.exec.stopContainer(container);
        this.logs.end(container);
        this.resolveWaiters(container, ({condition}) => condition !== "removed");
    }

    public remove(container: Container): void {
        this.finish(container, 137);
        this.resolveWaiters(container, () => true);
        this.logs.remove(container);
    }

    public async wait(container: Container, condition: string = "not-running", signal?: AbortSignal): Promise<number> {
        // The signal may fire while the request is on its way here
        if(signal?.aborted) {
            throw createAbortError();
        }

        if(!WAIT_CONDITIONS.includes(condition)) {
            throw new HttpException(400, `invalid condition: "${condition}"`);
        }

        if(condition === "not-running" && !container.State.Running) {
            return container.State.ExitCode;
        }

        return new Promise<number>((resolve, reject) => {
            const onAbort = () => {
                this.waiters = this.waiters.filter((other) => other !== waiter);
                reject(createAbortError());
            };

            const waiter: ContainerManager.Waiter = {
                containerId: container.Id,
                condition,
                resolve: (exitCode) => {
                    signal?.removeEventListener("abort", onAbort);
                    resolve(exitCode);
                },
                reject: (err) => {
                    signal?.removeEventListener("abort", onAbort);
                    reject(err);
                }
            };

            signal?.addEventListener("abort", onAbort, {once: true});
            this.waiters.push(waiter);
        });
    }

    public reset(): void {
        const {waiters} = this;

        this.scenarios = [];
        this.waiters = [];

        for(const waiter of waiters) {
            waiter.reject(new Error("ModemMock has been reset"));
        }
    }

    protected find(nameOrId: string): Container {
        const container = this.storage.containers.find(({Id, Name}) => Id === nameOrId || Name === nameOrId);

        if(!container) {
            throw new Error(`No such container: ${nameOrId}`);
        }

        return container;
    }

    protected resolveWaiters(container: Container, filter: (waiter: ContainerManager.Waiter) => boolean): void {
        const ready = this.waiters.filter((waiter) => waiter.containerId === container.Id && filter(waiter));

        this.waiters = this.waiters.filter((waiter) => !ready.includes(waiter));

        for(const waiter of ready) {
            waiter.resolve(container.State.ExitCode);
        }
    }
}

export namespace ContainerManager {
    export type Waiter = {
        containerId: string;
        condition: string;
        resolve: (exitCode: number) => void;
        reject: (err: Error) => void;
    };

    export type Scenario = {
        name: string | RegExp;
        run: ContainerRun | ContainerHandler;
    };
}
