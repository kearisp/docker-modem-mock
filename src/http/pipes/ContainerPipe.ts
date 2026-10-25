import {DockerStorage} from "../../makes/DockerStorage";
import {HttpException} from "../../exceptions/HttpException";
import {Container} from "../../types/Container";
import {Pipe} from "../metadata";


export class ContainerPipe implements Pipe<string, Container> {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public transform(id: string): Container {
        const container = this.storage.getContainer(id);

        if(!container) {
            throw new HttpException(404, `No such container: ${id}`);
        }

        return container;
    }
}
