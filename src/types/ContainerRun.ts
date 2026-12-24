import {ContainerOutput} from "./ContainerOutput";


export type ContainerRun = ContainerOutput & {
    /** The container exits with this code right after the start, without it the container keeps running. */
    exitCode?: number;
};
