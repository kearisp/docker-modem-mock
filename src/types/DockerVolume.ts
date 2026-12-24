export type DockerVolume = {
    Name: string;
    Driver: string;
    Mountpoint: string;
    CreatedAt: Date;
    Scope: string;
    Labels: {
        [key: string]: string;
    };
    Options: {
        [key: string]: string;
    } | null;
};
