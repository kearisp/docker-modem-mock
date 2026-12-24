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

export type Container = {
    Id: string;
    Name: string;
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
        Mounts: MountConfig[] | null;
    };
    Config: {
        Image: string;
        Tty: boolean;
        ExposedPorts: {
            [port: string]: {};
        };
        Labels: {
            [key: string]: string;
        };
        Volumes: {
            [path: string]: {};
        } | null;
    };
    Mounts: ContainerMount[];
    NetworkSettings: {
        Networks: {
            [name: string]: EndpointSettings;
        };
    };
    Created: Date;
    Params: ContainerParams;
};
