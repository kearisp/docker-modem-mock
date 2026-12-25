import {describe, it, expect} from "@jest/globals";
import {FileSystem} from "@wocker/helpers";
import {createDocker, readAll} from "../../test/createDocker";
import {Fixtures} from "../makes/Fixtures";
import type {Image} from "../types/Image";


describe("ImageController", () => {
    const fs = new FileSystem(`${__dirname}/../../fixtures`),
          fixture = fs.readJSON("records/v1/image/node/23.json"),
          hex = fixture.Id.slice(7),
          shortId = hex.slice(0, 12);

    const getContext = async () => {
        const context = await createDocker(),
              {modem, docker} = context;

        const add = (id: string, RepoTags: string[], rest: Partial<Image> = {}): string => {
            const Id = `sha256:${id.repeat(64).slice(0, 64)}`;

            modem["storage"].addImage({Id, RepoTags, Created: "2026-01-01T00:00:00Z", Size: 10, Config: {Cmd: ["sh"]}, ...rest});

            return Id;
        };

        const list = async (options: object = {}): Promise<string[]> => {
            return (await docker.listImages(options)).map(({RepoTags}: any) => RepoTags[0] ?? "<none>");
        };

        return {...context, add, list};
    };

    const notFound = (name: string) => ({statusCode: 404, json: {message: `No such image: ${name}`}});

    const conflict = (name: string, force: string, reason: string) => ({
        statusCode: 409,
        json: {message: `conflict: unable to delete ${name} (${force} be forced) - ${reason}`}
    });

    describe("inspect", () => {
        it("should show an image as it is recorded", async () => {
            const {docker} = await createDocker(),
                  image = docker.getImage("node:23"),
                  info = await image.inspect();

            expect(info).toEqual(fixture);

            info.Config.Env.length = 0;

            expect(await image.inspect()).toEqual(fixture);
        });

        it("should find an image by any of its names", async () => {
            const {docker, add} = await getContext(),
                  id = add("a", ["registry.local:5000/team/app:latest"]);

            for(const name of [
                "node:23", "library/node:23", "docker.io/node:23", "docker.io/library/node:23", "index.docker.io/library/node:23",
                fixture.RepoDigests[0], fixture.Id, hex, shortId, `sha256:${shortId}`
            ]) {
                expect([name, (await docker.getImage(name).inspect()).Id]).toEqual([name, fixture.Id]);
            }

            for(const name of ["registry.local:5000/team/app", "registry.local:5000/team/app:latest"]) {
                expect([name, (await docker.getImage(name).inspect()).Id]).toEqual([name, id]);
            }
        });

        it("should reject a missing image and a wrong name", async () => {
            const {docker, add} = await getContext(),
                  inspect = (name: string) => docker.getImage(name).inspect();

            add("ab", ["one:1"]);
            add("abc", ["two:1"]);

            await expect(inspect("node")).rejects.toMatchObject(notFound("node:latest"));
            await expect(inspect("library/node:1")).rejects.toMatchObject(notFound("node:1"));
            await expect(inspect("ghcr.io/team/app:1")).rejects.toMatchObject(notFound("ghcr.io/team/app:1"));
            await expect(inspect("sha256:123")).rejects.toMatchObject(notFound("sha256:123"));
            // Two ids begin like this
            await expect(inspect("ab")).rejects.toMatchObject(notFound("ab:latest"));
            await expect(inspect("Node")).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "invalid reference format: repository name (library/Node) must be lowercase"}
            });
            await expect(inspect("node:a:b")).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "invalid reference format"}
            });
        });

        it("should be the same on container create", async () => {
            const {docker, add} = await getContext();

            add("a", ["app:latest"]);

            for(const Image of ["app", "docker.io/library/node:23", shortId]) {
                expect((await (await docker.createContainer({Image})).inspect()).Config.Image).toBe(Image);
            }

            await expect(docker.createContainer({Image: "missing"})).rejects.toMatchObject(notFound("missing:latest"));
        });
    });

    describe("list", () => {
        it("should show the recorded data", async () => {
            const {docker} = await createDocker();

            expect(await docker.listImages()).toEqual([{
                Containers: -1,
                Created: Date.parse("2025-05-15T06:41:20Z") / 1000,
                Id: fixture.Id,
                Labels: null,
                ParentId: "",
                Descriptor: fixture.Descriptor,
                RepoDigests: fixture.RepoDigests,
                RepoTags: ["node:23"],
                SharedSize: -1,
                Size: fixture.Size
            }]);
        });

        it("should be sorted and filtered", async () => {
            const {add, list} = await getContext();

            // node:23 was created on 2025-05-15
            add("a", ["team/web:1"], {Created: "2026-01-02T00:00:00Z", Config: {Labels: {role: "web", url: "a=b"}}});
            add("b", ["db:1"], {Created: "2025-01-01T00:00:00Z", Config: {Labels: {role: "db"}}});
            add("c", [], {Created: new Date().toISOString()});

            const everything = ["<none>", "team/web:1", "node:23", "db:1"];

            const cases: [filters: object, names: string[]][] = [
                [{}, everything],
                [{reference: ["node"]}, ["node:23"]],
                [{reference: ["node:2*"]}, ["node:23"]],
                [{reference: ["n?de"]}, ["node:23"]],
                [{reference: ["web"]}, []],
                [{reference: ["*"]}, ["node:23", "db:1"]],
                [{reference: ["*/web", "db:1"]}, ["team/web:1", "db:1"]],
                [{reference: ["["]}, []],
                [{dangling: ["true"]}, ["<none>"]],
                [{dangling: ["false"]}, ["team/web:1", "node:23", "db:1"]],
                [{before: ["node:23"]}, ["db:1"]],
                [{since: [shortId]}, ["<none>", "team/web:1"]],
                [{until: ["2025-12-31"]}, ["node:23", "db:1"]],
                [{until: [`${Date.parse("2025-02-01") / 1000}`]}, ["db:1"]],
                [{until: ["1h30m"]}, ["team/web:1", "node:23", "db:1"]],
                [{label: ["role"]}, ["team/web:1", "db:1"]],
                [{label: ["role=web"]}, ["team/web:1"]],
                [{label: ["url=a=b"]}, ["team/web:1"]],
                [{"label!": ["role=web"]}, ["<none>", "node:23", "db:1"]]
            ];

            for(const [filters, names] of cases) {
                expect([filters, await list({filters})]).toEqual([filters, names]);
                expect([filters, await list({filters: JSON.stringify(filters)})]).toEqual([filters, names]);
            }
        });

        it.each([
            [{nope: ["1"]}, 400, "invalid filter 'nope'"],
            [{dangling: ["abc"]}, 400, "invalid filter 'dangling=[abc]'"],
            [{until: ["abc"]}, 400, "invalid value for 'until' filter: failed to parse value as time or duration: " +
                "invalid seconds \"abc\": invalid syntax"],
            [{before: ["missing"]}, 404, "No such image: missing:latest"],
            ["{", 400, "invalid filter"]
        ])("should reject %j", async (filters, statusCode, message) => {
            const {docker} = await createDocker();

            await expect(docker.listImages({filters})).rejects.toMatchObject({statusCode, json: {message}});
        });
    });

    describe("pull and build", () => {
        it("should not duplicate an image", async () => {
            const {docker, list} = await getContext(),
                  build = async () => readAll(await docker.buildImage({
                      context: fs.path("projects/test-project"),
                      src: ["Dockerfile"]
                  }, {t: "test-project:latest"}));

            await readAll(await docker.pull("node:23"));
            await build();
            await build();

            expect((await list()).sort()).toEqual(["node:23", "test-project:latest"]);
        });

        it("should move the tag to the new image", async () => {
            const {modem, docker, add} = await getContext(),
                  old = add("a", ["node:22", "keep:1"]),
                  container = await docker.createContainer({Image: "node:22"});

            await readAll(await docker.pull("node:22"));

            expect((await docker.getImage("node:22").inspect()).Id).not.toBe(old);
            expect(await docker.getImage(old).inspect()).toMatchObject({RepoTags: ["keep:1"], RepoDigests: [`keep@${old}`]});
            expect((await container.inspect()).Image).toBe(old);

            const [info] = await docker.listContainers({all: true});

            expect(info).toMatchObject({Image: old, ImageID: old});

            modem.registerFixtures(Fixtures.fromFS(fs));
            await readAll(await docker.pull("node:22"));
            expect(await docker.listImages()).toHaveLength(3);
        });
    });

    describe("tag", () => {
        it("should add a tag", async () => {
            const {docker} = await getContext(),
                  image = docker.getImage("node:23");

            await image.tag({repo: "registry.local/app", tag: "1"});
            await image.tag({repo: "registry.local/app", tag: "1"});
            await image.tag({repo: "app"});
            await image.tag({repo: "app:3"});

            expect(await docker.getImage("app").inspect()).toMatchObject({
                Id: fixture.Id,
                RepoTags: ["node:23", "registry.local/app:1", "app:latest", "app:3"],
                RepoDigests: [`node@${fixture.Id}`, `registry.local/app@${fixture.Id}`, `app@${fixture.Id}`]
            });
            expect(await docker.listImages()).toHaveLength(1);
        });

        it("should take the tag away from another image", async () => {
            const {docker, add} = await getContext(),
                  other = add("a", ["app:1"]);

            await docker.getImage("node:23").tag({repo: "app", tag: "1"});

            expect((await docker.getImage("app:1").inspect()).Id).toBe(fixture.Id);
            expect(await docker.getImage(other).inspect()).toMatchObject({RepoTags: [], RepoDigests: []});
        });

        it("should reject wrong names", async () => {
            const {docker} = await getContext(),
                  image = docker.getImage("node:23");

            await expect(docker.getImage("missing").tag({repo: "app"})).rejects.toMatchObject(notFound("missing:latest"));
            await expect(image.tag({repo: "app", tag: "a b"})).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "invalid tag format"}
            });
            await expect(image.tag({repo: "App"})).rejects.toMatchObject({statusCode: 400});
            await image.tag({});

            expect((await image.inspect()).RepoTags).toEqual(["node:23"]);
        });
    });

    describe("remove", () => {
        it("should remove the tags first and the image with the last one", async () => {
            const {docker, add} = await getContext(),
                  id = add("a", ["app:1", "app:latest"]);

            expect(await docker.getImage("app").remove()).toEqual([{Untagged: "app:latest"}]);
            expect((await docker.getImage(id).inspect()).RepoDigests).toEqual([`app@${id}`]);
            expect(await docker.getImage("docker.io/library/app:1").remove()).toEqual([{Untagged: "app:1"}, {Deleted: id}]);
            await expect(docker.getImage(id).inspect()).rejects.toMatchObject(notFound(id));
            await expect(docker.getImage("app").remove()).rejects.toMatchObject(notFound("app:latest"));
            await expect(docker.getImage("app").remove({force: true})).rejects.toMatchObject({statusCode: 404});
        });

        it("should remove an image with several tags by its id only with force", async () => {
            const {docker, add} = await getContext(),
                  id = add("a", ["app:1", "web:1"]);

            await expect(docker.getImage(id).remove()).rejects.toMatchObject(
                conflict("aaaaaaaaaaaa", "must", "image is referenced in multiple repositories")
            );
            expect(await docker.getImage("aaaaaaaaaaaa").remove({force: true})).toEqual([
                {Untagged: "app:1"},
                {Untagged: "web:1"},
                {Deleted: id}
            ]);
        });

        it("should protect the image of a stopped container", async () => {
            const {docker, create} = await getContext(),
                  container = await create("app"),
                  user = container.id.slice(0, 12);

            await docker.getImage("node:23").tag({repo: "other", tag: "1"});
            expect(await docker.getImage("other:1").remove()).toEqual([{Untagged: "other:1"}]);

            await expect(docker.getImage("node:23").remove()).rejects.toMatchObject(
                conflict("node:23", "must", `container ${user} is using its referenced image ${shortId}`)
            );
            await expect(docker.getImage(fixture.Id).remove()).rejects.toMatchObject(
                conflict(shortId, "must", `image is being used by stopped container ${user}`)
            );

            expect(await docker.getImage("node:23").remove({force: true})).toEqual([{Untagged: "node:23"}]);
            expect(await docker.getImage(fixture.Id).inspect()).toMatchObject({RepoTags: [], RepoDigests: []});

            const [info] = await docker.listContainers({all: true});

            expect(info).toMatchObject({Image: fixture.Id, ImageID: fixture.Id});

            await container.remove();
            expect(await docker.getImage(fixture.Id).remove()).toEqual([{Deleted: fixture.Id}]);
        });

        it("should protect the image of a running container", async () => {
            const {docker, run} = await getContext(),
                  user = (await run("app")).id.slice(0, 12),
                  error = conflict(shortId, "cannot", `image is being used by running container ${user}`);

            await expect(docker.getImage(fixture.Id).remove()).rejects.toMatchObject(error);
            await expect(docker.getImage(fixture.Id).remove({force: true})).rejects.toMatchObject(error);
            await expect(docker.getImage("node:23").remove()).rejects.toMatchObject({statusCode: 409});
            expect(await docker.getImage("node:23").remove({force: true})).toEqual([{Untagged: "node:23"}]);
        });
    });

    describe("prune", () => {
        it("should remove only the images without tags by default", async () => {
            const {docker, add, list} = await getContext(),
                  id = add("a", []),
                  used = add("b", []);

            await docker.createContainer({Image: used});

            expect(await docker.pruneImages()).toEqual({ImagesDeleted: [{Deleted: id}], SpaceReclaimed: 10});
            expect(await docker.pruneImages()).toEqual({ImagesDeleted: null, SpaceReclaimed: 0});
            expect((await list()).sort()).toEqual(["<none>", "node:23"]);
        });

        it("should remove all the unused images", async () => {
            const {docker, create, add, list} = await getContext(),
                  id = add("a", ["app:1", "app:2"]);

            await create("app");

            expect(await docker.pruneImages({filters: {dangling: ["false"]}})).toEqual({
                ImagesDeleted: [{Untagged: "app:1"}, {Untagged: "app:2"}, {Deleted: id}],
                SpaceReclaimed: 10
            });
            expect(await list()).toEqual(["node:23"]);
        });

        it("should support the filters", async () => {
            const {docker, add, list} = await getContext(),
                  prune = async (filters: object) => {
                      const {ImagesDeleted} = await docker.pruneImages({filters: {dangling: ["false"], ...filters}});

                      return (ImagesDeleted || []).flatMap(({Untagged}: any) => Untagged ?? []);
                  };

            add("a", ["web:1"], {Config: {Labels: {role: "web"}}});
            add("b", ["db:1"], {Config: {Labels: {role: "db"}}});

            expect(await prune({label: ["role=web"]})).toEqual(["web:1"]);
            expect(await prune({until: ["2025-12-31"]})).toEqual(["node:23"]);
            expect(await prune({"label!": ["role"]})).toEqual([]);
            expect(await list()).toEqual(["db:1"]);

            await expect(prune({reference: ["db"]})).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "invalid filter 'reference'"}
            });
        });
    });
});
