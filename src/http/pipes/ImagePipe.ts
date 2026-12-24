import {DockerStorage} from "../../makes/DockerStorage";
import {HttpException} from "../../exceptions/HttpException";
import {Image} from "../../types/Image";
import {Pipe} from "../metadata";


export class ImagePipe implements Pipe<string, Image> {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public transform(tag: string): Image {
        const image = this.storage.getImage(tag);

        if(!image) {
            throw new HttpException(404, `Image ${tag} not found`);
        }

        return image;
    }
}
