/** The inspect response of an image, as it is recorded in a fixture. */
export type Image = {
    Id: string;
    RepoTags: string[];
    RepoDigests?: string[];
    Parent?: string;
    Created: string;
    Size?: number;
    Descriptor?: Record<string, any>;
    Config: {
        User?: string;
        Env?: string[] | null;
        Cmd?: string[] | null;
        Entrypoint?: string[] | null;
        WorkingDir?: string;
        ExposedPorts?: {
            [port: string]: {};
        } | null;
        Labels?: {
            [key: string]: string;
        } | null;
        Volumes?: {
            [path: string]: {};
        } | null;
        Healthcheck?: Record<string, any>;
        StopSignal?: string;
        StopTimeout?: number;
        Shell?: string[];
    };
    [key: string]: any;
};
