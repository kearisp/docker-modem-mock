export type ExecParams = {
    AttachStdin?: boolean;
    AttachStdout?: boolean;
    AttachStderr?: boolean;
    DetachKeys?: string;
    Tty?: boolean;
    Env?: string[];
    Cmd?: string[];
    Privileged?: boolean;
    User?: string;
    WorkingDir?: string;
    ConsoleSize?: [number, number];
    [key: string]: any;
};
