import {ContainerInfo} from "./ContainerInfo";
import {ContainerRun} from "./ContainerRun";


export type ContainerHandler = (container: ContainerInfo) => ContainerRun | void | Promise<ContainerRun | void>;
