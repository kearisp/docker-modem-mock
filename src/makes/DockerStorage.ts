import {IncomingMessage} from "http";
import {Fixtures} from "./Fixtures";
import {Container} from "../types/Container";
import {Image} from "../types/Image";
import {Port} from "../types/Port";
import {EndpointSettings} from "../types/EndpointSettings";
import {Network} from "../types/Network";
import {DockerVolume} from "../types/DockerVolume";
import {HttpException} from "../exceptions/HttpException";
import {generateId} from "../utils/generateId";
import {generateName} from "../utils/generateName";
import {Filters, matchLabels, matchPattern, normalizeFilters} from "../utils/filters";
import {formatReference, parseReference} from "../utils/imageReference";
import {isTrue} from "../utils/isTrue";
import {parseTime} from "../utils/parseTime";


export const ANONYMOUS_LABEL = "com.docker.volume.anonymous";

const CONTAINER_FILTERS = ["ancestor", "before", "exited", "id", "label", "name", "network", "since", "status", "volume"];

// Docker knows these ones too, but the mock doesn't support them
const UNSUPPORTED_CONTAINER_FILTERS = ["expose", "health", "is-task", "isolation", "publish"];

const CONTAINER_STATUSES = ["created", "running", "paused", "restarting", "removing", "exited", "dead"];

const IMAGE_FILTERS = ["before", "dangling", "label", "label!", "reference", "since", "until"];

const PRUNE_IMAGE_FILTERS = ["dangling", "label", "label!", "until"];

const NETWORK_FILTERS = ["dangling", "driver", "id", "label", "name", "scope", "type"];

// For both containers and networks
const PRUNE_FILTERS = ["label", "label!", "until"];

const PREDEFINED_NETWORKS = ["bridge", "host", "none"];

const BOOLEANS = ["true", "1", "false", "0"];

const validateFilterKeys = (filters: Filters, allowed: string[]): void => {
    for(const key of Object.keys(filters)) {
        if(!allowed.includes(key)) {
            throw new HttpException(400, `invalid filter '${key}'`);
        }
    }
};

const validateUntil = (values: string[]): void => {
    for(const value of values) {
        if(parseTime(value) === undefined) {
            throw new HttpException(
                400,
                "invalid value for 'until' filter: failed to parse value as time or duration: " +
                `invalid seconds "${value}": invalid syntax`
            );
        }
    }
};

const buildPruneMatcher = (options: unknown) => {
    const filters = normalizeFilters(options),
          {label = [], "label!": excludedLabel = [], until = []} = filters;

    validateFilterKeys(filters, PRUNE_FILTERS);
    validateUntil(until);

    return (created: Date, labels: {[key: string]: string} | null): boolean => {
        return until.every((value) => created.getTime() <= (parseTime(value) as number))
            && matchLabels(label, labels || {})
            && (excludedLabel.length === 0 || !matchLabels(excludedLabel, labels || {}));
    };
};

const getCreated = (image: Image): number => Date.parse(image.Created) || 0;

const isIdPrefix = (prefix: string, id: string): boolean => {
    return /^(sha256:)?[0-9a-f]+$/.test(prefix) && id.startsWith(`sha256:${prefix.replace(/^sha256:/, "")}`);
};

// "*" and "?" don't match a slash, and the tag may be omitted
const matchReference = (pattern: string, tag: string): boolean => {
    const regex = new RegExp(`^${
        pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, "[^/]*").replace(/\\\?/g, "[^/]")
    }$`);

    return regex.test(tag) || regex.test(parseReference(tag).repository);
};

export class DockerStorage {
    public containers: Container[] = [];
    public images: Image[] = [];
    public fixtures: Fixtures[] = [];
    public networks: Network[] = [];
    public volumes: DockerVolume[] = [];

    public constructor() {
        this.seedDefaultNetworks();
    }

