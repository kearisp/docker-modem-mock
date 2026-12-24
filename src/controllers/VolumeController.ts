import {Controller, Get, Post, Delete, Param, Body, Query, Res, VolumePipe} from "../http";
import {Response} from "../router";
import {HttpException} from "../exceptions/HttpException";
import {DockerService, DockerStorage} from "../makes/DockerStorage";
import {DockerVolume} from "../types/DockerVolume";


@Controller("/volumes")
export class VolumeController {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    protected toInspect(volume: DockerVolume) {
        return {
            CreatedAt: volume.CreatedAt.toISOString().replace(/\.\d{3}Z$/, "Z"),
            Driver: volume.Driver,
            Labels: Object.keys(volume.Labels).length > 0 ? volume.Labels : null,
            Mountpoint: volume.Mountpoint,
            Name: volume.Name,
            Options: volume.Options,
            Scope: volume.Scope
        };
    }

    @Get()
    public list(@Query() query: DockerService.ListVolumesOptions) {
        return {
            Volumes: this.storage.listVolumes(query).map((volume) => this.toInspect(volume)),
            Warnings: null
        };
    }

    @Post("create")
    public create(@Body() body: DockerService.CreateVolumeOptions, @Res() res: Response) {
        res.status(201);

        return this.toInspect(this.storage.createVolume(body || {}));
    }

    @Post("prune")
    public prune(@Query() query: DockerService.PruneVolumesOptions) {
        return {
            VolumesDeleted: this.storage.pruneVolumes(query),
            SpaceReclaimed: 0
        };
    }

    @Get(":name")
    public inspect(@Param("name", VolumePipe) volume: DockerVolume) {
        return this.toInspect(volume);
    }

    @Delete(":name")
    public remove(@Param("name") name: string, @Query() query: {force?: boolean | string}, @Res() res: Response) {
        const volume = this.storage.getVolume(name);

        if(!volume) {
            // Docker ignores a missing volume only when it's forced
            if(query?.force === true || query?.force === "true" || query?.force === "1") {
                res.status(204);

                return;
            }

            throw new HttpException(404, `get ${name}: no such volume`);
        }

        const users = this.storage.getVolumeUsers(name);

        if(users.length > 0) {
            throw new HttpException(409, `remove ${name}: volume is in use - [${users.map(({Id}) => Id).join(", ")}]`);
        }

        this.storage.removeVolume(name);

        res.status(204);
    }
}
