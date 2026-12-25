import {Image} from "../types/Image";
import {ImageOptions} from "../types/ImageOptions";
import {ImagesControl} from "../types/ImagesControl";
import {clone} from "../utils/clone";
import {generateId} from "../utils/generateId";
import {formatReference, parseReference} from "../utils/imageReference";
import {DockerStorage} from "./DockerStorage";


export class ImageManager implements ImagesControl {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    public add(name: string, options: ImageOptions = {}): string {
        const reference = parseReference(name);

        if(reference.digest) {
            throw new Error(`Image name "${name}" must not have a digest, use RepoDigests`);
        }

        const {Id = generateId(), Config = {}, ...rest} = clone(options),
              id = Id.startsWith("sha256:") ? Id : `sha256:${Id}`,
              existing = this.storage.images.find((image) => image.Id === id);

        const image: Image = {
            Created: new Date().toISOString(),
            Architecture: "amd64",
            Os: "linux",
            Size: 0,
            RootFS: {
                Type: "layers",
                Layers: []
            },
            ...rest,
            Id: id,
            RepoTags: [...existing?.RepoTags || [], formatReference(reference)],
            Config: Config.Cmd === undefined && Config.Entrypoint === undefined
                ? {...Config, Cmd: ["sh"]}
                : Config
        };

        if(existing) {
            this.storage.removeImage(existing);
        }

        this.storage.addImage(image);

        return id;
    }
}
