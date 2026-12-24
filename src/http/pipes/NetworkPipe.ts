import {DockerStorage} from "../../makes/DockerStorage";
import {HttpException} from "../../exceptions/HttpException";
import {Network} from "../../types/Network";
import {Pipe} from "../metadata";


export class NetworkPipe implements Pipe<string, Network> {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public transform(id: string): Network {
        const network = this.storage.getNetwork(id);

        if(!network) {
            throw new HttpException(404, `network ${id} not found`);
        }

        return network;
    }
}
