export type ContainerParams = {
    name?: string;
    Image?: string;
    Cmd?: string[];
    Entrypoint?: string[];
    Env?: string[];
    User?: string;
    Tty?: boolean;
    Labels?: Record<string, string>;
    HostConfig?: Record<string, any>;
    [key: string]: any;
};
