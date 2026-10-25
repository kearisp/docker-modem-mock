import {describe, it, expect} from "@jest/globals";
import Docker from "dockerode";
import {readAll} from "../../test/createDocker";
import {ModemMock} from "./ModemMock";


describe("ImageManager", () => {
    // No fixtures at all
    const getContext = () => {
        const modem = new ModemMock(),
              docker: any = new Docker({modem} as any);

        const pull = async (name: string): Promise<object[]> => {
            const lines = (await readAll(await docker.pull(name))).toString().trim().split("\n");

            return lines.map((line) => JSON.parse(line));
        };

        return {modem, docker, pull};
    };

    it("should let a container be created without fixtures", async () => {
        const {modem, docker} = getContext(),
              id = modem.images.add("app"),
              container = await docker.createContainer({Image: "app"});

        await container.start();

        expect(id).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(await container.inspect()).toMatchObject({Image: id, Path: "sh", Config: {Image: "app"}});
        expect(await docker.getImage("app").inspect()).toMatchObject({
            Id: id,
            RepoTags: ["app:latest"],
            RepoDigests: [`app@${id}`],
            Architecture: "amd64",
            Os: "linux",
            Size: 0,
            Config: {Cmd: ["sh"]}
        });
    });

    it("should use the options", async () => {
        const {modem, docker} = getContext(),
              options = {
                  Id: "a".repeat(64),
                  Created: "2025-01-01T00:00:00Z",
                  Size: 100,
                  Config: {Entrypoint: ["npm"], Env: ["A=1"], Labels: {role: "web"}}
              };

        expect(modem.images.add("registry.local:5000/team/app:1", options)).toBe(`sha256:${options.Id}`);
        options.Config.Labels.role = "changed";

        expect(await docker.listImages({filters: {label: ["role=web"]}})).toMatchObject([{
            Id: `sha256:${options.Id}`,
            RepoTags: ["registry.local:5000/team/app:1"],
            Created: Date.parse("2025-01-01") / 1000,
            Size: 100
        }]);

        const info = await (await docker.createContainer({Image: "registry.local:5000/team/app:1", Cmd: ["start"]})).inspect();

        expect(info).toMatchObject({Path: "npm", Args: ["start"], Config: {Env: ["A=1"], Labels: {role: "web"}}});
    });

    it("should leave an image without a command when asked", async () => {
        const {modem, docker} = getContext();

        modem.images.add("app", {Config: {Cmd: null}});

        await expect(docker.createContainer({Image: "app"})).rejects.toMatchObject({
            statusCode: 400,
            json: {message: "no command specified"}
        });
    });

    it("should replace an image with the same name or id", async () => {
        const {modem, docker} = getContext(),
              first = modem.images.add("app"),
              second = modem.images.add("app");

        expect((await docker.getImage("app").inspect()).Id).toBe(second);
        expect((await docker.getImage(first).inspect()).RepoTags).toEqual([]);

        modem.images.add("other", {Id: second, Size: 5});

        expect(await docker.getImage("app").inspect()).toMatchObject({Id: second, Size: 5, RepoTags: ["app:latest", "other:latest"]});
        expect(await docker.listImages()).toHaveLength(2);
    });

    it("should reject a wrong name", () => {
        const {modem} = getContext();

        expect(() => modem.images.add("App")).toThrow("must be lowercase");
        expect(() => modem.images.add(`app@sha256:${"a".repeat(64)}`)).toThrow("must not have a digest");
    });

    it("should be cleared on reset", async () => {
        const {modem, docker} = getContext();

        modem.images.add("app");
        modem.reset();

        expect(await docker.listImages()).toEqual([]);
    });

    it("should let an image be pulled without a fixture", async () => {
        const {modem, docker, pull} = getContext(),
              id = modem.images.add("app:1");

        modem.images.add("ghcr.io/team/app", {Id: id});

        expect(await pull("app:1")).toEqual([
            {status: "Pulling from library/app", id: "1"},
            {status: `Digest: ${id}`},
            {status: "Status: Image is up to date for app:1"}
        ]);
        expect(await pull("ghcr.io/team/app")).toEqual([
            {status: "Pulling from team/app", id: "latest"},
            {status: `Digest: ${id}`},
            {status: "Status: Image is up to date for ghcr.io/team/app:latest"}
        ]);
        expect((await pull(`app@${id}`))[2]).toEqual({status: `Status: Image is up to date for app@${id}`});
        expect(await docker.listImages()).toHaveLength(1);

        const events = await new Promise((resolve, reject) => {
            docker.pull("app:1").then((stream: any) => {
                modem.followProgress(stream, (err: Error | null, result: any[]) => err ? reject(err) : resolve(result));
            });
        });

        expect(events).toHaveLength(3);
    });

    it("should name the missing fixture", async () => {
        const {docker, pull} = getContext();

        await expect(pull("team/app:1")).rejects.toMatchObject({
            statusCode: 404,
            json: {
                message: "Fixture \"records/v1/pull/team/app/1.jsonl\" not found, record it with ModemRecorder " +
                    "or add the image with modem.images.add()"
            }
        });

        for(const version of ["1", "2"]) {
            await expect(docker.buildImage(`${__dirname}/../../package.json`, {t: "app", version})).rejects.toMatchObject({
                statusCode: 500,
                json: {message: `Fixture "records/v1/build-${version}/app/latest.jsonl" not found, record it with ModemRecorder`}
            });
        }
    });
});
