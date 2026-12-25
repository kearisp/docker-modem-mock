import {hostname} from "os";
import {
    Controller,
    Get,
    Post,
    Delete,
    Param,
    Body,
    Query,
    Req,
    Res,
    ContainerPipe
} from "../http";
import {Request, Response} from "../router";
import {HttpException} from "../exceptions/HttpException";
import {ContainerLogs} from "../makes/ContainerLogs";
import {ContainerManager} from "../makes/ContainerManager";
import {DockerService, DockerStorage} from "../makes/DockerStorage";
import {ExecManager} from "../makes/ExecManager";
import {buildEndpoint} from "../utils/buildEndpoint";
import {generateId} from "../utils/generateId";
import {Container, PortBindings} from "../types/Container";
import {buildPorts, hostIps, parsePortKey} from "../utils/ports";
import {buildContainerConfig, formatCommand, getCommand, validateCommand} from "../utils/containerConfig";
import {buildHostConfig} from "../utils/hostConfig";
import {humanDuration} from "../utils/humanDuration";
import {clone} from "../utils/clone";
import {ContainerStatus} from "../types/ContainerStatus";
import {isTrue} from "../utils/isTrue";
import {resolveMounts} from "../utils/mounts";
import {parseSignal} from "../utils/parseSignal";


// Any other signal leaves the container running: the main process of a container ignores what it doesn't handle
const SIGNAL_EXIT_CODES: {[signal: string]: number | undefined} = {
    SIGKILL: 137,
    SIGTERM: 0,
    SIGINT: 130
};

@Controller("/containers")
export class ContainerController {
    public constructor(
        protected readonly storage: DockerStorage,
        protected readonly containers: ContainerManager,
        protected readonly containerLogs: ContainerLogs,
        protected readonly exec: ExecManager
    ) {}

    protected getStatus(container: Container): string {
        const {Running, Paused, StartedAt, FinishedAt, ExitCode} = container.State,
              since = (date: Date): string => humanDuration(Date.now() - date.getTime());

        if(Running && StartedAt) {
            return `Up ${since(StartedAt)}${Paused ? " (Paused)" : ""}`;
        }

        return FinishedAt
            ? `Exited (${ExitCode}) ${since(FinishedAt)} ago`
            : "Created";
    }

    protected getPortsMap(container: Container) {
        if(!container.State.Running) {
            return {};
        }

        const map: {[port: string]: {HostIp: string; HostPort: string}[] | null} = {};

        for(const key of Object.keys(container.Config.ExposedPorts)) {
            const bindings = container.HostConfig.PortBindings[key];

            map[key] = bindings && bindings.length > 0
                ? bindings.flatMap(({HostIp, HostPort}) => hostIps(HostIp).map((ip) => ({HostIp: ip, HostPort})))
                : null;
        }

        return map;
    }

    /**
     * Allocates free host ports for empty `HostPort` bindings and verifies that none of the host ports
     * is already taken by a running container. Like Docker, the conflict is reported on start, not on create.
     */
    protected bindPorts(container: Container): void {
        const taken = this.storage.containers
            .filter((other) => other !== container && other.State.Running)
            .flatMap((other) => other.Ports.filter((p) => p.PublicPort !== undefined));

        const bindings = Object.entries(container.HostConfig.PortBindings).flatMap(([key, list]) => {
            return list.map((binding) => ({key, binding}));
        });

        const allocated: {key: string; binding: PortBindings[string][number]; hostPort: string}[] = [];

        for(const {key, binding} of bindings) {
            const {type} = parsePortKey(key);
            const ip = binding.HostIp || "0.0.0.0";
            let hostPort = binding.HostPort;

            if(!hostPort) {
                hostPort = `${this.storage.allocateHostPort(type, taken.concat(allocated.map(a => ({
                    IP: a.binding.HostIp || "0.0.0.0",
                    PrivatePort: 0,
                    PublicPort: parseInt(a.hostPort),
                    Type: parsePortKey(a.key).type
                }))))}`;
            }

            const conflict = taken.some((p) => {
                return p.PublicPort === parseInt(hostPort)
                    && p.Type === type
                    && (p.IP === ip || p.IP === "0.0.0.0" || ip === "0.0.0.0");
            }) || allocated.some((a) => {
                const aIp = a.binding.HostIp || "0.0.0.0";

                return a.hostPort === hostPort
                    && parsePortKey(a.key).type === type
                    && (aIp === ip || aIp === "0.0.0.0" || ip === "0.0.0.0");
            });

            if(conflict) {
                throw new HttpException(
                    500,
                    `driver failed programming external connectivity on endpoint ${container.Name} (${container.Id}): ` +
                    `Bind for ${ip}:${hostPort} failed: port is already allocated`
                );
            }

            allocated.push({key, binding, hostPort});
        }

        for(const {binding, hostPort} of allocated) {
            binding.HostPort = hostPort;
        }

        container.Ports = buildPorts(Object.keys(container.Config.ExposedPorts), container.HostConfig.PortBindings);
    }

