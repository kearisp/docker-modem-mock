export type MountType = "bind" | "volume" | "tmpfs";

// HostConfig.Mounts entry as it comes in the create request
export type MountConfig = {
    Type: string;
    Source?: string;
    Target?: string;
    ReadOnly?: boolean;
    BindOptions?: {
        Propagation?: string;
    };
    VolumeOptions?: {
        Labels?: {
            [key: string]: string;
        };
        DriverConfig?: {
            Name?: string;
            Options?: {
                [key: string]: string;
            };
        };
    };
};

// Container.Mounts entry as it is shown by inspect
export type ContainerMount = {
    Type: MountType;
    Name?: string;
    Source: string;
    Destination: string;
    Driver?: string;
    Mode: string;
    RW: boolean;
    Propagation: string;
};
