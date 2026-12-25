import {describe, it, expect} from "@jest/globals";
import {FileSystem} from "@wocker/helpers";
import type {Duplex} from "stream";
import {createDocker, readAll} from "../../test/createDocker";


describe("SessionController", () => {
    it("should open a stream that can be written and read", async () => {
        const {modem} = await createDocker();

        const stream = await new Promise<Duplex>((resolve, reject) => {
            modem.dial({
                method: "POST",
                path: "/session",
                hijack: true,
                statusCodes: {200: true, 500: "server error"}
            } as any, (err, result: any) => err ? reject(err) : resolve(result));
        });

        const result = readAll(stream);

        stream.write("ping");
        stream.end("last");

        expect((await result).length).toBe(0);
    });

    it("should let BuildKit build an image", async () => {
        const {docker} = await createDocker(),
              fs = new FileSystem(`${__dirname}/../../fixtures/projects/test-project`);

        const stream = await docker.buildImage({
            context: fs.path(),
            src: ["Dockerfile"]
        }, {
            t: "test-project:latest",
            version: "2"
        });

        expect((await readAll(stream)).length).toBeGreaterThan(0);
        expect((await docker.getImage("test-project:latest").inspect()).RepoTags).toEqual(["test-project:latest"]);
    });
});