    /** The networks may have been removed, or created again with the same names, since the last run. */
    protected joinNetworks(container: Container): void {
        const endpoints = Object.entries(container.NetworkSettings.Networks).map(([name, endpoint]) => {
            const network = this.storage.getNetwork(name);

            if(!network) {
                const message = `failed to set up container networking: network ${name} not found`;

                Object.assign(container.State, {ExitCode: 128, Error: message});

                throw new HttpException(404, message);
            }

            return {endpoint, network};
        });

        for(const {endpoint, network} of endpoints) {
            endpoint.NetworkID = network.Id;
        }
    }

    protected async run(container: Container): Promise<void> {
        try {
            this.joinNetworks(container);
            this.bindPorts(container);

            await this.containers.start(container);
        }
        catch(err) {
            if(!container.State.Running) {
                this.containerLogs.end(container);
            }

            // Docker doesn't keep a container with AutoRemove when it fails to start
            if(container.HostConfig.AutoRemove && !container.State.Running) {
                this.containers.remove(container, {volumes: true});
            }

            throw err;
        }
    }

    @Get("json")
    public list(@Query() query: DockerService.ListContainerOptions) {
        return this.storage.listContainer(query).map((container) => {
            return {
                Id: container.Id,
                Names: [`/${container.Name}`],
                // Docker shows the id when the name doesn't belong to the image of the container anymore
                Image: this.storage.getImage(container.Config.Image)?.Id === container.Image
                    ? container.Config.Image
                    : container.Image,
                ImageID: container.Image,
                Command: formatCommand(container.Config),
                Created: Math.floor(container.Created.getTime() / 1000),
                State: container.State.Status,
                Status: this.getStatus(container),
                Ports: container.State.Running ? container.Ports : [],
                Labels: container.Config.Labels || {},
                NetworkSettings: {
                    Networks: container.NetworkSettings.Networks
                }
            };
        });
    }