    public listContainer(options: DockerService.ListContainerOptions = {}) {
        const filters = normalizeFilters(options.filters),
              limit = Number(options.limit ?? 0);

        if(!Number.isInteger(limit)) {
            throw new HttpException(400, `strconv.Atoi: parsing "${options.limit}": invalid syntax`);
        }

        this.validateContainerFilters(filters);

        // Like in Docker, both the limit and the status filter count the stopped containers too
        const all = isTrue(options.all) || limit > 0 || !!filters.status?.length;

        const getIndex = (idOrName: string): number => {
            const container = this.getContainer(idOrName);

            if(!container) {
                throw new HttpException(404, `No such container: ${idOrName}`);
            }

            return this.containers.indexOf(container);
        };

        const before = filters.before?.length ? getIndex(filters.before[0]) : Infinity,
              since = filters.since?.length ? getIndex(filters.since[0]) : -1;

        // The newest container goes first
        const containers = this.containers.filter((container, index) => {
            return (all || container.State.Running)
                && index < before
                && index > since
                && this.matchContainer(container, filters);
        }).reverse();

        return limit > 0 ? containers.slice(0, limit) : containers;
    }

    /** The containers that prune removes. */
    public getStoppedContainers(options: DockerService.PruneContainersOptions = {}): Container[] {
        const matches = buildPruneMatcher(options.filters);

        return this.containers.filter(({State, Created, Config}) => {
            return !State.Running && matches(Created, Config.Labels);
        });
    }

    protected validateContainerFilters(filters: Filters): void {
        for(const key of Object.keys(filters)) {
            if(UNSUPPORTED_CONTAINER_FILTERS.includes(key)) {
                throw new HttpException(501, `docker-modem-mock doesn't support the filter '${key}'`);
            }

            if(!CONTAINER_FILTERS.includes(key)) {
                throw new HttpException(400, `invalid filter '${key}'`);
            }
        }

        for(const status of filters.status || []) {
            if(!CONTAINER_STATUSES.includes(status)) {
                throw new HttpException(
                    400,
                    `invalid filter 'status=${status}': invalid value for state (${status}): ` +
                    `must be one of ${CONTAINER_STATUSES.join(", ")}`
                );
            }
        }

        for(const code of filters.exited || []) {
            if(!/^[+-]?\d+$/.test(code)) {
                throw new HttpException(400, `invalid filter 'exited=${code}': strconv.Atoi: parsing "${code}": invalid syntax`);
            }
        }
    }

    protected matchContainer(container: Container, filters: Filters): boolean {
        const matchAny = (key: string, matches: (value: string) => boolean): boolean => {
            return !filters[key]?.length || filters[key].some(matches);
        };

        return matchAny("id", (id) => container.Id.startsWith(id))
            && matchAny("name", (name) => matchPattern(name, container.Name) || matchPattern(name, `/${container.Name}`))
            && matchAny("status", (status) => container.State.Status === status)
            && matchAny("exited", (code) => {
                return container.State.Status === "exited" && container.State.ExitCode === parseInt(code);
            })
            && matchAny("network", (network) => {
                return Object.entries(container.NetworkSettings.Networks).some(([name, {NetworkID}]) => {
                    return name === network || NetworkID === network;
                });
            })
            && matchAny("volume", (volume) => {
                return container.Mounts.some(({Name, Destination}) => Name === volume || Destination === volume);
            })
            && matchAny("ancestor", (image) => this.isImageOf(container, image))
            && matchLabels(filters.label || [], container.Config.Labels);
    }

    protected isImageOf(container: Container, idOrTag: string): boolean {
        return this.getImage(idOrTag)?.Id === container.Image || isIdPrefix(idOrTag, container.Image);
    }

    /** Like Docker, looks for a full id first, then for a name, then for the beginning of an id. */
    public getContainer(idOrName: string): Container | undefined {
        const container = this.containers.find(({Id}) => Id === idOrName)
            ?? this.getContainerByName(idOrName);

        if(container || !idOrName) {
            return container;
        }

        const matches = this.containers.filter(({Id}) => Id.startsWith(idOrName));

        if(matches.length > 1) {
            throw new HttpException(400, `multiple IDs found with provided prefix: ${idOrName}`);
        }

        return matches[0];
    }

