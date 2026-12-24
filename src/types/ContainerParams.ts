export type ContainerParams = {
    name?: string;
    Image?: string;
    Cmd?: string | string[];
    Entrypoint?: string | string[];
    Env?: string[];
    User?: string;
    Tty?: boolean;
    Labels?: Record<string, string>;
    HostConfig?: Record<string, any>;
    [key: string]: any;
};
