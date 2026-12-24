import {Volume as BindVolume} from "@wocker/helpers";
import {DockerStorage, DockerService} from "../makes/DockerStorage";
import {HttpException} from "../exceptions/HttpException";
import {ContainerMount, MountConfig, MountType} from "../types/Mount";


type MountPlan = {
    type: MountType;
    destination: string;
    // Bind: host path. Volume: volume name, empty for an anonymous one.
    source: string;
    mode: string;
    readOnly: boolean;
    propagation: string;
    volume?: DockerService.CreateVolumeOptions;
};

type MountsSource = {
    binds?: string[] | null;
    mounts?: MountConfig[] | null;
    volumes?: {[path: string]: {}} | null;
};

const PROPAGATION = ["private", "rprivate", "shared", "rshared", "slave", "rslave"];
const MODE_GROUPS = [
    ["ro", "rw"],
    ["z", "Z"],
    PROPAGATION,
    ["nocopy"],
    ["delegated", "cached", "consistent"]
];

const parseMode = (mode: string): string[] => {
    const tokens = mode.split(",");

    const valid = tokens.every((token) => {
        return MODE_GROUPS.some((group) => group.includes(token));
    }) && MODE_GROUPS.every((group) => {
        return tokens.filter((token) => group.includes(token)).length <= 1;
    });

    if(!valid) {
        throw new HttpException(500, `invalid mode: ${mode}`);
    }

    return tokens;
};

const planBind = (bind: string): MountPlan => {
    if(!bind.includes(":")) {
        throw new HttpException(500, `mount denied: the source path "${bind}" doesn't contains colon`);
    }

    if(!BindVolume.isValid(bind)) {
        throw new HttpException(500, `invalid volume specification: '${bind}'`);
    }

    const {source, destination, options} = BindVolume.parse(bind);
    // Docker treats only absolute paths as host paths, anything else is a volume name
    const type: MountType = source.startsWith("/") ? "bind" : "volume";

    if(!destination.startsWith("/")) {
        throw new HttpException(500, `invalid volume specification: '${bind}': invalid mount config for type "${type}": invalid mount path: '${destination}' mount path must be absolute`);
    }

    const tokens = options ? parseMode(options) : [];

    return {
        type,
        source,
        destination,
        mode: options ?? (type === "volume" ? "z" : ""),
        readOnly: tokens.includes("ro"),
        propagation: tokens.find((token) => PROPAGATION.includes(token)) ?? (type === "bind" ? "rprivate" : ""),
        volume: type === "volume" ? {Name: source} : undefined
    };
};

const planMount = (config: MountConfig): MountPlan => {
    const {
        Type: type,
        Source: source = "",
        Target: target = "",
        ReadOnly: readOnly = false
    } = config;

    if(type !== "bind" && type !== "volume" && type !== "tmpfs") {
        throw new HttpException(400, `invalid mount config for type "${type}": mount type unknown`);
    }

    if(!target) {
        throw new HttpException(400, `invalid mount config for type "${type}": field Target must not be empty`);
    }

    if(type === "bind" && !source.startsWith("/")) {
        throw new HttpException(500, `${source} is not an absolute path`);
    }

    if(!target.startsWith("/")) {
        throw new HttpException(400, `invalid mount config for type "${type}": invalid mount path: '${target}' mount path must be absolute`);
    }

    const plan: MountPlan = {
        type,
        source: type === "tmpfs" ? "" : source,
        destination: target,
        mode: type === "volume" ? "z" : "",
        readOnly,
        propagation: type === "bind" ? config.BindOptions?.Propagation || "rprivate" : ""
    };

    if(type === "volume") {
        const {Labels, DriverConfig} = config.VolumeOptions || {};

        plan.volume = {
            Name: source,
            Driver: DriverConfig?.Name,
            DriverOpts: DriverConfig?.Options,
            Labels
        };
    }

    return plan;
};

/**
 * Turns HostConfig.Binds, HostConfig.Mounts and Config.Volumes into Container.Mounts.
 * Missing volumes are created, like Docker does when a container is created.
 * Nothing is created if any mount is invalid.
 */
export const resolveMounts = (storage: DockerStorage, {binds, mounts, volumes}: MountsSource): ContainerMount[] => {
    const plans: MountPlan[] = [
        ...(binds || []).map(planBind),
        ...(mounts || []).map(planMount)
    ];

    const destinations = new Set<string>();

    for(const {destination} of plans) {
        if(destinations.has(destination)) {
            throw new HttpException(400, `Duplicate mount point: ${destination}`);
        }

        destinations.add(destination);
    }

    // An anonymous volume is skipped when something else is already mounted to the same path
    for(const destination of Object.keys(volumes || {})) {
        if(destinations.has(destination)) {
            continue;
        }

        plans.push({
            type: "volume",
            source: "",
            destination,
            mode: "",
            readOnly: false,
            propagation: "",
            volume: {}
        });
    }

    for(const {volume, source} of plans) {
        if(volume && !storage.getVolume(source)) {
            storage.validateVolume(volume);
        }
    }

    return plans.map((plan): ContainerMount => {
        const {type, source, destination, mode, readOnly, propagation} = plan;

        if(plan.volume) {
            const volume = storage.getVolume(source) || storage.createVolume(plan.volume);

            return {
                Type: type,
                Name: volume.Name,
                Source: volume.Mountpoint,
                Destination: destination,
                Driver: volume.Driver,
                Mode: mode,
                RW: !readOnly,
                Propagation: propagation
            };
        }

        return {
            Type: type,
            Source: source,
            Destination: destination,
            Mode: mode,
            RW: !readOnly,
            Propagation: propagation
        };
    });
};
