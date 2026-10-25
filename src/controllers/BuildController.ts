import {Controller, Post, Param, Query} from "../http";
import {HttpException} from "../exceptions/HttpException";
import {DockerStorage} from "../makes/DockerStorage";
import {getBuildPath} from "../utils/fixturePaths";
import {parseReference} from "../utils/imageReference";


type BuildQuery = {
    t: string;
    version?: string;
};

@Controller("/build")
export class BuildController {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    @Post()
    public build(@Param("version") version: string = "v1", @Query() query: BuildQuery) {
        const {
            t: tag,
            version: builderVersion = "1"
        } = query;

        const {repository: imageName, tag: imageTag = "latest"} = parseReference(tag);

        const fixture = this.storage.fixtures.find((fixture) => {
            return fixture.hasBuild(version, builderVersion, imageName, imageTag);
        });

        if(!fixture) {
            const path = getBuildPath(version, builderVersion, imageName, imageTag);

            throw new HttpException(500, `Fixture "${path}" not found, record it with ModemRecorder`);
        }

        const stream = fixture.build(version, builderVersion, imageName, imageTag);

        stream.on("end", (): void => {
            const image = fixture.imageInspect(version, imageName, imageTag);

            if(image) {
                this.storage.addImage(image);
            }
        });

        stream.on("error", () => undefined);

        return stream;
    }
}
