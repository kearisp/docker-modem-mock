import {Controller, Get, Post, Delete, Param, Body, Query, Res, NetworkPipe} from "../http";
import {Response} from "../router";
import {HttpException} from "../exceptions/HttpException";
import {DockerService, DockerStorage} from "../makes/DockerStorage";
import {Container} from "../types/Container";
import {EndpointSettings} from "../types/EndpointSettings";
import {Network} from "../types/Network";
import {buildEndpoint} from "../utils/buildEndpoint";
import {clone} from "../utils/clone";
import {generateId} from "../utils/generateId";
import {isTrue} from "../utils/isTrue";


type CreateNetworkBody = Partial<Omit<Network, "Id" | "Scope" | "Created">>;

type ConnectBody = {
    Container?: string;
    EndpointConfig?: Partial<EndpointSettings> | null;
};

type DisconnectBody = {
    Container?: string;
    Force?: boolean;
};

@Controller("/networks")
export class NetworkController {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    protected toListItem(network: Network) {
        return clone({
            Name: network.Name,
            Id: network.Id,
            Created: network.Created.toISOString(),
            Scope: network.Scope,
            Driver: network.Driver,
            EnableIPv4: network.EnableIPv4,
            EnableIPv6: network.EnableIPv6,
            IPAM: network.IPAM,
            Internal: network.Internal,
            Attachable: network.Attachable,
            Ingress: network.Ingress,
            ConfigFrom: {
                Network: ""
            },
            ConfigOnly: false,
            Options: network.Options,
            Labels: network.Labels
        });
    }

    @Get()
    public list(@Query() query: DockerService.ListNetworksOptions) {
        return this.storage.listNetworks(query).map((network) => this.toListItem(network));
    }

    @Post("create")
    public create(@Body() body: CreateNetworkBody, @Res() res: Response) {
        const {
            Name: name,
            Driver,
            Internal = false,
            Attachable = false,
            Ingress = false,
            EnableIPv4 = true,
            EnableIPv6 = false,
            IPAM,
            Options,
            Labels
        } = body || {};

        if(!name) {
            throw new HttpException(400, "invalid name: name is empty");
        }

        if(["bridge", "host", "none", "default"].includes(name)) {
            // The space at the end is Docker's
            throw new HttpException(403, `operation is not permitted on predefined ${name} network `);
        }

        if(this.storage.networks.some(({Name}) => Name === name)) {
            throw new HttpException(409, `network with name ${name} already exists`);
        }

        const network: Network = {
            Id: generateId(),
            Name: name,
            Driver: Driver || "bridge",
            Scope: "local",
            Created: new Date(),
            Internal,
            Attachable,
            Ingress,
            EnableIPv4,
            EnableIPv6,
            IPAM: clone(IPAM || {
                Driver: "default",
                Config: [],
                Options: null
            }),
            Options: {...Options},
            Labels: {...Labels}
        };

        this.storage.addNetwork(network);

        res.status(201);

        return {
            Id: network.Id,
            Warning: ""
        };
    }

    @Post("prune")
    public prune(@Query() query: DockerService.PruneNetworksOptions) {
        const names = this.storage.pruneNetworks(query);

        return {
            NetworksDeleted: names.length > 0 ? names : null
        };
    }

    @Get(":id")
    public inspect(@Param("id", NetworkPipe) network: Network) {
        return {
            ...this.toListItem(network),
            Containers: Object.fromEntries(
                this.storage.getNetworkUsers(network).map(({container, endpoint}) => [
                    container.Id,
                    {
                        Name: container.Name,
                        EndpointID: endpoint.EndpointID,
                        MacAddress: endpoint.MacAddress,
                        IPv4Address: endpoint.IPAddress,
                        IPv6Address: endpoint.GlobalIPv6Address
                    }
                ])
            )
        };
    }

    @Delete(":id")
    public remove(@Param("id", NetworkPipe) network: Network, @Res() res: Response): void {
        if(this.storage.isPredefinedNetwork(network)) {
            throw new HttpException(403, `${network.Name} is a pre-defined network and cannot be removed`);
        }

        const users = this.storage.getNetworkUsers(network).map(({container, endpoint}) => {
            return `name:"${container.Name}" id:"${endpoint.EndpointID.slice(0, 12)}"`;
        });

        if(users.length > 0) {
            throw new HttpException(
                403,
                `error while removing network: network ${network.Name} has active endpoints (${users.join(", ")})`
            );
        }

        this.storage.removeNetwork(network);

        res.status(204);
    }

    @Post(":id/connect")
    public connect(@Param("id", NetworkPipe) network: Network, @Body() body: ConnectBody) {
        const container = this.getContainer(body?.Container),
              endpoints = container.NetworkSettings.Networks,
              {NetworkMode: mode} = container.HostConfig;

        if(mode === "host" || mode.startsWith("container:")) {
            throw new HttpException(
                400,
                "container sharing network namespace with another container or host cannot be connected to any other network"
            );
        }

        if(network.Name === "host") {
            throw new HttpException(
                400,
                "cannot connect container to host network - container must be created in host network mode"
            );
        }

        if(Object.keys(endpoints).some((name) => name !== network.Name && [name, network.Name].includes("none"))) {
            throw new HttpException(
                400,
                "container cannot be connected to multiple networks with one of the networks in private (none) mode"
            );
        }

        if(body.EndpointConfig?.Aliases?.length && this.storage.isPredefinedNetwork(network)) {
            throw new HttpException(
                400,
                "invalid endpoint settings:\nnetwork-scoped aliases are only supported for user-defined networks"
            );
        }

        if(endpoints[network.Name]) {
            if(container.State.Running) {
                throw new HttpException(
                    403,
                    `endpoint with name ${container.Name} already exists in network ${network.Name}`
                );
            }

            // A container that isn't running keeps its first settings
            return "";
        }

        endpoints[network.Name] = buildEndpoint(network, body.EndpointConfig);

        return "";
    }

    @Post(":id/disconnect")
    public disconnect(@Param("id") id: string, @Body() body: DisconnectBody) {
        const network = this.storage.getNetwork(id);

        if(isTrue(body?.Force) && body.Container && !this.storage.getContainer(body.Container)) {
            throw new HttpException(404, `${network ? "endpoint" : "network"} ${network ? body.Container : id} not found`);
        }

        const container = this.getContainer(body?.Container),
              endpoints = container.NetworkSettings.Networks,
              isRunning = container.State.Running,
              name = network?.Name ?? id;

        // A container that isn't running can leave a network that doesn't exist anymore
        if(!network && isRunning) {
            throw new HttpException(404, `network ${id} not found`);
        }

        if(isRunning && name === "host" && container.HostConfig.NetworkMode === "host") {
            throw new HttpException(
                400,
                "cannot disconnect container from host network - container was created in host network mode"
            );
        }

        if(!endpoints[name]) {
            throw new HttpException(
                500,
                `container ${container.Id} is not connected to ${isRunning ? "" : "the "}network ${name}`
            );
        }

        delete endpoints[name];

        return "";
    }

    protected getContainer(idOrName: string = ""): Container {
        if(!idOrName) {
            throw new HttpException(400, "invalid name or ID supplied: \"\"");
        }

        const container = this.storage.getContainer(idOrName);

        if(!container) {
            throw new HttpException(404, `No such container: ${idOrName}`);
        }

        return container;
    }
}
