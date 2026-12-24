import {ContainerParams} from "./ContainerParams";


export type ContainerInfo = {
    readonly id: string;
    readonly name: string;
    readonly params: ContainerParams;
};
