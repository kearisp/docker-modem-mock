import {describe, it, expect} from "@jest/globals";
import {FileSystem} from "@wocker/helpers";
import Docker from "dockerode";
import {ModemMock} from "../makes/ModemMock";
import {Fixtures} from "../makes/Fixtures";


describe("VolumeController", () => {
    const fs = new FileSystem(`${__dirname}/../../fixtures`),
          fixtures = Fixtures.fromFS(fs);

    const getContext = async () => {
        // dockerode typings don't match what it really returns for volumes
        const docker: any = new Docker({
            // @ts-ignore
            modem: new ModemMock({mockFixtures: fixtures})
        });

        const stream = await docker.pull("node:23");

        await new Promise<void>((resolve, reject) => {
            stream.on("data", () => undefined);
            stream.on("end", resolve);
            stream.on("error", reject);
        });

        return {docker};
    };

    const catchError = async (promise: Promise<unknown>): Promise<any> => {
        try {
            await promise;
        }
        catch(err) {
            return err;
        }

        throw new Error("Expected the promise to be rejected");
    };

    // dockerode resolves createVolume with a Volume wrapper, not with the created volume
    const createVolume = async (docker: any, options: object): Promise<any> => {
        const volume = await docker.createVolume(options);

        return volume.inspect();
    };

    const create = async (docker: any, name: string, HostConfig: any, extra: any = {}) => {
        return docker.createContainer({name, Image: "node:23", HostConfig, ...extra});
    };

    describe("volumes", () => {
        it("should create, inspect, list and remove a volume", async (): Promise<void> => {
            const {docker} = await getContext();

            const volume = await createVolume(docker,{
                Name: "data",
                Labels: {app: "test"}
            });

            expect(volume).toEqual({
                CreatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
                Driver: "local",
                Labels: {app: "test"},
                Mountpoint: "/var/lib/docker/volumes/data/_data",
                Name: "data",
                Options: null,
                Scope: "local"
            });

            expect(await docker.getVolume("data").inspect()).toEqual(volume);

            const {Volumes, Warnings} = await docker.listVolumes();

            expect(Volumes.map(({Name}: {Name: string}) => Name)).toEqual(["data"]);
            expect(Warnings).toBeNull();

            await docker.getVolume("data").remove();

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should return null labels for a volume without labels", async (): Promise<void> => {
            const {docker} = await getContext();

            const volume = await createVolume(docker,{Name: "plain"});

            expect(volume.Labels).toBeNull();
            expect(volume.Options).toBeNull();
        });

        it("should return the existing volume when it is created twice", async (): Promise<void> => {
            const {docker} = await getContext();

            const first = await createVolume(docker,{Name: "data", Labels: {a: "1"}});
            const second = await createVolume(docker,{Name: "data", Labels: {b: "2"}});

            expect(second).toEqual(first);
            expect((await docker.listVolumes()).Volumes).toHaveLength(1);
        });

        it("should generate an anonymous volume when the name is omitted", async (): Promise<void> => {
            const {docker} = await getContext();

            const volume = await createVolume(docker,{Labels: {app: "test"}});

            expect(volume.Name).toMatch(/^[0-9a-f]{64}$/);
            expect(volume.Labels).toEqual({"com.docker.volume.anonymous": "", app: "test"});
        });

        it("should store driver options", async (): Promise<void> => {
            const {docker} = await getContext();

            const volume = await createVolume(docker,{
                Name: "tmp",
                DriverOpts: {type: "tmpfs", device: "tmpfs"}
            });

            expect(volume.Options).toEqual({type: "tmpfs", device: "tmpfs"});
        });

        it("should reject invalid volume parameters", async (): Promise<void> => {
            const {docker} = await getContext();

            const invalid = await catchError(createVolume(docker,{Name: "bad name!"}));

            expect(invalid.statusCode).toBe(400);
            expect(invalid.json.message).toBe(
                "create bad name!: \"bad name!\" includes invalid characters for a local volume name, only \"[a-zA-Z0-9][a-zA-Z0-9_.-]\" are allowed. If you intended to pass a host directory, use absolute path"
            );

            const short = await catchError(createVolume(docker,{Name: "a"}));

            expect(short.statusCode).toBe(400);
            expect(short.json.message).toBe("create a: volume name is too short, names should be at least two alphanumeric characters");

            const driver = await catchError(createVolume(docker,{Name: "data", Driver: "foo"}));

            expect(driver.statusCode).toBe(404);
            expect(driver.json.message).toBe("create data: error looking up volume plugin foo: plugin \"foo\" not found");

            const opts = await catchError(createVolume(docker,{Name: "data", DriverOpts: {o: "x"}}));

            expect(opts.statusCode).toBe(400);
            expect(opts.json.message).toBe("create data: missing required option: \"device\"");

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should fail to inspect or remove a missing volume", async (): Promise<void> => {
            const {docker} = await getContext();

            const inspect = await catchError(docker.getVolume("missing").inspect());

            expect(inspect.statusCode).toBe(404);
            expect(inspect.json.message).toBe("get missing: no such volume");

            const remove = await catchError(docker.getVolume("missing").remove());

            expect(remove.statusCode).toBe(404);
            expect(remove.json.message).toBe("get missing: no such volume");

            await docker.getVolume("missing").remove({force: true});
        });

        it("should not remove a volume that is used by a container", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "user", {Binds: ["data:/data"]});

            const err = await catchError(docker.getVolume("data").remove());

            expect(err.statusCode).toBe(409);
            expect(err.json.message).toBe(`remove data: volume is in use - [${container.id}]`);

            const forced = await catchError(docker.getVolume("data").remove({force: true}));

            expect(forced.statusCode).toBe(409);

            await container.remove();
            await docker.getVolume("data").remove();

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should filter volumes", async (): Promise<void> => {
            const {docker} = await getContext();

            await createVolume(docker,{Name: "app-data", Labels: {env: "dev", app: "1"}});
            await createVolume(docker,{Name: "app-cache", Labels: {env: "prod"}});
            await createVolume(docker,{Name: "other"});

            await create(docker, "user", {Binds: ["app-data:/data"]});

            const names = async (filters: object) => {
                const {Volumes} = await docker.listVolumes({filters} as any);

                return Volumes.map(({Name}: {Name: string}) => Name);
            };

            expect(await names({name: ["app"]})).toEqual(["app-data", "app-cache"]);
            expect(await names({name: ["^other$"]})).toEqual(["other"]);
            expect(await names({driver: ["local"]})).toHaveLength(3);
            expect(await names({driver: ["nfs"]})).toEqual([]);
            expect(await names({label: ["env"]})).toEqual(["app-data", "app-cache"]);
            expect(await names({label: ["env=prod"]})).toEqual(["app-cache"]);
            expect(await names({label: ["env=dev", "app"]})).toEqual(["app-data"]);
            expect(await names({dangling: ["false"]})).toEqual(["app-data"]);
            expect(await names({dangling: ["true"]})).toEqual(["app-cache", "other"]);

            const err = await catchError(docker.listVolumes({filters: {bogus: ["x"]}} as any));

            expect(err.statusCode).toBe(400);
            expect(err.json.message).toBe("invalid filter 'bogus'");
        });

        it("should prune only anonymous unused volumes by default", async (): Promise<void> => {
            const {docker} = await getContext();

            const anonymous = await createVolume(docker,{});
            const used = await createVolume(docker,{Labels: {}});

            await createVolume(docker,{Name: "named"});
            await create(docker, "user", {Mounts: [{Type: "volume", Source: used.Name, Target: "/data"}]});

            expect(await docker.pruneVolumes()).toEqual({
                VolumesDeleted: [anonymous.Name],
                SpaceReclaimed: 0
            });

            expect((await docker.listVolumes()).Volumes.map(({Name}: {Name: string}) => Name)).toEqual([used.Name, "named"]);
        });

        it("should prune named volumes with all=true and respect the label filter", async (): Promise<void> => {
            const {docker} = await getContext();

            await createVolume(docker,{Name: "keep", Labels: {tmp: "no"}});
            await createVolume(docker,{Name: "drop", Labels: {tmp: "yes"}});

            expect(await docker.pruneVolumes({filters: {label: ["tmp=yes"]}} as any)).toEqual({
                VolumesDeleted: [],
                SpaceReclaimed: 0
            });

            expect(await docker.pruneVolumes({filters: {label: ["tmp=yes"], all: ["true"]}} as any)).toEqual({
                VolumesDeleted: ["drop"],
                SpaceReclaimed: 0
            });

            expect((await docker.listVolumes()).Volumes.map(({Name}: {Name: string}) => Name)).toEqual(["keep"]);
        });

        it("should drop volumes on reset", async (): Promise<void> => {
            const modem = new ModemMock({mockFixtures: fixtures});
            const docker: any = new Docker({
                // @ts-ignore
                modem
            });

            await createVolume(docker,{Name: "data"});

            modem.reset();

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });
    });

    describe("container binds", () => {
        it("should create a missing named volume", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {Binds: ["data:/data"]});

            expect((await docker.getVolume("data").inspect()).Name).toBe("data");

            const info = await container.inspect();

            expect(info.HostConfig.Binds).toEqual(["data:/data"]);
            expect(info.Mounts).toEqual([{
                Type: "volume",
                Name: "data",
                Source: "/var/lib/docker/volumes/data/_data",
                Destination: "/data",
                Driver: "local",
                Mode: "z",
                RW: true,
                Propagation: ""
            }]);
        });

        it("should reuse an existing volume", async (): Promise<void> => {
            const {docker} = await getContext();

            const created = await createVolume(docker,{Name: "data", Labels: {a: "1"}});

            await create(docker, "c1", {Binds: ["data:/data"]});
            const container = await create(docker, "c2", {Binds: ["data:/other:ro"]});

            expect((await docker.listVolumes()).Volumes).toEqual([created]);

            const info = await container.inspect();

            expect(info.Mounts[0]).toMatchObject({Name: "data", Destination: "/other", Mode: "ro", RW: false});
        });

        it("should mount a host path without creating a volume", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {Binds: ["/host/dir:/data", "/host/other:/other:rw,z"]});
            const info = await container.inspect();

            expect(info.Mounts).toEqual([{
                Type: "bind",
                Source: "/host/dir",
                Destination: "/data",
                Mode: "",
                RW: true,
                Propagation: "rprivate"
            }, {
                Type: "bind",
                Source: "/host/other",
                Destination: "/other",
                Mode: "rw,z",
                RW: true,
                Propagation: "rprivate"
            }]);

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should reject invalid binds like Docker does", async (): Promise<void> => {
            const {docker} = await getContext();

            const bind = async (value: string) => catchError(create(docker, "c1", {Binds: [value]}));

            const noColon = await bind("justone");

            expect(noColon.statusCode).toBe(500);
            expect(noColon.json.message).toBe("mount denied: the source path \"justone\" doesn't contains colon");

            const relative = await bind("./rel:/data");

            expect(relative.statusCode).toBe(400);
            expect(relative.json.message).toContain("create ./rel: \"./rel\" includes invalid characters for a local volume name");

            const destination = await bind("data:dest");

            expect(destination.statusCode).toBe(500);
            expect(destination.json.message).toBe(
                "invalid volume specification: 'data:dest': invalid mount config for type \"volume\": invalid mount path: 'dest' mount path must be absolute"
            );

            const mode = await bind("data:/data:badopt");

            expect(mode.statusCode).toBe(500);
            expect(mode.json.message).toBe("invalid mode: badopt");

            const duplicate = await catchError(create(docker, "c1", {Binds: ["data:/data", "other:/data"]}));

            expect(duplicate.statusCode).toBe(400);
            expect(duplicate.json.message).toBe("Duplicate mount point: /data");

            expect((await docker.listVolumes()).Volumes).toEqual([]);
            expect(await docker.listContainers({all: true})).toEqual([]);
        });
    });

    describe("container mounts", () => {
        it("should create a missing volume with VolumeOptions", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {
                Mounts: [{
                    Type: "volume",
                    Source: "data",
                    Target: "/data",
                    ReadOnly: true,
                    VolumeOptions: {
                        Labels: {app: "test"},
                        DriverConfig: {
                            Name: "local",
                            Options: {type: "tmpfs", device: "tmpfs"}
                        }
                    }
                }]
            });

            const volume = await docker.getVolume("data").inspect();

            expect(volume.Labels).toEqual({app: "test"});
            expect(volume.Options).toEqual({type: "tmpfs", device: "tmpfs"});

            const info = await container.inspect();

            expect(info.HostConfig.Mounts).toHaveLength(1);
            expect(info.Mounts).toEqual([{
                Type: "volume",
                Name: "data",
                Source: "/var/lib/docker/volumes/data/_data",
                Destination: "/data",
                Driver: "local",
                Mode: "z",
                RW: false,
                Propagation: ""
            }]);
        });

        it("should ignore VolumeOptions of an existing volume", async (): Promise<void> => {
            const {docker} = await getContext();

            await createVolume(docker,{Name: "data", Labels: {a: "1"}});
            await create(docker, "c1", {
                Mounts: [{Type: "volume", Source: "data", Target: "/data", VolumeOptions: {Labels: {b: "2"}}}]
            });

            expect((await docker.getVolume("data").inspect()).Labels).toEqual({a: "1"});
        });

        it("should create an anonymous volume when the source is omitted", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {Mounts: [{Type: "volume", Target: "/anon"}]});
            const info = await container.inspect();

            expect(info.Mounts[0].Name).toMatch(/^[0-9a-f]{64}$/);
            expect(info.Mounts[0]).toMatchObject({Type: "volume", Destination: "/anon", Mode: "z", RW: true});
            expect((await docker.getVolume(info.Mounts[0].Name as string).inspect()).Labels).toEqual({
                "com.docker.volume.anonymous": ""
            });
        });

        it("should mount bind and tmpfs", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {
                Mounts: [
                    {Type: "bind", Source: "/host", Target: "/bind", ReadOnly: true, BindOptions: {Propagation: "rshared"}},
                    {Type: "tmpfs", Target: "/tmp2"}
                ]
            });

            expect((await container.inspect()).Mounts).toEqual([{
                Type: "bind",
                Source: "/host",
                Destination: "/bind",
                Mode: "",
                RW: false,
                Propagation: "rshared"
            }, {
                Type: "tmpfs",
                Source: "",
                Destination: "/tmp2",
                Mode: "",
                RW: true,
                Propagation: ""
            }]);
            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should reject invalid mounts like Docker does", async (): Promise<void> => {
            const {docker} = await getContext();

            const mount = async (value: object) => catchError(create(docker, "c1", {Mounts: [value]}));

            const type = await mount({Type: "bogus", Source: "x", Target: "/data"});

            expect(type.statusCode).toBe(400);
            expect(type.json.message).toBe("invalid mount config for type \"bogus\": mount type unknown");

            const target = await mount({Type: "volume", Source: "data"});

            expect(target.statusCode).toBe(400);
            expect(target.json.message).toBe("invalid mount config for type \"volume\": field Target must not be empty");

            const path = await mount({Type: "volume", Source: "data", Target: "data"});

            expect(path.statusCode).toBe(400);
            expect(path.json.message).toBe("invalid mount config for type \"volume\": invalid mount path: 'data' mount path must be absolute");

            const source = await mount({Type: "bind", Source: "rel", Target: "/data"});

            expect(source.statusCode).toBe(500);
            expect(source.json.message).toBe("rel is not an absolute path");

            const duplicate = await catchError(create(docker, "c1", {
                Binds: ["one:/same"],
                Mounts: [{Type: "volume", Source: "two", Target: "/same"}]
            }));

            expect(duplicate.statusCode).toBe(400);
            expect(duplicate.json.message).toBe("Duplicate mount point: /same");

            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });
    });

    describe("container volumes", () => {
        it("should create anonymous volumes for Config.Volumes", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {}, {Volumes: {"/anon": {}}});
            const info = await container.inspect();

            expect(info.Config.Volumes).toEqual({"/anon": {}});
            expect(info.Mounts).toEqual([{
                Type: "volume",
                Name: expect.stringMatching(/^[0-9a-f]{64}$/),
                Source: expect.stringMatching(/^\/var\/lib\/docker\/volumes\/[0-9a-f]{64}\/_data$/),
                Destination: "/anon",
                Driver: "local",
                Mode: "",
                RW: true,
                Propagation: ""
            }]);
        });

        it("should skip an anonymous volume whose path is already mounted", async (): Promise<void> => {
            const {docker} = await getContext();

            const container = await create(docker, "c1", {Binds: ["data:/data"]}, {Volumes: {"/data": {}}});

            expect((await container.inspect()).Mounts).toHaveLength(1);
            expect((await docker.listVolumes()).Volumes.map(({Name}: {Name: string}) => Name)).toEqual(["data"]);
        });

        it("should have no mounts by default", async (): Promise<void> => {
            const {docker} = await getContext();

            const info = await (await create(docker, "c1", {})).inspect();

            expect(info.Mounts).toEqual([]);
            expect(info.HostConfig.Binds).toBeNull();
            expect(info.Config.Volumes).toBeNull();
        });
    });

    describe("container removal", () => {
        it("should remove anonymous volumes only with v=true", async (): Promise<void> => {
            const {docker} = await getContext();

            await createVolume(docker,{Name: "named"});

            const keep = await create(docker, "keep", {Binds: ["named:/data"]}, {Volumes: {"/anon": {}}});
            const drop = await create(docker, "drop", {Binds: ["named:/data"]}, {Volumes: {"/anon": {}}});

            await keep.remove();

            expect((await docker.listVolumes()).Volumes).toHaveLength(3);

            await drop.remove({v: true});

            expect((await docker.listVolumes()).Volumes.map(({Name}: {Name: string}) => Name)).toContain("named");
            expect((await docker.listVolumes()).Volumes).toHaveLength(2);
        });
    });
});