    @Post("create")
    public create(
        @Body() body: any,
        @Res() res: Response
    ) {
        const {
            Image: imageName,
            ExposedPorts = {},
            Volumes: volumes = null,
            HostConfig: {
                NetworkMode,
                PortBindings = {},
                Binds = null,
                Mounts = null
            } = {},
            NetworkingConfig: {
                EndpointsConfig = {}
            } = {}
        } = body;

        validateCommand(body);

        if(isTrue(body.HostConfig?.AutoRemove) && !["", "no"].includes(body.HostConfig.RestartPolicy?.Name || "")) {
            throw new HttpException(400, "can't create 'AutoRemove' container with restart policy");
        }

        const image = this.storage.resolveImage(`${imageName}`);

        const name = this.storage.resolveContainerName(body.name);

        // Resolve which network names the container references: the (implicit or explicit) NetworkMode
        // plus every key of NetworkingConfig.EndpointsConfig. "container:<id>" shares another container's
        // network namespace and isn't a network resource, so it's excluded from resolution/validation.
        const resolvedNetworkMode = NetworkMode && NetworkMode !== "default"
            ? NetworkMode
            : "bridge";

        const networkNames = new Set<string>(Object.keys(EndpointsConfig));

        if(!resolvedNetworkMode.startsWith("container:")) {
            networkNames.add(resolvedNetworkMode);
        }

        const networks: Container["NetworkSettings"]["Networks"] = {};

        for(const idOrName of networkNames) {
            const network = this.storage.getNetwork(idOrName);

            if(!network) {
                throw new HttpException(404, `network ${idOrName} not found`);
            }

            // The same network may be mentioned twice: by its name and by its id
            if(!networks[network.Name] || EndpointsConfig[idOrName]) {
                networks[network.Name] = buildEndpoint(network, EndpointsConfig[idOrName]);
            }
        }

        const portBindings: PortBindings = {};

        for(const [key, bindings] of Object.entries<any[] | null>(PortBindings)) {
            portBindings[key] = (bindings || []).map((binding) => ({
                HostIp: binding.HostIp || "",
                HostPort: binding.HostPort || ""
            }));
        }

        const exposedPorts: Container["Config"]["ExposedPorts"] = {
            ...image.Config.ExposedPorts || {},
            ...ExposedPorts
        };

        for(const key of Object.keys(portBindings)) {
            exposedPorts[key] = {};
        }

        const imageVolumes = {
            ...image.Config.Volumes || {},
            ...volumes || {}
        };

        const id = generateId();

        const hostConfig: Container["HostConfig"] = {
            ...buildHostConfig(body.HostConfig),
            ConsoleSize: body.HostConfig?.ConsoleSize || [0, 0],
            NetworkMode: resolvedNetworkMode,
            PortBindings: portBindings,
            Binds
        };

        const config = buildContainerConfig(body, image, {
            Hostname: resolvedNetworkMode === "host" ? hostname() : id.slice(0, 12),
            Image: imageName,
            ExposedPorts: exposedPorts,
            Volumes: Object.keys(imageVolumes).length > 0 ? imageVolumes : null
        });

        if(!getCommand(config)[0]) {
            throw new HttpException(400, "no command specified");
        }

        // Creates the volumes that don't exist yet, so it goes last: nothing is created if the request fails
        const mounts = resolveMounts(this.storage, {
            binds: Binds,
            mounts: Mounts,
            volumes: imageVolumes
        });

        const container: Container = {
            Id: id,
            Name: name,
            Image: image.Id,
            State: {
                Running: false,
                Paused: false,
                Dead: false,
                Status: ContainerStatus.CREATED,
                Error: "",
                ExitCode: 0
            },
            HostConfig: hostConfig,
            Mounts: mounts,
            NetworkSettings: {
                Networks: networks
            },
            Ports: buildPorts(Object.keys(exposedPorts), portBindings),
            Config: config,
            Created: new Date(),
            Params: {...body}
        };

        this.storage.addContainer(container);

        res.status(201);

        return {
            Id: container.Id
        };
    }

    @Post("prune")
    public prune(@Query() query: DockerService.PruneContainersOptions) {
        const containers = this.storage.getStoppedContainers(query);

        // The anonymous volumes stay, like in Docker
        for(const container of containers) {
            this.containers.remove(container);
        }

        return {
            ContainersDeleted: containers.length > 0 ? containers.map(({Id}) => Id) : null,
            SpaceReclaimed: 0
        };
    }

