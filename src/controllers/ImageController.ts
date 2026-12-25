import {Readable} from "stream";
import {
    Controller,
    Get,
    Post,
    Delete,
    Param,
    Query,
    Res,
    ImagePipe
} from "../http";
import {Response} from "../router";
import {HttpException} from "../exceptions/HttpException";
import {DockerService, DockerStorage} from "../makes/DockerStorage";
import {Image} from "../types/Image";
import {clone} from "../utils/clone";
import {getPullPath} from "../utils/fixturePaths";
import {formatReference, ImageReference, isTag, parseReference} from "../utils/imageReference";
import {isTrue} from "../utils/isTrue";


type PullQuery = {
    fromImage: string;
    tag?: string;
};

const shortId = (id: string): string => id.replace(/^sha256:/, "").slice(0, 12);

@Controller("/images")
export class ImageController {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    @Get("json")
    public list(@Query() query: DockerService.ImagesOptions) {
        return this.storage.getImages(query).map((image) => {
            return clone({
                Containers: -1,
                Created: Math.floor((Date.parse(image.Created) || 0) / 1000),
                Id: image.Id,
                Labels: image.Config.Labels ?? null,
                ParentId: image.Parent ?? "",
                Descriptor: image.Descriptor,
                RepoDigests: image.RepoDigests ?? [],
                RepoTags: image.RepoTags,
                SharedSize: -1,
                Size: image.Size ?? 0
            });
        });
    }

    @Get(":name/json")
    public inspect(@Param("name", ImagePipe) image: Image) {
        return clone(image);
    }

    @Post("create")
    public pull(@Param("version") version: string = "v1", @Query() query: PullQuery) {
        const {fromImage, tag = "latest"} = query;

        const fixture = this.storage.fixtures.find((fixture) => {
            return fixture.hasPull(version, fromImage, tag);
        });

        if(!fixture) {
            const reference = parseReference(`${fromImage}${tag.startsWith("sha256:") ? "@" : ":"}${tag}`),
                  image = this.storage.getImage(formatReference(reference));

            if(image) {
                return this.upToDate(image, reference);
            }

            throw new HttpException(
                404,
                `Fixture "${getPullPath(version, fromImage, tag)}" not found, record it with ModemRecorder ` +
                "or add the image with modem.images.add()"
            );
        }

        const stream = fixture.pull(version, fromImage, tag);

        stream.on("end", () => {
            const image = fixture.imageInspect(version, fromImage, tag);

            if(!image) {
                return;
            }

            this.storage.addImage(image);
        });

        return stream;
    }

    @Post("prune")
    public prune(@Query() query: DockerService.PruneImagesOptions) {
        const images = this.storage.getUnusedImages(query);

        return {
            ImagesDeleted: images.length > 0 ? images.flatMap((image) => this.delete(image)) : null,
            SpaceReclaimed: images.reduce((sum, {Size = 0}) => sum + Size, 0)
        };
    }

    @Post(":name/tag")
    public tag(@Param("name") name: string, @Query() query: {repo?: string; tag?: string}, @Res() res: Response) {
        // Docker ignores a request without a repository
        if(!query?.repo) {
            return "";
        }

        const reference = parseReference(query.repo);

        if(query.tag && !isTag(query.tag)) {
            throw new HttpException(400, "invalid tag format");
        }

        this.storage.tagImage(this.storage.resolveImage(name), formatReference({
            repository: reference.repository,
            tag: query.tag || reference.tag
        }));

        res.status(201);

        return "";
    }

    @Delete(":name")
    public remove(@Param("name") name: string, @Query() query: {force?: boolean | string | number}) {
        const image = this.storage.resolveImage(name),
              force = isTrue(query?.force),
              users = this.storage.getImageUsers(image),
              running = users.find(({State}) => State.Running),
              user = running ?? users[0],
              tag = image.RepoTags.find((tag) => name !== image.Id && tag === formatReference(parseReference(name)));

        if(tag) {
            if(image.RepoTags.length > 1) {
                return this.untag(image, [tag]);
            }

            if(user && !force) {
                throw this.conflict(tag, "must", `container ${shortId(user.Id)} is using its referenced image ${shortId(image.Id)}`);
            }

            // The image itself stays while a container uses it
            return user ? this.untag(image, [tag]) : this.delete(image);
        }

        if(running) {
            throw this.conflict(shortId(image.Id), "cannot", `image is being used by running container ${shortId(running.Id)}`);
        }

        if(image.RepoTags.length > 1 && !force) {
            throw this.conflict(shortId(image.Id), "must", "image is referenced in multiple repositories");
        }

        if(user && !force) {
            throw this.conflict(shortId(image.Id), "must", `image is being used by stopped container ${shortId(user.Id)}`);
        }

        return this.delete(image);
    }

    /** What Docker answers when it already has the newest version of the image. */
    protected upToDate(image: Image, reference: ImageReference): Readable {
        const {repository, tag, digest} = reference,
              path = repository.includes("/")
                  ? repository.replace(/^(localhost|[^/]*[.:][^/]*)\//, "")
                  : `library/${repository}`;

        const lines = [
            {status: `Pulling from ${path}`, id: tag ?? digest},
            {status: `Digest: ${image.RepoDigests?.[0]?.split("@")[1] ?? image.Id}`},
            {status: `Status: Image is up to date for ${formatReference(reference)}`}
        ];

        return Readable.from(lines.map((line) => Buffer.from(`${JSON.stringify(line)}\n`)));
    }

    protected conflict(name: string, force: "must" | "cannot", reason: string): HttpException {
        return new HttpException(409, `conflict: unable to delete ${name} (${force} be forced) - ${reason}`);
    }

    protected untag(image: Image, tags: string[]): {Untagged: string}[] {
        return tags.map((tag) => {
            this.storage.untagImage(image, tag);

            return {Untagged: tag};
        });
    }

    protected delete(image: Image): ({Untagged: string} | {Deleted: string})[] {
        const untagged = this.untag(image, image.RepoTags);

        this.storage.removeImage(image);

        return [...untagged, {Deleted: image.Id}];
    }
}