    public getContainerByName(name: string): Container | undefined {
        const normalizedName = name.replace(/^\//, "");

        return this.containers.find(({Name}) => Name === normalizedName);
    }

    /** Returns the name without the leading slash, or a generated one if it's empty. */
    public resolveContainerName(name?: string): string {
        if(!name) {
            return generateName((name) => !!this.getContainerByName(name));
        }

        const normalizedName = name.replace(/^\//, "");

        if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(normalizedName)) {
            throw new HttpException(400, `Invalid container name (${name}), only [a-zA-Z0-9][a-zA-Z0-9_.-] are allowed`);
        }

        const existing = this.getContainerByName(normalizedName);

        if(existing) {
            throw new HttpException(
                409,
                `Conflict. The container name "/${normalizedName}" is already in use by container "${existing.Id}". ` +
                "You have to remove (or rename) that container to be able to reuse that name."
            );
        }

        return normalizedName;
    }

    public addContainer(container: Container) {
        this.containers.push(container);
    }

    public allocateHostPort(type: string, taken: Port[]): number {
        let port = 32768;

        while(taken.some((p) => p.PublicPort === port && p.Type === type)) {
            port++;
        }

        return port;
    }

    /** Looks for a full id first, then for a name with a tag (`latest` by default) or a digest, then for the beginning of an id. */
    public getImage(idOrName: string): Image | undefined {
        const byId = this.images.find(({Id}) => Id === idOrName || Id === `sha256:${idOrName}`);

        if(byId) {
            return byId;
        }

        const name = formatReference(parseReference(idOrName)),
              byName = this.images.find(({RepoTags, RepoDigests = []}) => RepoTags.includes(name) || RepoDigests.includes(name));

        if(byName) {
            return byName;
        }

        const matches = this.images.filter(({Id}) => isIdPrefix(idOrName, Id));

        return matches.length === 1 ? matches[0] : undefined;
    }

    /** The same as `getImage`, but a missing image is an error. */
    public resolveImage(idOrName: string): Image {
        const image = this.getImage(idOrName);

        if(!image) {
            const name = idOrName.startsWith("sha256:") ? idOrName : formatReference(parseReference(idOrName));

            throw new HttpException(404, `No such image: ${name}`);
        }

        return image;
    }

    /** An image that already exists only gets the new tags. */
    public addImage(image: Image): void {
        let target = this.images.find(({Id}) => Id === image.Id);

        if(!target) {
            target = {...image, RepoTags: []};
            this.images.push(target);
        }

        for(const tag of image.RepoTags || []) {
            if(tag !== "<none>:<none>") {
                this.tagImage(target, tag);
            }
        }
    }

    /** A tag belongs to one image, so it's taken away from the previous one. */
    public tagImage(image: Image, tag: string): void {
        for(const other of this.images) {
            if(other !== image) {
                this.untagImage(other, tag);
            }
        }

        if(image.RepoTags.includes(tag)) {
            return;
        }

        image.RepoTags = [...image.RepoTags, tag];

        const {repository} = parseReference(tag),
              digests = image.RepoDigests || [];

        if(!digests.some((digest) => digest.startsWith(`${repository}@`))) {
            image.RepoDigests = [...digests, `${repository}@${digests[0]?.split("@")[1] ?? image.Id}`];
        }
    }

    public untagImage(image: Image, tag: string): void {
        if(!image.RepoTags.includes(tag)) {
            return;
        }

        const {repository} = parseReference(tag);

        image.RepoTags = image.RepoTags.filter((other) => other !== tag);

        if(!image.RepoTags.some((other) => parseReference(other).repository === repository)) {
            image.RepoDigests = image.RepoDigests?.filter((digest) => !digest.startsWith(`${repository}@`));
        }
    }

    public removeImage(image: Image): void {
        this.images = this.images.filter((other) => other !== image);
    }

    public getImageUsers(image: Image): Container[] {
        return this.containers.filter((container) => container.Image === image.Id);
    }

    public getImages(options: DockerService.ImagesOptions = {}): Image[] {
        const filters = normalizeFilters(options.filters);

        this.validateImageFilters(filters, IMAGE_FILTERS);

        const before = filters.before?.length ? getCreated(this.resolveImage(filters.before[0])) : Infinity,
              since = filters.since?.length ? getCreated(this.resolveImage(filters.since[0])) : -Infinity;

        // The newest image goes first
        return [...this.images].reverse().sort((a, b) => getCreated(b) - getCreated(a)).filter((image) => {
            return getCreated(image) < before
                && getCreated(image) > since
                && this.matchImage(image, filters);
        });
    }

    /** The images that prune removes: only the ones without tags, unless `dangling` is `false`. */
    public getUnusedImages(options: DockerService.PruneImagesOptions = {}): Image[] {
        const {dangling, ...filters} = normalizeFilters(options.filters);

        this.validateImageFilters({dangling: dangling || [], ...filters}, PRUNE_IMAGE_FILTERS);

        const onlyDangling = !dangling?.length || isTrue(dangling[0]);

        return this.images.filter((image) => {
            return this.getImageUsers(image).length === 0
                && (!onlyDangling || image.RepoTags.length === 0)
                && this.matchImage(image, filters);
        });
    }

    protected validateImageFilters(filters: Filters, allowed: string[]): void {
        validateFilterKeys(filters, allowed);

        if(filters.dangling?.some((value) => !BOOLEANS.includes(value))) {
            throw new HttpException(400, `invalid filter 'dangling=[${filters.dangling.join(" ")}]'`);
        }

        validateUntil(filters.until || []);
    }

    protected matchImage(image: Image, filters: Filters): boolean {
        const {
            reference = [],
            dangling = [],
            until = [],
            label = [],
            "label!": excludedLabel = []
        } = filters;

        const labels = image.Config.Labels || {};

        return (reference.length === 0 || reference.some((pattern) => image.RepoTags.some((tag) => matchReference(pattern, tag))))
            && (dangling.length === 0 || dangling.some((value) => isTrue(value) === (image.RepoTags.length === 0)))
            && until.every((value) => getCreated(image) <= (parseTime(value) as number))
            && matchLabels(label, labels)
            && (excludedLabel.length === 0 || !matchLabels(excludedLabel, labels));
    }

    /** Looks for a full id first, then for a name, then for the beginning of an id. */
    public getNetwork(idOrName: string): Network | undefined {
        const network = this.networks.find(({Id}) => Id === idOrName)
            ?? this.networks.find(({Name}) => Name === idOrName);

        if(network || !idOrName) {
            return network;
        }

        const matches = this.networks.filter(({Id}) => Id.startsWith(idOrName));

        if(matches.length > 1) {
            throw new HttpException(400, `network ${idOrName} is ambiguous (${matches.length} matches found based on ID prefix)`);
        }

        return matches[0];
    }

    public addNetwork(network: Network): void {
        this.networks.push(network);
    }

    public removeNetwork(network: Network): void {
        this.networks = this.networks.filter((other) => other !== network);
    }

    public isPredefinedNetwork({Name}: Network): boolean {
        return PREDEFINED_NETWORKS.includes(Name);
    }

    /** Like in Docker, a container takes part in its networks only while it's running. */
    public getNetworkUsers(network: Network): {container: Container; endpoint: EndpointSettings}[] {
        return this.containers.filter(({State}) => State.Running).flatMap((container) => {
            return Object.values(container.NetworkSettings.Networks)
                .filter(({NetworkID}) => NetworkID === network.Id)
                .map((endpoint) => ({container, endpoint}));
        });
    }

    public listNetworks(options: DockerService.ListNetworksOptions = {}): Network[] {
        const filters = normalizeFilters(options.filters);

        validateFilterKeys(filters, NETWORK_FILTERS);

        if(filters.dangling?.some((value) => !BOOLEANS.includes(value))) {
            throw new HttpException(
                400,
                "invalid value for filter 'dangling', must be \"true\" (or \"1\"), or \"false\" (or \"0\")"
            );
        }

        const type = filters.type?.find((value) => !["builtin", "custom"].includes(value));

        if(type !== undefined) {
            throw new HttpException(500, `invalid filter: 'type'='${type}'`);
        }

        const matchAny = (key: string, matches: (value: string) => boolean): boolean => {
            return !filters[key]?.length || filters[key].some(matches);
        };

        return this.networks.filter((network) => {
            const isPredefined = this.isPredefinedNetwork(network);

            return matchAny("id", (id) => matchPattern(id, network.Id))
                && matchAny("name", (name) => matchPattern(name, network.Name))
                && matchAny("driver", (driver) => network.Driver === driver)
                && matchAny("scope", (scope) => network.Scope === scope)
                && matchAny("type", (type) => (type === "builtin") === isPredefined)
                && matchAny("dangling", (value) => {
                    return isTrue(value) === (!isPredefined && this.getNetworkUsers(network).length === 0);
                })
                && matchLabels(filters.label || [], network.Labels);
        });
    }

    /** Removes the custom networks without running containers and returns their names. */
    public pruneNetworks(options: DockerService.PruneNetworksOptions = {}): string[] {
        const matches = buildPruneMatcher(options.filters);

        const networks = this.networks.filter((network) => {
            return !this.isPredefinedNetwork(network)
                && this.getNetworkUsers(network).length === 0
                && matches(network.Created, network.Labels);
        });

        for(const network of networks) {
            this.removeNetwork(network);
        }

        return networks.map(({Name}) => Name);
    }

    public getVolume(name: string) {
        return this.volumes.find((volume) => {
            return volume.Name === name;
        });
    }

    public getVolumeUsers(name: string): Container[] {
        return this.containers.filter((container) => {
            return container.Mounts.some((mount) => {
                return mount.Type === "volume" && mount.Name === name;
            });
        });
    }

    public isAnonymousVolume(volume: DockerVolume): boolean {
        return ANONYMOUS_LABEL in volume.Labels;
    }

    // Checks the same things as the local volume driver does before it creates a volume
    public validateVolume(options: DockerService.CreateVolumeOptions): void {
        const {
            Name: name,
            Driver: driver = "local",
            DriverOpts: driverOpts
        } = options;

        if(driver !== "local") {
            throw new HttpException(404, `create ${name}: error looking up volume plugin ${driver}: plugin "${driver}" not found`);
        }

        if(!name) {
            return;
        }

        if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) {
            throw new HttpException(400, `create ${name}: "${name}" includes invalid characters for a local volume name, only "[a-zA-Z0-9][a-zA-Z0-9_.-]" are allowed. If you intended to pass a host directory, use absolute path`);
        }

        if(name.length < 2) {
            throw new HttpException(400, `create ${name}: volume name is too short, names should be at least two alphanumeric characters`);
        }

        if(driverOpts && Object.keys(driverOpts).length > 0 && !driverOpts.device) {
            throw new HttpException(400, `create ${name}: missing required option: "device"`);
        }
    }