    @Get(":id/json")
    public inspect(@Param("id", ContainerPipe) container: Container) {
        const [path, args] = getCommand(container.Config);

        return {
            Id: container.Id,
            Name: `/${container.Name}`,
            Created: container.Created.toISOString(),
            Path: path,
            Args: args,
            State: {
                Status: container.State.Status,
                Running: container.State.Running,
                Paused: container.State.Paused,
                Restarting: false,
                OOMKilled: false,
                Dead: false,
                Pid: 0,
                ExitCode: container.State.ExitCode,
                Error: container.State.Error,
                StartedAt: container.State.StartedAt ? container.State.StartedAt.toISOString() : "0001-01-01T00:00:00Z",
                FinishedAt: container.State.FinishedAt ? container.State.FinishedAt.toISOString() : "0001-01-01T00:00:00Z"
            },
            Image: container.Image,
            ResolvConfPath: "",
            HostnamePath: "",
            HostsPath: "",
            LogPath: "",
            RestartCount: 0,
            Driver: "overlayfs",
            Platform: "linux",
            MountLabel: "",
            ProcessLabel: "",
            AppArmorProfile: "",
            ExecIDs: this.exec.getRunningIds(container),
            HostConfig: clone(container.HostConfig),
            GraphDriver: {
                Data: null,
                Name: "overlayfs"
            },
            Mounts: container.Mounts,
            Config: clone(container.Config),
            NetworkSettings: {
                Bridge: "",
                SandboxID: "",
                SandboxKey: "",
                Ports: this.getPortsMap(container),
                HairpinMode: false,
                LinkLocalIPv6Address: "",
                LinkLocalIPv6PrefixLen: 0,
                SecondaryIPAddresses: null,
                SecondaryIPv6Addresses: null,
                EndpointID: "",
                Gateway: "",
                GlobalIPv6Address: "",
                GlobalIPv6PrefixLen: 0,
                IPAddress: "",
                IPPrefixLen: 0,
                IPv6Gateway: "",
                MacAddress: "",
                Networks: Object.fromEntries(
                    Object.entries(container.NetworkSettings.Networks).map(([name, endpoint]) => [
                        name,
                        {
                            IPAMConfig: null,
                            Links: null,
                            Aliases: endpoint.Aliases,
                            MacAddress: endpoint.MacAddress,
                            DriverOpts: endpoint.DriverOpts,
                            GwPriority: 0,
                            NetworkID: endpoint.NetworkID,
                            EndpointID: endpoint.EndpointID,
                            Gateway: endpoint.Gateway,
                            IPAddress: endpoint.IPAddress,
                            IPPrefixLen: endpoint.IPPrefixLen,
                            IPv6Gateway: endpoint.IPv6Gateway,
                            GlobalIPv6Address: endpoint.GlobalIPv6Address,
                            GlobalIPv6PrefixLen: endpoint.GlobalIPv6PrefixLen,
                            DNSNames: null
                        }
                    ])
                )
            }
        };
    }

    @Post(":id/start")
    public async start(
        @Param("id", ContainerPipe)
        container: Container,
        @Res() res: Response
    ): Promise<void> {
        if(container.State.Paused) {
            throw new HttpException(409, "cannot start a paused container, try unpause instead");
        }

        if(container.State.Running) {
            throw new HttpException(304, "container already started");
        }

        await this.run(container);

        res.status(204);
    }

    @Post(":id/stop")
    public stop(@Param("id", ContainerPipe) container: Container, @Res() res: Response) {
        if(!container.State.Running) {
            throw new HttpException(304, "container already stopped");
        }

        this.containers.finish(container, 0);

        res.status(204);
    }

    @Post(":id/resize")
    public resize(@Param("id", ContainerPipe) container: Container, @Query() query: {h: string; w: string}) {
        const h = parseInt(query.h);
        const w = parseInt(query.w);

        container.HostConfig.ConsoleSize = [h, w];
    }

    @Post(":id/kill")
    public kill(
        @Param("id", ContainerPipe) container: Container,
        @Query() query: {signal?: string | number},
        @Res() res: Response
    ) {
        const signal = parseSignal(query?.signal || "SIGKILL");

        if(!signal) {
            throw new HttpException(400, `cannot kill container: ${container.Id}: invalid signal: ${query.signal}`);
        }

        if(!container.State.Running) {
            throw new HttpException(
                409,
                `cannot kill container: ${container.Id}: container ${container.Id} is not running`
            );
        }

        const exitCode = SIGNAL_EXIT_CODES[signal];

        if(exitCode !== undefined) {
            this.containers.finish(container, exitCode);
        }

        res.status(204);
    }

