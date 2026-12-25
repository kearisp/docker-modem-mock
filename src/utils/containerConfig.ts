import {HttpException} from "../exceptions/HttpException";
import {ContainerConfig} from "../types/Container";
import {ContainerParams} from "../types/ContainerParams";
import {Image} from "../types/Image";
import {clone} from "./clone";


const getJsonType = (value: unknown): string => {
    return Array.isArray(value) ? "array" : typeof value === "boolean" ? "bool" : typeof value;
};

/** Docker accepts the command only as an array of strings. */
export const validateCommand = (params: Record<string, any>): void => {
    for(const key of ["Entrypoint", "Cmd"]) {
        const value = params[key] ?? [],
              wrong = Array.isArray(value) ? value.find((item) => typeof item !== "string") : value;

        if(wrong !== undefined) {
            throw new HttpException(
                400,
                `invalid JSON: json: cannot unmarshal ${getJsonType(wrong)} into Go struct field ` +
                `CreateRequest.Config.${key} of type ${Array.isArray(value) ? "string" : "[]string"}`
            );
        }
    }
};

// The variables of the container go first, then the ones that only the image has
const mergeEnv = (env: string[], imageEnv: string[]): string[] => {
    const getName = (variable: string): string => variable.split("=")[0],
          names = env.map(getName);

    return [
        ...env,
        ...imageEnv.filter((variable) => !names.includes(getName(variable)))
    ];
};

// An own entrypoint drops the command of the image, and [""] leaves the container without an entrypoint
const resolveCommand = (params: ContainerParams, image: Image): Pick<ContainerConfig, "Entrypoint" | "Cmd"> => {
    const entrypoint = params.Entrypoint ?? null,
          cmd = params.Cmd ?? null;

    if(entrypoint && entrypoint.length > 0) {
        return {
            Entrypoint: entrypoint.length === 1 && entrypoint[0] === "" ? null : entrypoint,
            Cmd: cmd
        };
    }

    return {
        Entrypoint: entrypoint ?? image.Config.Entrypoint ?? null,
        Cmd: cmd && cmd.length > 0 ? cmd : image.Config.Cmd ?? null
    };
};

/** Combines the create request with the config of the image the way Docker does. */
export const buildContainerConfig = (
    request: ContainerParams,
    image: Image,
    resolved: Pick<ContainerConfig, "Hostname" | "Image" | "ExposedPorts" | "Volumes">
): ContainerConfig => {
    const {HostConfig: _hostConfig, NetworkingConfig: _networkingConfig, ...rest} = request,
          params: ContainerParams = clone(rest),
          defaults = clone(image.Config);

    const config: ContainerConfig = {
        Hostname: params.Hostname || resolved.Hostname,
        Domainname: params.Domainname || "",
        User: params.User || defaults.User || "",
        AttachStdin: !!params.AttachStdin,
        AttachStdout: !!params.AttachStdout,
        AttachStderr: !!params.AttachStderr,
        Tty: !!params.Tty,
        OpenStdin: !!params.OpenStdin,
        StdinOnce: !!params.StdinOnce,
        Env: mergeEnv(params.Env || [], defaults.Env || []),
        ...resolveCommand(params, {...image, Config: defaults}),
        Image: resolved.Image,
        ExposedPorts: resolved.ExposedPorts,
        Volumes: resolved.Volumes,
        WorkingDir: params.WorkingDir || defaults.WorkingDir || "",
        Labels: {
            ...defaults.Labels || {},
            ...params.Labels || {}
        }
    };

    if(params.Healthcheck || defaults.Healthcheck) {
        config.Healthcheck = {...defaults.Healthcheck, ...params.Healthcheck};
    }

    // Docker shows these only when they are set
    for(const key of ["StopSignal", "StopTimeout", "Shell"] as const) {
        const value = params[key] ?? defaults[key];

        if(value !== undefined && value !== null && value !== "") {
            config[key] = value;
        }
    }

    return config;
};

/** The command that the container runs: the executable and its arguments. */
export const getCommand = ({Entrypoint, Cmd}: ContainerConfig): [path: string, args: string[]] => {
    const [path = "", ...args] = [...Entrypoint || [], ...Cmd || []];

    return [path, args];
};

export const formatCommand = (config: ContainerConfig): string => {
    const [path, args] = getCommand(config);

    return [path, ...args.map((arg) => arg.includes(" ") ? `'${arg}'` : arg)].join(" ");
};