    // Like Docker, creating a volume that already exists returns the existing one untouched
    public createVolume(options: DockerService.CreateVolumeOptions): DockerVolume {
        this.validateVolume(options);

        const {
            Name: name,
            Driver: driver = "local",
            DriverOpts: driverOpts,
            Labels: labels = {}
        } = options;

        const existing = name ? this.getVolume(name) : undefined;

        if(existing) {
            return existing;
        }

        const volumeName = name || generateId();

        const volume: DockerVolume = {
            Name: volumeName,
            Driver: driver,
            Mountpoint: `/var/lib/docker/volumes/${volumeName}/_data`,
            CreatedAt: new Date(),
            Scope: "local",
            Labels: name
                ? {...labels}
                : {[ANONYMOUS_LABEL]: "", ...labels},
            Options: driverOpts && Object.keys(driverOpts).length > 0
                ? {...driverOpts}
                : null
        };

        this.volumes.push(volume);

        return volume;
    }

    public removeVolume(name: string): void {
        this.volumes = this.volumes.filter((volume) => {
            return volume.Name !== name;
        });
    }

    public listVolumes(options: DockerService.ListVolumesOptions = {}): DockerVolume[] {
        const filters = normalizeFilters(options.filters);

        for(const key of Object.keys(filters)) {
            if(!["name", "driver", "label", "dangling"].includes(key)) {
                throw new HttpException(400, `invalid filter '${key}'`);
            }
        }

        return this.volumes.filter((volume) => {
            return this.matchVolume(volume, filters);
        });
    }

