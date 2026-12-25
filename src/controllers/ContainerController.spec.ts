import {describe, it, expect} from "@jest/globals";
import {hostname} from "os";
import {Writable} from "stream";
import {createDocker, frame, readAll} from "../../test/createDocker";
import type {ModemMock} from "../makes/ModemMock";
import type {Image} from "../types/Image";


describe("ContainerController", () => {
    describe("lookup", () => {
        it("should find a container by id, name and the beginning of an id", async () => {
            const {docker, create} = await createDocker(),
                  {id} = await create("app");

            for(const key of [id, "app", "/app", id.slice(0, 12)]) {
                expect((await docker.getContainer(key).inspect()).Id).toBe(id);
            }

            await expect(docker.getContainer("ap").inspect()).rejects.toMatchObject({statusCode: 404});
        });

        it("should prefer a name to the beginning of an id", async () => {
            const {docker, create} = await createDocker(),
                  other = await create("other"),
                  named = await create(other.id.slice(0, 12));

            expect((await docker.getContainer(other.id.slice(0, 12)).inspect()).Id).toBe(named.id);
        });

        it("should reject an ambiguous beginning of an id", async () => {
            const {modem, docker, create} = await createDocker(),
                  prefixes: string[] = [];

            // Ids are hexadecimal, so at least two of 17 begin with the same character
            for(let i = 0; i < 17; i++) {
                prefixes.push((await create(`app-${i}`)).id[0]);
            }

            const prefix = prefixes.find((char, index) => prefixes.indexOf(char) !== index) as string;

            await expect(docker.getContainer(prefix).inspect()).rejects.toMatchObject({
                statusCode: 400,
                json: {message: `multiple IDs found with provided prefix: ${prefix}`}
            });
            expect(() => modem.containers.exit(prefix)).toThrow("multiple IDs found");
        });

        it("should be the same for the control of containers", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app", {Tty: true}),
                  shortId = container.id.slice(0, 12);

            modem.containers.log(shortId, {stdout: "ready\n"});
            modem.containers.exit(shortId, 3);

            expect((await container.logs({stdout: true})).toString()).toBe("ready\n");
            expect(await container.wait()).toEqual({StatusCode: 3});
        });
    });

    describe("name", () => {
        const conflict = (name: string, id: string, prefix: string = "") => ({
            statusCode: 409,
            json: {
                message: `${prefix}Conflict. The container name "/${name}" is already in use by container "${id}". ` +
                    "You have to remove (or rename) that container to be able to reuse that name."
            }
        });

        it("should be generated when it's not set", async () => {
            const {docker} = await createDocker(),
                  names = new Set<string>();

            for(let i = 0; i < 5; i++) {
                const container = await docker.createContainer({Image: "node:23"}),
                      {Name} = await container.inspect();

                expect(Name).toMatch(/^\/[a-z]+_[a-z]+\d*$/);
                names.add(Name);
            }

            expect(names.size).toBe(5);
        });

        it("should be unique", async () => {
            const {docker, create} = await createDocker(),
                  app = await create("app");

            await expect(create("app", {HostConfig: {Binds: ["data:/data"]}})).rejects.toMatchObject(conflict("app", app.id));
            await expect(create("/app")).rejects.toMatchObject(conflict("app", app.id));

            expect(await docker.listContainers({all: true})).toHaveLength(1);
            expect((await docker.listVolumes()).Volumes).toEqual([]);

            await app.remove();

            expect((await (await create("/app")).inspect()).Name).toBe("/app");
        });

        it.each(["a", "my app", "-app", "app/web"])("should reject %j", async (name) => {
            const {create} = await createDocker(),
                  app = await create("app");

            await expect(create(name)).rejects.toMatchObject({
                statusCode: 400,
                json: {message: `Invalid container name (${name}), only [a-zA-Z0-9][a-zA-Z0-9_.-] are allowed`}
            });
            await expect(app.rename({name})).rejects.toMatchObject({
                statusCode: 400,
                json: {
                    message: `Error when allocating new name: Invalid container name (/${name}), ` +
                        "only [a-zA-Z0-9][a-zA-Z0-9_.-] are allowed"
                }
            });
        });

        it("should be checked on rename", async () => {
            const {modem, docker, create} = await createDocker(),
                  app = await create("app"),
                  other = await create("other");

            await expect(app.rename({name: "other"})).rejects.toMatchObject(
                conflict("other", other.id, "Error when allocating new name: ")
            );
            await expect(app.rename({name: "app"})).rejects.toMatchObject({statusCode: 400});
            await expect(app.rename({name: ""})).rejects.toMatchObject({statusCode: 400});
            await expect(app.rename({})).rejects.toMatchObject({statusCode: 400});

            expect((await app.inspect()).Name).toBe("/app");

            await app.rename({name: "/web"});

            expect((await docker.getContainer("web").inspect()).Id).toBe(app.id);
            await expect(docker.getContainer("app").inspect()).rejects.toMatchObject({statusCode: 404});

            await app.start();
            modem.containers.exit("web");
            await create("app");
        });
    });

    describe("inspect", () => {
        const imageEnv = [
            "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "NODE_VERSION=23.11.1",
            "YARN_VERSION=1.22.22"
        ];

        const addImage = (modem: ModemMock, Config: Image["Config"]) => {
            modem["storage"].addImage({
                Id: "sha256:custom",
                RepoTags: ["custom:1"],
                Created: "2026-01-01T00:00:00Z",
                Config
            });
        };

        it("should show the defaults of the image", async () => {
            const {create} = await createDocker(),
                  container = await create("app"),
                  {Path, Args, Config, HostConfig, Image} = await container.inspect();

            expect(Path).toBe("docker-entrypoint.sh");
            expect(Args).toEqual(["node"]);
            expect(Image).toMatch(/^sha256:/);
            expect(Config).toEqual({
                Hostname: container.id.slice(0, 12),
                Domainname: "",
                User: "",
                AttachStdin: false,
                AttachStdout: false,
                AttachStderr: false,
                Tty: false,
                OpenStdin: false,
                StdinOnce: false,
                Env: imageEnv,
                Cmd: ["node"],
                Entrypoint: ["docker-entrypoint.sh"],
                Image: "node:23",
                ExposedPorts: {},
                Volumes: null,
                WorkingDir: "",
                Labels: {}
            });
            expect(HostConfig).toMatchObject({
                NetworkMode: "bridge",
                RestartPolicy: {Name: "no", MaximumRetryCount: 0},
                AutoRemove: false,
                Memory: 0,
                ExtraHosts: null,
                ShmSize: 67108864
            });
        });

        it("should show the values from the request", async () => {
            const {create} = await createDocker(),
                  params = {
                      Env: ["PATH=/x", "A=1", "EMPTY="],
                      Cmd: ["npm", "start"],
                      WorkingDir: "/srv",
                      Hostname: "h",
                      User: "0",
                      StopSignal: "SIGINT",
                      StopTimeout: 5,
                      Tty: true,
                      OpenStdin: true,
                      AttachStdout: true,
                      Healthcheck: {Test: ["NONE"]},
                      Labels: {role: "web"}
                  },
                  container = await create("app", {
                      ...params,
                      HostConfig: {
                          RestartPolicy: {Name: "always"},
                          Memory: 100,
                          ExtraHosts: ["a:1.1.1.1"],
                          CapAdd: ["NET_ADMIN"],
                          AutoRemove: false,
                          IpcMode: "",
                          Dns: undefined
                      }
                  }),
                  {Path, Args, Config, HostConfig} = await container.inspect();

            expect([Path, ...Args]).toEqual(["docker-entrypoint.sh", "npm", "start"]);
            expect(Config).toMatchObject({
                ...params,
                Env: ["PATH=/x", "A=1", "EMPTY=", "NODE_VERSION=23.11.1", "YARN_VERSION=1.22.22"]
            });
            expect(HostConfig).toMatchObject({
                RestartPolicy: {Name: "always", MaximumRetryCount: 0},
                Memory: 100,
                MemorySwap: 200,
                ExtraHosts: ["a:1.1.1.1"],
                CapAdd: ["NET_ADMIN"],
                IpcMode: "private",
                Dns: null
            });
        });

        it.each([
            {params: {Entrypoint: ["sh", "-c"]}, Entrypoint: ["sh", "-c"], Cmd: null, command: ["sh", "-c"]},
            {params: {Entrypoint: ["sh"], Cmd: ["ls"]}, Entrypoint: ["sh"], Cmd: ["ls"], command: ["sh", "ls"]},
            {params: {Entrypoint: [""], Cmd: ["ls"]}, Entrypoint: null, Cmd: ["ls"], command: ["ls"]},
            {params: {Entrypoint: [], Cmd: []}, Entrypoint: [], Cmd: ["node"], command: ["node"]}
        ])("should resolve the command of $params", async ({params, Entrypoint, Cmd, command}) => {
            const {create} = await createDocker(),
                  {Path, Args, Config} = await (await create("app", params)).inspect();

            expect(Config).toMatchObject({Entrypoint, Cmd});
            expect([Path, ...Args]).toEqual(command);
        });

        it("should take the rest of the config from the image", async () => {
            const {modem, docker} = await createDocker();

            addImage(modem, {
                User: "app",
                WorkingDir: "/app",
                Labels: {a: "1", b: "1"},
                Healthcheck: {Test: ["CMD", "true"], Retries: 3},
                StopSignal: "SIGQUIT"
            });

            const container = await docker.createContainer({
                Image: "custom:1",
                Cmd: ["ls"],
                Labels: {b: "2"},
                Healthcheck: {Retries: 5}
            });

            const {Path, Args, Config} = await container.inspect();

            expect([Path, Args]).toEqual(["ls", []]);
            expect(Config).toMatchObject({
                User: "app",
                WorkingDir: "/app",
                Env: [],
                Cmd: ["ls"],
                Entrypoint: null,
                Labels: {a: "1", b: "2"},
                Healthcheck: {Test: ["CMD", "true"], Retries: 5},
                StopSignal: "SIGQUIT"
            });
        });

        it("should reject a wrong command", async () => {
            const {modem, docker, create} = await createDocker(),
                  wrongType = (value: string, field: string) => ({
                      statusCode: 400,
                      json: {
                          message: `invalid JSON: json: cannot unmarshal ${value} into Go struct field CreateRequest.Config.${field}`
                      }
                  });

            await expect(create("app", {Cmd: "ls"})).rejects.toMatchObject(wrongType("string", "Cmd of type []string"));
            await expect(create("app", {Cmd: [1]})).rejects.toMatchObject(wrongType("number", "Cmd of type string"));
            await expect(create("app", {Entrypoint: "ls"})).rejects.toMatchObject(
                wrongType("string", "Entrypoint of type []string")
            );

            const noCommand = {statusCode: 400, json: {message: "no command specified"}};

            await expect(create("app", {Entrypoint: [""], Cmd: []})).rejects.toMatchObject(noCommand);

            addImage(modem, {});

            await expect(docker.createContainer({
                Image: "custom:1",
                HostConfig: {Binds: ["data:/data"]}
            })).rejects.toMatchObject(noCommand);
            expect((await docker.listVolumes()).Volumes).toEqual([]);
        });

        it("should use the name of the host in its network", async () => {
            const {create} = await createDocker(),
                  container = await create("app", {HostConfig: {NetworkMode: "host"}});

            expect((await container.inspect()).Config.Hostname).toBe(hostname());
        });

        it("should not depend on the changes of the request and the response", async () => {
            const {create} = await createDocker(),
                  params = {Env: ["A=1"], HostConfig: {ExtraHosts: ["a:1.1.1.1"]}},
                  container = await create("app", params);

            params.Env.push("B=1");
            params.HostConfig.ExtraHosts.push("b:1.1.1.1");

            const info = await container.inspect();

            info.Config.Env.length = 0;
            info.HostConfig.ExtraHosts.length = 0;

            const {Config, HostConfig} = await container.inspect();

            expect(Config.Env).toEqual(["A=1", ...imageEnv]);
            expect(HostConfig.ExtraHosts).toEqual(["a:1.1.1.1"]);
        });
    });

    it("should show the image, the command and the creation time in the list", async () => {
        const {docker, create} = await createDocker(),
              before = Math.floor(Date.now() / 1000),
              container = await create("app", {Cmd: ["sh", "-c", "echo 1"]}),
              [info] = await docker.listContainers({all: true});

        expect(info).toMatchObject({
            Image: "node:23",
            ImageID: (await container.inspect()).Image,
            Command: "docker-entrypoint.sh sh -c 'echo 1'"
        });
        expect(Number.isInteger(info.Created)).toBe(true);
        expect(info.Created).toBeGreaterThanOrEqual(before);
        expect(info.Created).toBeLessThanOrEqual(Date.now() / 1000);
    });

    describe("list", () => {
        const getContext = async () => {
            const context = await createDocker(),
                  {docker, modem, create, run} = context,
                  network = await docker.createNetwork({Name: "backend"});

            // From the oldest to the newest: running, exited with 3, created
            const web = await run("web-1", {Labels: {role: "web", url: "a=b"}, HostConfig: {NetworkMode: "backend"}}),
                  job = await run("job", {Labels: {role: "job"}, HostConfig: {Binds: ["data:/data"]}}),
                  db = await create("web-db", {Labels: {role: "db"}});

            modem.containers.exit("job", 3);

            const list = async (options: object = {}): Promise<string[]> => {
                return (await docker.listContainers(options)).map(({Names}: any) => Names[0].slice(1));
            };

            return {...context, network, web, job, db, list};
        };

        it("should go from the newest to the oldest", async () => {
            const {list} = await getContext();

            expect(await list()).toEqual(["web-1"]);
            expect(await list({all: true})).toEqual(["web-db", "job", "web-1"]);
            expect(await list({all: false})).toEqual(["web-1"]);
        });

        it("should be limited", async () => {
            const {list} = await getContext();

            expect(await list({limit: 2})).toEqual(["web-db", "job"]);
            expect(await list({limit: 1, filters: {name: ["web"]}})).toEqual(["web-db"]);
            expect(await list({limit: 0})).toEqual(["web-1"]);
            expect(await list({limit: -1})).toEqual(["web-1"]);
            await expect(list({limit: "abc"})).rejects.toMatchObject({statusCode: 400});
        });

        it("should be filtered", async () => {
            const {docker, web, job, db, network, list} = await getContext(),
                  imageId = (await web.inspect()).Image,
                  everything = ["web-db", "job", "web-1"];

            const cases: [filters: object, names: string[]][] = [
                [{name: ["web"]}, ["web-db", "web-1"]],
                [{name: ["^/web-1$"]}, ["web-1"]],
                [{name: ["^job$", "db"]}, ["web-db", "job"]],
                [{name: ["WEB"]}, []],
                [{name: ["["]}, []],
                [{id: [web.id.slice(0, 20), job.id]}, ["job", "web-1"]],
                [{id: [web.id.slice(1)]}, []],
                [{network: ["backend"]}, ["web-1"]],
                [{network: [network.id]}, ["web-1"]],
                [{network: ["back"]}, []],
                [{volume: ["data"]}, ["job"]],
                [{volume: ["/data"]}, ["job"]],
                [{volume: ["dat"]}, []],
                [{ancestor: ["node:23"]}, everything],
                [{ancestor: [imageId]}, everything],
                [{ancestor: [imageId.slice(7, 19)]}, everything],
                [{ancestor: ["node"]}, []],
                [{exited: ["3"]}, ["job"]],
                [{exited: ["0"]}, []],
                [{before: ["web-db"]}, ["job", "web-1"]],
                [{since: [web.id]}, ["web-db", "job"]],
                [{before: [db.id], since: ["web-1"]}, ["job"]],
                [{label: ["role"]}, everything],
                [{label: ["role=web"]}, ["web-1"]],
                [{label: ["url=a=b"]}, ["web-1"]],
                [{label: ["role", "url"]}, ["web-1"]],
                [{name: ["web"], label: ["role=db"]}, ["web-db"]],
                [{name: {job: true}}, ["job"]],
                [{name: []}, everything]
            ];

            for(const [filters, names] of cases) {
                expect([filters, await list({all: true, filters})]).toEqual([filters, names]);
                expect([filters, await list({all: true, filters: JSON.stringify(filters)})]).toEqual([filters, names]);
            }

            await docker.getImage("node:23").remove({force: true});
            expect(await list({all: true, filters: {ancestor: [imageId]}})).toEqual(everything);
        });

        it("should count the stopped containers only with the status filter", async () => {
            const {list} = await getContext();

            expect(await list({filters: {status: ["exited", "created"]}})).toEqual(["web-db", "job"]);
            expect(await list({filters: {exited: ["3"]}})).toEqual([]);
            expect(await list({filters: {before: ["web-db"]}})).toEqual(["web-1"]);
        });

        it.each([
            [{nope: ["1"]}, 400, "invalid filter 'nope'"],
            [{status: ["nope"]}, 400, "invalid filter 'status=nope': invalid value for state (nope): " +
                "must be one of created, running, paused, restarting, removing, exited, dead"],
            [{exited: ["abc"]}, 400, "invalid filter 'exited=abc': strconv.Atoi: parsing \"abc\": invalid syntax"],
            [{before: ["missing"]}, 404, "No such container: missing"],
            [{name: "web"}, 400, "invalid filter"],
            ["{", 400, "invalid filter"],
            [{health: ["none"]}, 501, "docker-modem-mock doesn't support the filter 'health'"]
        ])("should reject %j", async (filters, statusCode, message) => {
            const {docker} = await createDocker();

            await expect(docker.listContainers({all: true, filters})).rejects.toMatchObject({statusCode, json: {message}});
        });

        it("should describe the status", async () => {
            const {docker, create} = await createDocker(),
                  container = await create("app"),
                  getStatus = async () => (await docker.listContainers({all: true}))[0].Status;

            expect(await getStatus()).toBe("Created");

            await container.start();
            expect(await getStatus()).toBe("Up Less than a second");

            await container.pause();
            expect(await getStatus()).toBe("Up Less than a second (Paused)");

            await container.unpause();
            await container.kill();
            expect(await getStatus()).toBe("Exited (137) Less than a second ago");
        });
    });

    describe("AutoRemove", () => {
        const params = {Volumes: {"/anon": {}}, HostConfig: {AutoRemove: true, Binds: ["data:/data"]}};

        it.each([
            ["stop", 0],
            ["kill", 137]
        ])("should remove the container after %s", async (method, StatusCode) => {
            const {docker, run} = await createDocker(),
                  container = await run("app", params),
                  waits = ["not-running", "next-exit", "removed"].map((condition) => container.wait({condition}));

            expect((await docker.listVolumes()).Volumes).toHaveLength(2);

            await container[method]();

            expect(await Promise.all(waits)).toEqual([{StatusCode}, {StatusCode}, {StatusCode}]);
            expect(await docker.listContainers({all: true})).toEqual([]);
            expect((await docker.listVolumes()).Volumes).toEqual([expect.objectContaining({Name: "data"})]);
            await expect(container.inspect()).rejects.toMatchObject({statusCode: 404});
        });

        it("should remove the container that exits by itself", async () => {
            const {modem, docker, create} = await createDocker(),
                  container = await create("job", params),
                  wait = container.wait({condition: "removed"});

            modem.containers.onStart("job", {stdout: "done", exitCode: 3});
            await container.start();

            expect(await wait).toEqual({StatusCode: 3});
            expect(await docker.listContainers({all: true})).toEqual([]);

            await create("job");
        });

        it("should remove the container after modem.containers.exit()", async () => {
            const {modem, docker, run} = await createDocker();

            await run("app", params);
            modem.containers.exit("app", 1);

            expect(await docker.listContainers({all: true})).toEqual([]);
        });

        it("should keep the container on restart", async () => {
            const {docker, run} = await createDocker(),
                  container = await run("app", params);

            await container.restart();

            expect((await container.inspect()).State.Status).toBe("running");
            expect((await docker.listVolumes()).Volumes).toHaveLength(2);

            await container.stop();

            expect(await docker.listContainers({all: true})).toEqual([]);
        });

        it("should remove the container that fails to start", async () => {
            const {modem, docker, create, run} = await createDocker(),
                  ports = {PortBindings: {"80/tcp": [{HostPort: "80"}]}},
                  web = await run("web", {HostConfig: ports}),
                  conflict = await create("conflict", {HostConfig: {...ports, AutoRemove: true}}),
                  broken = await create("broken", params);

            modem.containers.onStart("broken", () => {
                throw new Error("broken");
            });

            await expect(conflict.start()).rejects.toThrow("port is already allocated");
            await expect(broken.start()).rejects.toThrow("broken");

            const list = await docker.listContainers({all: true});

            expect(list.map(({Id}: any) => Id)).toEqual([web.id]);
        });

        it("should not remove a container without it", async () => {
            const {docker, run} = await createDocker();

            await (await run("app")).stop();

            expect(await docker.listContainers({all: true})).toHaveLength(1);
        });

        it("should be rejected together with a restart policy", async () => {
            const {create} = await createDocker(),
                  withPolicy = (Name: string) => create(`app-${Name}`, {HostConfig: {AutoRemove: true, RestartPolicy: {Name}}});

            await expect(withPolicy("always")).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "can't create 'AutoRemove' container with restart policy"}
            });
            await withPolicy("no");
            await withPolicy("");
        });
    });

    describe("wait", () => {
        it("should return the exit code of a container that exits by itself", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("job", {Entrypoint: ["sh"]}),
                  started: any[] = [];

            modem.containers.onStart(/^job$/, async ({id, name, params}) => {
                started.push([id, name, params.Entrypoint]);

                return {exitCode: 5};
            });

            await container.start();

            expect(started).toEqual([[container.id, "job", ["sh"]]]);
            expect(await container.wait()).toEqual({StatusCode: 5});

            const {State} = await container.inspect();

            expect(State).toEqual(expect.objectContaining({Status: "exited", Running: false, ExitCode: 5}));
            expect(State.FinishedAt).not.toBe("0001-01-01T00:00:00Z");
        });

        it("should wait for a running container", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app"),
                  wait = container.wait();

            modem.containers.exit("app", 7);

            expect(await wait).toEqual({StatusCode: 7});
            expect(() => modem.containers.exit("app")).toThrow("is not running");
            expect(() => modem.containers.exit("missing")).toThrow("No such container");
        });

        it("should support the conditions", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app"),
                  nextExit = container.wait({condition: "next-exit"}),
                  removed = container.wait({condition: "removed"});
            let isRemoved = false;

            removed.then(() => isRemoved = true);

            expect(await container.wait()).toEqual({StatusCode: 0});

            await container.start();
            modem.containers.exit("app", 4);

            expect(await nextExit).toEqual({StatusCode: 4});
            expect(isRemoved).toBe(false);

            await container.remove();

            expect(await removed).toEqual({StatusCode: 4});
            await expect((await create("other")).wait({condition: "wrong"})).rejects.toMatchObject({statusCode: 400});
        });

        it("should be aborted", async () => {
            const {run} = await createDocker(),
                  container = await run("app"),
                  controller = new AbortController(),
                  wait = container.wait({abortSignal: controller.signal});

            controller.abort();

            await expect(wait).rejects.toMatchObject({name: "AbortError"});
            await expect(container.wait({abortSignal: controller.signal})).rejects.toMatchObject({name: "AbortError"});
        });

        it("should be rejected on reset", async () => {
            const {modem, run} = await createDocker(),
                  wait = (await run("app")).wait(),
                  rejected = expect(wait).rejects.toThrow("reset");

            await new Promise(setImmediate);
            modem.reset();
            await rejected;
        });
    });

    // Recorded from Docker 29.6.1
    describe("state transitions", () => {
        const prepare: {[state: string]: string[]} = {
            created: [],
            running: ["start"],
            paused: ["start", "pause"],
            exited: ["start", "kill"]
        };

        it.each([
            ["created", "start", 204, "running", 0],
            ["created", "stop", 304, "created", 0],
            ["created", "kill", 409, "created", 0],
            ["created", "restart", 204, "running", 0],
            ["created", "pause", 409, "created", 0],
            ["created", "unpause", 500, "created", 0],
            ["created", "remove", 204, null, 0],
            ["running", "start", 304, "running", 0],
            ["running", "stop", 204, "exited", 0],
            ["running", "kill", 204, "exited", 137],
            ["running", "restart", 204, "running", 0],
            ["running", "pause", 204, "paused", 0],
            ["running", "unpause", 500, "running", 0],
            ["running", "remove", 409, "running", 0],
            ["paused", "start", 409, "paused", 0],
            ["paused", "stop", 204, "exited", 0],
            ["paused", "kill", 204, "exited", 137],
            ["paused", "restart", 204, "running", 0],
            ["paused", "pause", 409, "paused", 0],
            ["paused", "unpause", 204, "running", 0],
            ["paused", "remove", 409, "paused", 0],
            ["exited", "start", 204, "running", 0],
            ["exited", "stop", 304, "exited", 137],
            ["exited", "kill", 409, "exited", 137],
            ["exited", "restart", 204, "running", 0],
            ["exited", "pause", 409, "exited", 137],
            ["exited", "unpause", 500, "exited", 137],
            ["exited", "remove", 204, null, 0]
        ])("%s: %s should respond with %i and leave it %s", async (state, action, statusCode, status, exitCode) => {
            const {create} = await createDocker(),
                  container = await create("app");

            for(const step of prepare[state]) {
                await container[step]();
            }

            const {FinishedAt} = (await container.inspect()).State;

            if(statusCode === 204) {
                await container[action]();
            }
            else {
                await expect(container[action]()).rejects.toMatchObject({statusCode});
            }

            if(!status) {
                await expect(container.inspect()).rejects.toMatchObject({statusCode: 404});

                return;
            }

            const {State} = await container.inspect();

            expect(State).toEqual(expect.objectContaining({
                Status: status,
                Running: status === "running" || status === "paused",
                Paused: status === "paused",
                ExitCode: exitCode
            }));

            if(statusCode !== 204) {
                expect(State.FinishedAt).toBe(FinishedAt);
            }
        });

        it.each(["running", "paused"])("should remove a %s container with force", async (state) => {
            const {create} = await createDocker(),
                  container = await create("app");

            for(const step of prepare[state]) {
                await container[step]();
            }

            await container.remove({force: true});
            await expect(container.inspect()).rejects.toMatchObject({statusCode: 404});
        });

        it.each([
            ["SIGTERM", "exited", 0],
            ["int", "exited", 130],
            ["9", "exited", 137],
            ["SIGHUP", "running", 0],
            ["SIGWINCH", "running", 0]
        ])("kill with %s should leave it %s", async (signal, status, exitCode) => {
            const {run} = await createDocker(),
                  container = await run("app");

            await container.kill({signal});

            expect((await container.inspect()).State).toEqual(expect.objectContaining({
                Status: status,
                ExitCode: exitCode
            }));
        });

        it("should not remove a missing container", async () => {
            const {create} = await createDocker(),
                  container = await create("app");

            await container.remove();
            await expect(container.remove()).rejects.toMatchObject({statusCode: 404});
        });

        it("should reject an unknown signal", async () => {
            const {run} = await createDocker();

            await expect((await run("app")).kill({signal: "SIGWRONG"})).rejects.toMatchObject({statusCode: 400});
        });
    });

    describe("exit code", () => {
        it("should depend on how the container was stopped", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app"),
                  exitCode = async () => (await container.inspect()).State.ExitCode;

            await container.kill();
            expect(await exitCode()).toBe(137);

            await expect(container.stop()).rejects.toMatchObject({statusCode: 304});
            expect(await exitCode()).toBe(137);

            await container.start();
            expect(await exitCode()).toBe(0);

            modem.containers.exit("app", 2);
            await container.restart();
            expect((await container.inspect()).State).toEqual(expect.objectContaining({Running: true, ExitCode: 0}));
        });
    });

    describe("onStart", () => {
        it("should run on every start and prefer the last match", async () => {
            const {modem, run} = await createDocker();
            let count = 0;

            modem.containers.onStart(/app/, {exitCode: 1});
            modem.containers.onStart("app", () => {
                count++;
            });

            const container = await run("app");

            await container.restart();

            expect(count).toBe(2);
            expect((await container.inspect()).State.Running).toBe(true);
        });

        it("should not start the container when the function fails", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app");

            modem.containers.onStart("app", () => {
                throw new Error("Broken test");
            });

            await expect(container.start()).rejects.toThrow("Broken test");
            expect((await container.inspect()).State).toEqual(expect.objectContaining({
                Status: "created",
                Running: false
            }));
        });

        it("should keep the replies and the waiters when the function fails", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app");
            modem.exec.for("app").reply({stdout: "ready"});
            modem.containers.onStart("app", () => {
                throw new Error("Broken test");
            });

            const wait = container.wait({condition: "next-exit"});

            await expect(container.start()).rejects.toThrow("Broken test");

            modem.containers.onStart("app", {});
            await container.start();

            const command = await container.exec({Cmd: ["ls"], AttachStdout: true, Tty: true});

            expect((await readAll(await command.start({}))).toString()).toBe("ready");

            modem.containers.exit("app", 6);
            expect(await wait).toEqual({StatusCode: 6});
        });

        it("should ignore the result after a reset", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app");

            modem.containers.onStart("app", () => {
                modem.reset();

                return {stdout: "late", exitCode: 1};
            });

            await container.start();
            expect(() => modem.containers.log("app", {})).toThrow("No such container");
        });

        it("should ignore the result when the container was stopped meanwhile", async () => {
            const {modem, run} = await createDocker();

            modem.containers.onStart("app", () => {
                modem.containers.exit("app", 9);

                return {stdout: "late", exitCode: 0};
            });

            const container = await run("app");

            expect(await container.wait()).toEqual({StatusCode: 9});
            expect((await container.logs({stdout: true})).length).toBe(0);
        });
    });

    describe("logs", () => {
        it("should return the framed logs of an exited container", async () => {
            const {modem, run} = await createDocker();

            modem.containers.onStart("job", {stdout: ["a\nb", "c\n"], stderr: "No space left", exitCode: 1});

            const container = await run("job"),
                  logs = await container.logs({stdout: true, stderr: true});

            expect(Buffer.isBuffer(logs)).toBe(true);
            expect(logs).toEqual(Buffer.concat([frame(1, "a\n"), frame(1, "bc\n"), frame(2, "No space left")]));
            expect(await container.logs({stderr: true})).toEqual(frame(2, "No space left"));
            await expect(container.logs({})).rejects.toMatchObject({statusCode: 400});
        });

        it("should support tail, timestamps, since and until", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app", {Tty: true}),
                  read = async (options: object) => (await container.logs({stdout: true, ...options})).toString(),
                  now = Math.floor(Date.now() / 1000);

            modem.containers.log("app", {stdout: "1\n2\n3\n"});

            expect((await container.inspect()).Config.Tty).toBe(true);
            expect(await read({})).toBe("1\n2\n3\n");
            expect(await read({tail: 2})).toBe("2\n3\n");
            expect(await read({tail: 0})).toBe("");
            expect(await read({tail: "all"})).toBe("1\n2\n3\n");
            expect(await read({tail: 1, timestamps: true})).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{9}Z 3\n$/);
            expect(await read({since: now + 60})).toBe("");
            expect(await read({until: now - 60})).toBe("");
            expect(await read({since: now - 60, until: now + 60})).toBe("1\n2\n3\n");
        });

        it("should follow until the container exits", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app", {Tty: true});

            modem.containers.log("app", {stdout: "before\n"});

            const stream = await container.logs({stdout: true, follow: true}),
                  result = readAll(stream);

            modem.containers.log(container.id, {stdout: "after\n", stderr: "hidden\n"});
            modem.containers.exit("app");

            expect((await result).toString()).toBe("before\nafter\n");
            expect((await readAll(await container.logs({stdout: true, follow: true}))).toString())
                .toBe("before\nafter\n");
        });

        it("should follow until the given time", async () => {
            const {run} = await createDocker(),
                  container = await run("app"),
                  until = (Date.now() + 50) / 1000,
                  stream = await container.logs({stdout: true, follow: true, until});

            expect((await readAll(stream)).length).toBe(0);
            expect((await container.inspect()).State.Running).toBe(true);
        });

        it("should stop following on abort", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app"),
                  controller = new AbortController(),
                  stream = await container.logs({stdout: true, follow: true, abortSignal: controller.signal}),
                  result = readAll(stream);

            controller.abort();

            await expect(result).rejects.toThrow("aborted");
            modem.containers.log("app", {stdout: "after"});
        });

        it("should be aborted before the response", async () => {
            const {run} = await createDocker(),
                  container = await run("app"),
                  controller = new AbortController(),
                  logs = container.logs({stdout: true, follow: true, abortSignal: controller.signal});

            controller.abort();

            await expect(logs).rejects.toMatchObject({name: "AbortError"});
        });

        it("should be cleared on reset", async () => {
            const {modem, run} = await createDocker(),
                  stream = await (await run("app")).logs({stdout: true, follow: true}),
                  result = readAll(stream);

            modem.reset();

            expect((await result).length).toBe(0);
        });
    });

    describe("attach", () => {
        const OUTPUT = {stream: true, stdout: true, stderr: true};

        // Lets the stream deliver what it already has
        const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

        const watch = (stream: NodeJS.ReadableStream) => {
            const state = {data: Buffer.alloc(0), ended: false};

            stream.on("data", (chunk: Buffer) => {
                state.data = Buffer.concat([state.data, chunk]);
            });
            stream.on("end", () => {
                state.ended = true;
            });

            return state;
        };

        it("should wait for the start and end with the container", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app"),
                  all = watch(await container.attach(OUTPUT)),
                  onlyStderr = watch(await container.attach({stream: true, stderr: true}));

            modem.containers.onStart("app", {stdout: "out\n", stderr: "err\n"});
            await tick();
            expect(all).toEqual({data: Buffer.alloc(0), ended: false});

            await container.start();
            modem.containers.log("app", {stdout: "more"});
            await tick();
            expect(all).toEqual({data: Buffer.concat([frame(1, "out\n"), frame(2, "err\n"), frame(1, "more")]), ended: false});

            modem.containers.exit("app", 1);
            await tick();
            expect(all.ended).toBe(true);
            expect(onlyStderr).toEqual({data: frame(2, "err\n"), ended: true});
        });

        it("should show the logs only when asked", async () => {
            const {modem, run} = await createDocker();

            modem.containers.onStart("app", {stdout: "one\n", stderr: "err\n"});

            const container = await run("app"),
                  stream = watch(await container.attach(OUTPUT)),
                  both = watch(await container.attach({...OUTPUT, logs: true}));

            expect(await readAll(await container.attach({logs: true, stdout: true}))).toEqual(frame(1, "one\n"));

            modem.containers.log("app", {stdout: "two\n"});
            await tick();

            expect(stream).toEqual({data: frame(1, "two\n"), ended: false});
            expect(both).toEqual({data: Buffer.concat([frame(1, "one\n"), frame(2, "err\n"), frame(1, "two\n")]), ended: false});
        });

        it("should end at once when there is nothing to follow", async () => {
            const {run} = await createDocker(),
                  container = await run("app");

            for(const options of [{}, {stream: true}, {stdout: true}]) {
                expect((await readAll(await container.attach(options))).length).toBe(0);
            }
        });

        it("should follow the next run of an exited container", async () => {
            const {modem, run} = await createDocker();

            modem.containers.onStart("job", {stdout: "done\n", exitCode: 0});

            const container = await run("job"),
                  result = readAll(await container.attach({...OUTPUT, logs: true}));

            await container.start();

            expect(await result).toEqual(Buffer.concat([frame(1, "done\n"), frame(1, "done\n")]));
        });

        it("should be raw with a TTY", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app", {Tty: true}),
                  result = readAll(await container.attach({...OUTPUT, hijack: true, stdin: true}));

            modem.containers.onStart("app", {stdout: "raw", exitCode: 0});
            await container.start();

            expect((await result).toString()).toBe("raw");
        });

        it("should end on restart, remove, failed start and reset", async () => {
            const {modem, docker, create, run} = await createDocker(),
                  attach = async (container: any) => readAll(await container.attach(OUTPUT)),
                  restarted = await run("restarted"),
                  removed = await create("removed"),
                  failed = await create("failed", {HostConfig: {NetworkMode: (await docker.createNetwork({Name: "app"})).id}}),
                  streams = [await restarted.attach(OUTPUT), await removed.attach(OUTPUT), await failed.attach(OUTPUT)].map(readAll);

            await restarted.restart();
            await removed.remove();
            await docker.getNetwork("app").remove();
            await expect(failed.start()).rejects.toMatchObject({statusCode: 404});
            await Promise.all(streams);

            const last = attach(restarted);

            await tick();
            modem.reset();
            await last;
        });

        it("should be aborted", async () => {
            const {modem, run} = await createDocker(),
                  controller = new AbortController(),
                  stream = await (await run("app")).attach({...OUTPUT, abortSignal: controller.signal}),
                  result = readAll(stream);

            controller.abort();

            await expect(result).rejects.toMatchObject({code: "ECONNRESET", message: "aborted"});
            expect(modem["containerLogs"]["followers"]).toEqual([]);
        });

        it("should reject a missing and a paused container", async () => {
            const {docker, run} = await createDocker(),
                  container = await run("app");

            await container.pause();

            await expect(docker.getContainer("missing").attach(OUTPUT)).rejects.toMatchObject({
                statusCode: 404,
                json: {message: "No such container: missing"}
            });
            await expect(container.attach(OUTPUT)).rejects.toMatchObject({
                statusCode: 409,
                json: {message: `container ${container.id} is paused, unpause the container before attach`}
            });
        });

        it("should record stdin", async () => {
            const {modem, create} = await createDocker(),
                  container = await create("app", {OpenStdin: true}),
                  options = {...OUTPUT, stdin: true, hijack: true},
                  stdin = () => modem.containers.stdin("app").toString(),
                  stream = await container.attach(options);

            expect(stdin()).toBe("");

            stream.write("before ");
            await container.start();
            stream.write("after ");
            // Closing stdin neither stops the container nor ends its output
            stream.end("end");

            const result = readAll(stream);

            modem.containers.log("app", {stdout: "answer"});
            expect(stdin()).toBe("before after end");

            await container.stop();
            expect(await result).toEqual(frame(1, "answer"));
            expect(stdin()).toBe("before after end");

            await container.start();
            expect(stdin()).toBe("");
            expect(() => modem.containers.stdin("missing")).toThrow("No such container: missing");
        });

        it("should drop stdin that isn't open or attached", async () => {
            const {modem, run} = await createDocker(),
                  closed = await run("closed"),
                  open = await run("open", {OpenStdin: true});

            (await closed.attach({...OUTPUT, stdin: true})).write("text");
            (await open.attach(OUTPUT)).write("text");

            expect(modem.containers.stdin("closed").length).toBe(0);
            expect(modem.containers.stdin("open").length).toBe(0);
        });
    });

    describe("docker.run()", () => {
        const collect = () => {
            const chunks: Buffer[] = [],
                  stream = new Writable({
                      write: (chunk, _encoding, callback) => {
                          chunks.push(Buffer.from(chunk));
                          callback();
                      }
                  });

            return {stream, text: () => Buffer.concat(chunks).toString()};
        };

        it.each([false, true])("should return the exit code with AutoRemove: %s", async (AutoRemove) => {
            const {modem, docker} = await createDocker(),
                  output = collect();

            modem.containers.onStart("job", {stdout: "hi\n", exitCode: 4});

            const [data, container] = await docker.run("node:23", ["ls"], output.stream, {name: "job", HostConfig: {AutoRemove}});

            expect(data).toEqual({StatusCode: 4});
            expect(output.text()).toBe("hi\n");
            expect(await docker.listContainers({all: true})).toHaveLength(AutoRemove ? 0 : 1);

            if(AutoRemove) {
                await expect(container.inspect()).rejects.toMatchObject({statusCode: 404});
            }

            modem.reset();
            await expect(container.wait()).rejects.toMatchObject({statusCode: 404});
        });

        it("should separate the streams without a TTY", async () => {
            const {modem, docker} = await createDocker(),
                  stdout = collect(),
                  stderr = collect();

            modem.containers.onStart("job", () => {
                setTimeout(() => {
                    modem.containers.log("job", {stdout: "late"});
                    modem.containers.exit("job", 2);
                }, 5);

                return {stdout: "out ", stderr: "err"};
            });

            const [data] = await docker.run("node:23", ["ls"], [stdout.stream, stderr.stream], {name: "job", Tty: false});

            expect(data).toEqual({StatusCode: 2});
            expect(stdout.text()).toBe("out late");
            expect(stderr.text()).toBe("err");
        });
    });

    describe("prune", () => {
        it("should remove the containers that aren't running", async () => {
            const {docker, create, run} = await createDocker(),
                  created = await create("created", {Volumes: {"/anon": {}}}),
                  exited = await run("exited");

            await exited.stop();
            await run("running");
            await (await run("paused")).pause();

            expect(await docker.pruneContainers()).toEqual({ContainersDeleted: [created.id, exited.id], SpaceReclaimed: 0});
            expect(await docker.pruneContainers()).toEqual({ContainersDeleted: null, SpaceReclaimed: 0});
            expect(await docker.listContainers({all: true})).toHaveLength(2);
            expect((await docker.listVolumes()).Volumes).toHaveLength(1);
        });

        it("should support the filters", async () => {
            const {docker, create} = await createDocker(),
                  prune = async (filters: object) => (await docker.pruneContainers({filters})).ContainersDeleted,
                  web = await create("web", {Labels: {role: "web"}}),
                  other = await create("other");

            await create("db", {Labels: {role: "db"}});

            expect(await prune({until: ["1h"]})).toBeNull();
            expect(await prune({label: ["role=web"]})).toEqual([web.id]);
            expect(await prune({"label!": ["role"]})).toEqual([other.id]);
            await expect(prune({name: ["db"]})).rejects.toMatchObject({
                statusCode: 400,
                json: {message: "invalid filter 'name'"}
            });
        });
    });

    it("should work with a versioned API", async () => {
        const {modem, run} = await createDocker({version: "v1.48"});

        modem.containers.onStart("job", {exitCode: 3});

        expect(await (await run("job")).wait()).toEqual({StatusCode: 3});
    });
});
