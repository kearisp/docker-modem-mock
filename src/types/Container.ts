import {ContainerStatus} from "./ContainerStatus";
import {EndpointSettings} from "./EndpointSettings";
import {Port} from "./Port";
import {ContainerParams} from "./ContainerParams";
import {ContainerMount, MountConfig} from "./Mount";


export type PortBindings = {
    [port: string]: {
        HostIp: string;
        HostPort: string;
    }[];
};

export type ContainerConfig = {
    Hostname: string;
    Domainname: string;
    User: string;
    AttachStdin: boolean;
    AttachStdout: boolean;
    AttachStderr: boolean;
    Tty: boolean;
    OpenStdin: boolean;
    StdinOnce: boolean;
    Env: string[];
    Cmd: string[] | null;
    Entrypoint: string[] | null;
    /** The name from the create request. */
    Image: string;
    WorkingDir: string;
    ExposedPorts: {
        [port: string]: {};
    };
    Labels: {
        [key: string]: string;
    };
    Volumes: {
        [path: string]: {};
    } | null;
    Healthcheck?: Record<string, any>;
    StopSignal?: string;
    StopTimeout?: number;
    Shell?: string[];
};

export type Container = {
    Id: string;
    Name: string;
    /** The id of the image. */
    Image: string;
    State: {
        Status: ContainerStatus;
        Running: boolean;
        Paused: boolean;
        Dead: boolean;
        StartedAt?: Date;
        FinishedAt?: Date;
        Error: string;
        ExitCode: number;
    };
    Ports: Port[];
    HostConfig: {
        ConsoleSize: [number, number];
        NetworkMode: string;
        PortBindings: PortBindings;
        Binds: string[] | null;
        Mounts?: MountConfig[];
        [key: string]: any;
    };
    Config: ContainerConfig;
    Mounts: ContainerMount[];
    NetworkSettings: {
        Networks: {
            [name: string]: EndpointSettings;
        };
    };
    Created: Date;
    Params: ContainerParams;
};
