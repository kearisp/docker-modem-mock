import {ContainerHandler} from "./ContainerHandler";
import {ContainerOutput} from "./ContainerOutput";
import {ContainerRun} from "./ContainerRun";


export interface ContainersControl {
    /** What a container does on every start. If several names match, the last one added is used. */
    onStart(name: string | RegExp, run: ContainerRun | ContainerHandler): void;
    log(nameOrId: string, output: ContainerOutput): void;
    exit(nameOrId: string, exitCode?: number): void;
    /** What the attached streams have sent to a container with `OpenStdin` since its last start. */
    stdin(nameOrId: string): Buffer;
}