    public pruneVolumes(options: DockerService.PruneVolumesOptions = {}): string[] {
        const filters = normalizeFilters(options.filters);
        const all = (filters.all || []).includes("true");

        const deleted = this.volumes.filter((volume) => {
            if(!all && !this.isAnonymousVolume(volume)) {
                return false;
            }

            if(this.getVolumeUsers(volume.Name).length > 0) {
                return false;
            }

            return this.matchVolume(volume, {label: filters.label || []});
        });

        for(const volume of deleted) {
            this.removeVolume(volume.Name);
        }

        return deleted.map((volume) => volume.Name);
    }

    protected matchVolume(volume: DockerVolume, filters: Record<string, string[]>): boolean {
        const {
            name: names = [],
            driver: drivers = [],
            label: labels = [],
            dangling = []
        } = filters;

        if(names.length > 0 && !names.some((pattern) => matchPattern(pattern, volume.Name))) {
            return false;
        }

        if(drivers.length > 0 && !drivers.some((pattern) => matchPattern(pattern, volume.Driver))) {
            return false;
        }

        if(!matchLabels(labels, volume.Labels)) {
            return false;
        }

        if(dangling.length > 0) {
            const isDangling = this.getVolumeUsers(volume.Name).length === 0;

            if(!dangling.some((value) => (value === "true" || value === "1") === isDangling)) {
                return false;
            }
        }

        return true;
    }

