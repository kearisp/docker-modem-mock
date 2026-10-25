import {Image} from "./Image";


/** The same fields as in the inspect response of an image. The tags come from the name. */
export type ImageOptions = {
    Id?: string;
    RepoDigests?: string[];
    Parent?: string;
    /** An ISO date, now by default. */
    Created?: string;
    Size?: number;
    /** Without `Cmd` and `Entrypoint` the command is `sh`. */
    Config?: Image["Config"];
    [key: string]: any;
};