    @Post(":id/restart")
    public async restart(@Param("id", ContainerPipe) container: Container, @Res() res: Response): Promise<void> {
        this.containers.finish(container, 0, {keep: true});

        await this.run(container);

        res.status(204);
    }

    @Post(":id/wait")
    public async wait(
        @Param("id") id: string,
        @Query() query: {condition?: string},
        @Req() req: Request
    ) {
        const container = this.storage.getContainer(id);

        const exitCode = container
            ? await this.containers.wait(container, query?.condition || undefined, req.options.abortSignal)
            : this.containers.getRemovedExitCode(id);

        if(exitCode === undefined) {
            throw new HttpException(404, `No such container: ${id}`);
        }

        // The attached streams deliver the last output first, so it's complete when `docker.run()` is over
        await new Promise((resolve) => setImmediate(resolve));

        return {
            StatusCode: exitCode
        };
    }

    @Post(":id/attach")
    public attach(
        @Param("id", ContainerPipe) container: Container,
        @Query() query: ContainerLogs.AttachOptions,
        @Req() req: Request
    ) {
        return this.containerLogs.attach(container, query, req.options.abortSignal);
    }

    @Get(":id/logs")
    public logs(
        @Param("id", ContainerPipe) container: Container,
        @Query() query: ContainerLogs.Options,
        @Req() req: Request
    ) {
        return this.containerLogs.read(container, query, req.options.abortSignal);
    }

    @Post(":id/exec")
    public createExec(@Param("id", ContainerPipe) container: Container, @Body() body: any, @Res() res: Response) {
        const id = this.exec.create(container, body);

        res.status(201);

        return {
            Id: id
        };
    }

    @Post(":id/rename")
    public rename(@Param("id", ContainerPipe) container: Container, @Query() query: {name?: string}, @Res() res: Response) {
        if(!query?.name) {
            throw new HttpException(400, "Neither old nor new names may be empty");
        }

        if(this.storage.getContainerByName(query.name) === container) {
            throw new HttpException(400, "Renaming a container with the same name as its current name");
        }

        let name: string;

        try {
            name = this.storage.resolveContainerName(`/${query.name.replace(/^\//, "")}`);
        }
        catch(err) {
            throw err instanceof HttpException
                ? new HttpException(err.status, `Error when allocating new name: ${err.message}`)
                : err;
        }

        this.exec.renameContainer(container, name);
        container.Name = name;

        res.status(204);
    }

    @Post(":id/pause")
    public pause(@Param("id", ContainerPipe) container: Container, @Res() res: Response) {
        if(!container.State.Running) {
            throw new HttpException(409, `container ${container.Id} is not running`);
        }

        if(container.State.Paused) {
            throw new HttpException(409, `container ${container.Id} is already paused`);
        }

        container.State.Status = ContainerStatus.PAUSED;
        container.State.Paused = true;

        res.status(204);
    }

    @Post(":id/unpause")
    public unpause(@Param("id", ContainerPipe) container: Container, @Res() res: Response) {
        if(!container.State.Paused) {
            throw new HttpException(500, `Container ${container.Id} is not paused`);
        }

        container.State.Status = ContainerStatus.RUNNING;
        container.State.Paused = false;

        res.status(204);
    }

    @Delete(":id")
    public remove(@Param("id", ContainerPipe) container: Container, @Query() query: {v?: boolean | string; force?: boolean | string} = {}) {
        if(container.State.Running && !isTrue(query?.force)) {
            throw new HttpException(409, `cannot remove container "${container.Name}": ` + (
                container.State.Paused
                    ? "container is paused and must be unpaused first"
                    : "container is running: stop the container before removing or force remove"
            ));
        }

        this.containers.remove(container, {volumes: isTrue(query?.v)});
    }
}
