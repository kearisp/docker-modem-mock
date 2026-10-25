import {DockerStorage} from "../../makes/DockerStorage";
import {HttpException} from "../../exceptions/HttpException";
import {DockerVolume} from "../../types/DockerVolume";
import {Pipe} from "../metadata";


export class VolumePipe implements Pipe<string, DockerVolume> {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public transform(name: string): DockerVolume {
        const volume = this.storage.getVolume(name);

        if(!volume) {
            throw new HttpException(404, `get ${name}: no such volume`);
        }

        return volume;
    }
}
