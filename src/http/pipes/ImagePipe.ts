import {DockerStorage} from "../../makes/DockerStorage";
import {Image} from "../../types/Image";
import {Pipe} from "../metadata";


export class ImagePipe implements Pipe<string, Image> {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public transform(idOrName: string): Image {
        return this.storage.resolveImage(idOrName);
    }
}
