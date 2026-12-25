import Modem from "docker-modem";
import type {
    ConstructorOptions,
    DialOptions,
    RequestCallback
} from "docker-modem";
import {Router} from "../router";
import {DockerStorage} from "./DockerStorage";
import {Fixtures} from "./Fixtures";
import {registerController} from "../http";
import {HttpMethod} from "../types/HttpMethod";
import {SessionController} from "../controllers/SessionController";
import {SystemController} from "../controllers/SystemController";
import {ContainerController} from "../controllers/ContainerController";
import {ImageController} from "../controllers/ImageController";
import {BuildController} from "../controllers/BuildController";
import {NetworkController} from "../controllers/NetworkController";
import {VolumeController} from "../controllers/VolumeController";
import {ExecController} from "../controllers/ExecController";
import {ContainersControl} from "../types/ContainersControl";
import {ExecControl} from "../types/ExecControl";
import {ImagesControl} from "../types/ImagesControl";
import {createAbortError} from "../utils/createAbortError";
import {ContainerLogs} from "./ContainerLogs";
import {ContainerManager} from "./ContainerManager";
import {ExecManager} from "./ExecManager";
import {ImageManager} from "./ImageManager";
import {ResponseException} from "../exceptions/ResponseException";


type Options = ConstructorOptions & {
    mockFixtures?: Fixtures;
};

export class ModemMock extends Modem {
    protected readonly mockRouter: Router;
    protected readonly storage: DockerStorage;
    protected readonly version!: string;
    protected readonly execManager: ExecManager;
    protected readonly containerLogs: ContainerLogs;
    protected readonly containerManager: ContainerManager;
    protected readonly imageManager: ImageManager;

    public constructor({mockFixtures, ...rest}: Options = {}) {
        super(rest);

        this.mockRouter = new Router();
        this.storage = new DockerStorage();
        this.execManager = new ExecManager(this.storage);
        this.containerLogs = new ContainerLogs();
        this.containerManager = new ContainerManager(this.storage, this.execManager, this.containerLogs);
        this.imageManager = new ImageManager(this.storage);

        const controllers = [
            new SystemController(this.storage),
            new SessionController(),
            new ContainerController(this.storage, this.containerManager, this.containerLogs, this.execManager),
            new ExecController(this.execManager),
            new ImageController(this.storage),
            new BuildController(this.storage),
            new NetworkController(this.storage),
            new VolumeController(this.storage)
        ];

        for(const controller of controllers) {
            registerController(this.mockRouter, controller, (Pipe) => new Pipe(this.storage));
        }

        if(mockFixtures) {
            this.registerFixtures(mockFixtures);
        }
    }

    public get exec(): ExecControl {
        return this.execManager;
    }

    public get images(): ImagesControl {
        return this.imageManager;
    }

    public get containers(): ContainersControl {
        return this.containerManager;
    }

    public dial(options: DialOptions, callback?: RequestCallback): void {
        const {
            method,
            statusCodes = {},
            options: body,
            file,
            abortSignal
        } = options;

        if(this.version) {
            options.path = `/${this.version}${options.path}`;
        }

        (async (): Promise<void> => {
            if(file && typeof file !== "string" && "on" in file) {
                await new Promise<void>((resolve) => {
                    file.on("data", () => undefined);
                    file.on("close", resolve);
                    file.on("error", resolve);
                });
            }

            try {
                if(abortSignal?.aborted) {
                    throw createAbortError();
                }

                const res = await this.mockRouter.exec(
                    method as HttpMethod,
                    options.path,
                    body,
                    {abortSignal}
                );

                if(statusCodes[res.statusCode] !== true) {
                    const err = new ResponseException(
                        "(HTTP code " + res.statusCode + ") " +
                        (statusCodes[res.statusCode] || "unexpected") + " - " +
                        (res.body.message || res.body.error || res.body) + " ",
                        res.statusCode,
                        statusCodes[res.statusCode],
                        res.body
                    );

                    callback && callback(err, null);

                    return;
                }

                callback && callback(null, res.body);
            }
            catch(err) {
                callback && callback(err as Error, null)
            }
        })();
    }

    public registerFixtures(fixtures: Fixtures): void {
        this.storage.registerFixtures(fixtures);
    }

    public reset(): void {
        this.storage.reset();
        this.execManager.reset();
        this.containerLogs.reset();
        this.containerManager.reset();
    }
}