    protected seedDefaultNetworks(): void {
        for(const name of PREDEFINED_NETWORKS) {
            this.networks.push({
                Id: generateId(),
                Name: name,
                Driver: name === "none" ? "null" : name,
                Scope: "local",
                Created: new Date(),
                Internal: false,
                Attachable: false,
                Ingress: false,
                EnableIPv4: true,
                EnableIPv6: false,
                IPAM: {
                    Driver: "default",
                    Config: [],
                    Options: null
                },
                Options: {},
                Labels: {}
            });
        }
    }

    protected chunkedResponse(chunks: string[]): IncomingMessage {
        const socket = {
            end: () => {}
        } as any;

        const response = new IncomingMessage(socket);

        response.statusCode = 200;
        response.statusMessage = "OK";
        response.headers = {
            "content-type": "application/json"
        };

        // let index = 0;

        // const tick = () => {
        //     if(chunks[index]) {
        //         response.push(Buffer.from(chunks[index]));
        //         index++;
        //         response.emit("readable");
        //
        //         process.nextTick(tick);
        //     }
        //     else {
        //         response.push(null);
        //     }
        // };
        //
        // process.nextTick(tick);

        for(const chunk of chunks) {
            response.push(Buffer.from(chunk));
        }

        response.push(null);

        response.emit("readable");

        return response;
    }

    public registerFixtures(fixtures: Fixtures): void {
        this.fixtures.push(fixtures);
    }

    public reset(): void {
        this.containers = [];
        this.images = [];
        this.fixtures = [];
        this.networks = [];
        this.volumes = [];

        this.seedDefaultNetworks();
    }
}

export namespace DockerService {
    export type CreateVolumeOptions = {
        Name?: string;
        Driver?: string;
        DriverOpts?: {
            [key: string]: string;
        };
        Labels?: {
            [key: string]: string;
        };
    };

    export type ListVolumesOptions = {
        filters?: unknown;
    };

    export type PruneVolumesOptions = {
        filters?: unknown;
    };

    export type ListContainerOptions = {
        all?: boolean | string | number;
        limit?: string | number;
        filters?: unknown;
    };

    export type PruneContainersOptions = {
        filters?: unknown;
    };

    export type ImagesOptions = {
        all?: boolean;
        digests?: boolean;
        manifests?: boolean;
        "shared-size"?: boolean;
        filters?: unknown;
    };

    export type PruneImagesOptions = {
        filters?: unknown;
    };

    export type ListNetworksOptions = {
        filters?: unknown;
    };

    export type PruneNetworksOptions = {
        filters?: unknown;
    };
}
