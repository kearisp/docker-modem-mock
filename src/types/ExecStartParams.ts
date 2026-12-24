export type ExecStartParams = {
    hijack?: boolean;
    stdin?: boolean;
    Detach?: boolean;
    Tty?: boolean;
    [key: string]: any;
};
