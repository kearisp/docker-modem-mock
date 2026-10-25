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
    /** By the ids of the containers that were removed because of `AutoRemove`. */
    protected removedExitCodes = new Map<string, number>();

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

    public stdin(nameOrId: string): Buffer {
        return this.logs.getInput(this.find(nameOrId));
    }

    public async start(container: Container): Promise<void> {
        const previous = {...container.State},
              startedAt = new Date();

        this.logs.start(container);

        Object.assign(container.State, {
            Running: true,
            Status: ContainerStatus.RUNNING,
            StartedAt: startedAt,
            Error: "",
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

    /** A container created with `AutoRemove` is removed too, unless it's about to start again. */
    public finish(container: Container, exitCode: number, {keep = false}: {keep?: boolean} = {}): void {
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

        if(container.HostConfig.AutoRemove && !keep) {
            this.removedExitCodes.set(container.Id, exitCode);
            this.remove(container, {volumes: true});
        }
    }

    public remove(container: Container, {volumes = false}: {volumes?: boolean} = {}): void {
        this.storage.containers = this.storage.containers.filter((other) => other !== container);

        this.finish(container, 137, {keep: true});
        this.resolveWaiters(container, () => true);
        this.logs.remove(container);

        if(!volumes) {
            return;
        }

        // Only anonymous volumes are removed along with the container, and only if nobody else uses them
        for(const mount of container.Mounts) {
            const volume = mount.Name ? this.storage.getVolume(mount.Name) : undefined;

            if(volume && this.storage.isAnonymousVolume(volume) && this.storage.getVolumeUsers(volume.Name).length === 0) {
                this.storage.removeVolume(volume.Name);
            }
        }
    }

    /**
     * A container of the mock may exit and be removed before its start request is over, so nobody would have time to wait
     * for it. That's why, unlike in Docker, the exit code is still available after `AutoRemove`.
     */
    public getRemovedExitCode(id: string): number | undefined {
        return this.removedExitCodes.get(id);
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
        this.removedExitCodes.clear();

        for(const waiter of waiters) {
            waiter.reject(new Error("ModemMock has been reset"));
        }
    }

    protected find(nameOrId: string): Container {
        const container = this.storage.getContainer(nameOrId);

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
