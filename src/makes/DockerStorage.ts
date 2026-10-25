import {IncomingMessage} from "http";
import {Fixtures} from "./Fixtures";
import {Container} from "../types/Container";
import {Image} from "../types/Image";
import {Port} from "../types/Port";
import {Network} from "../types/Network";
import {DockerVolume} from "../types/DockerVolume";
import {HttpException} from "../exceptions/HttpException";
import {generateId} from "../utils/generateId";


export const ANONYMOUS_LABEL = "com.docker.volume.anonymous";

// Filters come either as an object of arrays or as a JSON string
const normalizeFilters = (filters: unknown): Record<string, string[]> => {
    const source = typeof filters === "string"
        ? JSON.parse(filters)
        : filters || {};

    return Object.fromEntries(
        Object.entries<unknown>(source).map(([key, value]) => [
            key,
            (Array.isArray(value) ? value : Object.keys(value as object)).map(String)
        ])
    );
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
        const {
            all,
            filters: {
                name: nameFilters,
                status: statusFilters,
                label: labels
            } = {}
        } = options;

        return this.containers.filter((container) => {
            if(nameFilters) {
                const normalizedName = container.Name.startsWith("/")
                    ? container.Name.substring(1)
                    : container.Name;

                if(!nameFilters.includes(normalizedName)) {
                    return false;
                }
            }

            if(statusFilters && !statusFilters.includes(container.State.Status)) {
                return false;
            }

            if(labels) {
                const hasLabel = labels.reduce((res, label) => {
                    if(!res) {
                        return res;
                    }

                    const [key, value] = label.split("=");

                    if(!container.Config.Labels[key]) {
                        return false;
                    }

                    if(value && container.Config.Labels[key] !== value) {
                        return false;
                    }

                    return res;
                }, true);

                if(!hasLabel) {
                    return false;
                }
            }

            if(all) {
                return true;
            }

            return container.State.Running;
        });
    }

    public getContainer(id: string) {
        return this.containers.find((container) => {
            return container.Id === id;
        });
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

    public getImageById(id: string) {
        return this.images.find(image => image.Id === id);
    }

    public getImage(tag: string) {
        return this.images.find((image) => {
            return image.RepoTags.includes(tag);
        });
    }

    public addImage(image: Image) {
        this.images.push(image);
    }

    public getImages(options: DockerService.ImagesOptions = {}) {
        const {
            filters: {
                before,
                since,
                label,
                reference,
                dangling,
                until
            } = {}
        } = options;

        return this.images.filter((image) => {
            if(reference && reference.length > 0) {
                const matches = reference.some((ref) => {
                    return image.RepoTags.some((tag) => {
                        if(ref.includes("*") || ref.includes("?")) {
                            const regex = new RegExp("^" + ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*").replace(/\\\?/g, ".") + "$");
                            return regex.test(tag);
                        }

                        return tag === ref || tag.startsWith(ref + ":");
                    });
                });

                if(!matches)
                    return false;
            }

            if(before && before.length > 0) {
                const referenceImage = this.getImageByIdOrTag(before[0]);

                if(referenceImage && image.Created >= referenceImage.Created) {
                    return false;
                }
            }

            if(since && since.length > 0) {
                const referenceImage = this.getImageByIdOrTag(since[0]);

                if(referenceImage && image.Created <= referenceImage.Created) {
                    return false;
                }
            }

            if(until && until.length > 0) {
                const untilDate = new Date(until[0]).getTime();

                if(!isNaN(untilDate) && image.Created > untilDate) {
                    return false;
                }
            }

            if(label && label.length > 0) {
                const matchesLabels = label.every((lbl) => {
                    const [key, value] = lbl.split("=");

                    if(value !== undefined) {
                        return image.Labels[key] === value;
                    }

                    return image.Labels.hasOwnProperty(key);
                });

                if(!matchesLabels)
                    return false;
            }

            if(dangling && dangling.length > 0) {
                const isDangling = image.RepoTags.length === 0 || image.RepoTags.includes("<none>:<none>");
                const filterValue = dangling[0] === "true";

                if(isDangling !== filterValue)
                    return false;
            }

            return true;
        });
    }

    public getImageByIdOrTag(idOrTag: string) {
        return this.images.find(image =>
            image.Id === idOrTag ||
            image.Id.startsWith(idOrTag) ||
            image.RepoTags.includes(idOrTag)
        );
    }

    public getNetwork(idOrName: string) {
        return this.networks.find((network) => {
            return network.Id === idOrName ||
                network.Id.startsWith(idOrName) ||
                network.Name === idOrName;
        });
    }

    public addNetwork(network: Network) {
        this.networks.push(network);
    }

    public listNetworks() {
        return this.networks;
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

        // Docker matches the name and driver filters as regular expressions
        const matches = (pattern: string, value: string): boolean => {
            try {
                return new RegExp(pattern).test(value);
            }
            catch(_err) {
                return value.includes(pattern);
            }
        };

        if(names.length > 0 && !names.some((pattern) => matches(pattern, volume.Name))) {
            return false;
        }

        if(drivers.length > 0 && !drivers.some((pattern) => matches(pattern, volume.Driver))) {
            return false;
        }

        const hasLabels = labels.every((label) => {
            const [key, value] = label.split("=");

            if(!(key in volume.Labels)) {
                return false;
            }

            return value === undefined || volume.Labels[key] === value;
        });

        if(!hasLabels) {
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
        for(const name of ["bridge", "host", "none"]) {
            this.networks.push({
                Id: generateId(),
                Name: name,
                Driver: name === "none" ? "null" : name,
                Scope: "local",
                Created: new Date(),
                Internal: false,
                Attachable: false,
                Ingress: false,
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
        all?: boolean;
        filters?: {
            name?: string[];
            status?: string[];
            label?: string[];
        };
    };

    export type ImagesOptions = {
        all?: boolean;
        digests?: boolean;
        manifests?: boolean;
        "shared-size"?: boolean;
        filters?: {
            reference?: string[];
            since?: string[];
            before?: string[];
            label?: string[];
            dangling?: string[];
            until?: string[];
        };
    };
}
