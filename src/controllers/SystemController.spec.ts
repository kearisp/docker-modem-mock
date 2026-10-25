import {describe, it, expect} from "@jest/globals";
import {createDocker} from "../../test/createDocker";


describe("SystemController", () => {
    it.each([undefined, "v1.48"])("should answer ping with the API version %s", async (version) => {
        const {docker} = await createDocker({version}),
              result = await docker.ping();

        expect(Buffer.isBuffer(result)).toBe(true);
        expect(result.toString()).toBe("OK");
    });

    it("should show the version", async () => {
        const {docker} = await createDocker(),
              version = await docker.version();

        expect(version).toMatchObject({
            Version: "29.6.1",
            ApiVersion: "1.55",
            MinAPIVersion: "1.40",
            Os: "linux",
            Arch: "amd64"
        });
        expect(version.Components.map(({Name}: any) => Name)).toEqual(["Engine", "containerd", "runc", "docker-init"]);

        version.Components.length = 0;
        expect((await docker.version()).Components).toHaveLength(4);
    });

    it("should count containers and images", async () => {
        const {modem, docker, create, run} = await createDocker();

        await create("created");
        await run("running");
        await (await run("paused")).pause();
        await (await run("exited")).stop();

        expect(await docker.info()).toMatchObject({
            Containers: 4,
            ContainersRunning: 1,
            ContainersPaused: 1,
            ContainersStopped: 2,
            Images: 1,
            OSType: "linux",
            Architecture: "x86_64",
            ServerVersion: "29.6.1",
            Swarm: {LocalNodeState: "inactive"}
        });

        modem.reset();

        expect(await docker.info()).toMatchObject({Containers: 0, Images: 0});
    });

    describe("unsupported methods", () => {
        it.each([undefined, "v1.48"])("should fail with 501 with the API version %s", async (version) => {
            const {docker, run} = await createDocker({version}),
                  container = await run("app"),
                  requests: [request: Promise<unknown>, route: string][] = [
                      [container.top({ps_args: "aux"}), `GET /containers/${container.id}/top`],
                      [container.update({Memory: 1}), `POST /containers/${container.id}/update`],
                      [docker.getImage("node:23").push(), "POST /images/node:23/push"],
                      [docker.df(), "GET /system/df"],
                      [docker.getEvents(), "GET /events"]
                  ];

            for(const [request, route] of requests) {
                const message = `docker-modem-mock doesn't support ${route}`;

                await expect(request).rejects.toMatchObject({
                    statusCode: 501,
                    json: {message},
                    message: expect.stringContaining(message)
                });
            }
        });
    });
});
