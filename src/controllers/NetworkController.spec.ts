import {describe, it, expect} from "@jest/globals";
import {createDocker} from "../../test/createDocker";


describe("NetworkController", () => {
    const getContext = async () => {
        const context = await createDocker(),
              {docker} = context;

        const network = (Name: string, params: object = {}) => docker.createNetwork({Name, ...params});

        const list = async (options: object = {}): Promise<string[]> => {
            return (await docker.listNetworks(options)).map(({Name}: any) => Name);
        };

        const members = async (idOrName: string): Promise<string[]> => {
            const {Containers} = await docker.getNetwork(idOrName).inspect();

            return Object.values<any>(Containers).map(({Name}) => Name);
        };

        const networksOf = async (container: any) => (await container.inspect()).NetworkSettings.Networks;

        return {...context, network, list, members, networksOf};
    };

    const error = (statusCode: number, message: string) => ({statusCode, json: {message}});

    describe("create and inspect", () => {
        it("should show the network", async () => {
            const {docker, network} = await getContext(),
                  {id} = await network("app", {Labels: {role: "web"}, Options: {mtu: "1"}, Internal: true}),
                  info = await docker.getNetwork("app").inspect();

            expect(info).toMatchObject({
                Id: id,
                Name: "app",
                Driver: "bridge",
                Scope: "local",
                EnableIPv4: true,
                EnableIPv6: false,
                Internal: true,
                Labels: {role: "web"},
                Options: {mtu: "1"},
                Containers: {}
            });

            info.Labels.role = "changed";

            expect((await docker.getNetwork(id).inspect()).Labels).toEqual({role: "web"});
        });

        it("should reject a wrong name", async () => {
            const {network, list} = await getContext();

            await network("app");

            await expect(network("app")).rejects.toMatchObject(error(409, "network with name app already exists"));
            await expect(network("")).rejects.toMatchObject(error(400, "invalid name: name is empty"));
            await expect(network("bridge")).rejects.toMatchObject(
                error(403, "operation is not permitted on predefined bridge network ")
            );
            expect(await list()).toEqual(["bridge", "host", "none", "app"]);
        });

        it("should prefer a name to the beginning of an id", async () => {
            const {docker, network} = await getContext(),
                  {id} = await network("app"),
                  prefix = id.slice(0, 12),
                  named = await network(prefix);

            expect((await docker.getNetwork(id.slice(0, 20)).inspect()).Name).toBe("app");
            expect((await docker.getNetwork(prefix).inspect()).Id).toBe(named.id);
            await expect(docker.getNetwork("ap").inspect()).rejects.toMatchObject(error(404, "network ap not found"));
        });
    });

    describe("list", () => {
        it("should support the filters", async () => {
            const {modem, network, run, list} = await getContext(),
                  {id} = await network("app", {Labels: {role: "web"}});

            await network("app-db", {Driver: "macvlan", Labels: {role: "db"}});
            await run("one", {HostConfig: {NetworkMode: "app"}});

            const builtin = ["bridge", "host", "none"];

            const cases: [filters: object, names: string[]][] = [
                [{}, [...builtin, "app", "app-db"]],
                [{name: ["app"]}, ["app", "app-db"]],
                [{name: ["^app$", "host"]}, ["host", "app"]],
                [{name: ["["]}, []],
                [{id: [id]}, ["app"]],
                [{id: [id.slice(5, 30)]}, ["app"]],
                [{driver: ["null", "macvlan"]}, ["none", "app-db"]],
                [{driver: ["brid"]}, []],
                [{scope: ["local"]}, [...builtin, "app", "app-db"]],
                [{scope: ["swarm"]}, []],
                [{type: ["builtin"]}, builtin],
                [{type: ["custom"]}, ["app", "app-db"]],
                [{dangling: ["true"]}, ["app-db"]],
                [{dangling: ["0"]}, [...builtin, "app"]],
                [{label: ["role"]}, ["app", "app-db"]],
                [{label: ["role=web"]}, ["app"]]
            ];

            for(const [filters, names] of cases) {
                expect([filters, await list({filters})]).toEqual([filters, names]);
                expect([filters, await list({filters: JSON.stringify(filters)})]).toEqual([filters, names]);
            }

            expect(modem["storage"].networks).toHaveLength(5);
        });

        it("should not show the containers", async () => {
            const {docker} = await getContext();

            for(const info of await docker.listNetworks()) {
                expect(info).not.toHaveProperty("Containers");
            }
        });

        it.each([
            [{nope: ["1"]}, 400, "invalid filter 'nope'"],
            [{type: ["nope"]}, 500, "invalid filter: 'type'='nope'"],
            [{dangling: ["abc"]}, 400, "invalid value for filter 'dangling', must be \"true\" (or \"1\"), or \"false\" (or \"0\")"],
            ["{", 400, "invalid filter"]
        ])("should reject %j", async (filters, statusCode, message) => {
            const {list} = await getContext();

            await expect(list({filters})).rejects.toMatchObject(error(statusCode, message));
        });
    });

    describe("remove", () => {
        it("should remove a network", async () => {
            const {docker, network, list} = await getContext();

            await (await network("app")).remove();

            expect(await list()).toEqual(["bridge", "host", "none"]);
            await expect(docker.getNetwork("app").remove()).rejects.toMatchObject(error(404, "network app not found"));
            await expect(docker.getNetwork("host").remove()).rejects.toMatchObject(
                error(403, "host is a pre-defined network and cannot be removed")
            );
        });

        it("should protect a network only from the running containers", async () => {
            const {network, run, networksOf} = await getContext(),
                  app = await network("app"),
                  one = await run("one", {HostConfig: {NetworkMode: "app"}}),
                  two = await run("two", {HostConfig: {NetworkMode: "app"}}),
                  endpoint = async (container: any) => (await networksOf(container)).app.EndpointID.slice(0, 12);

            await expect(app.remove()).rejects.toMatchObject(error(
                403,
                "error while removing network: network app has active endpoints " +
                `(name:"one" id:"${await endpoint(one)}", name:"two" id:"${await endpoint(two)}")`
            ));

            await one.stop();
            await two.stop();
            await app.remove();
        });

        it("should fail to start a container without its network", async () => {
            const {docker, network, create, run, members, networksOf} = await getContext(),
                  message = "failed to set up container networking: network app not found",
                  app = await network("app"),
                  container = await create("one", {HostConfig: {NetworkMode: "app"}}),
                  temporary = await create("two", {HostConfig: {NetworkMode: "app", AutoRemove: true}});

            await app.remove();

            await expect(container.start()).rejects.toMatchObject(error(404, message));
            expect((await container.inspect()).State).toMatchObject({Status: "created", ExitCode: 128, Error: message});

            await expect(temporary.start()).rejects.toMatchObject(error(404, message));
            await expect(temporary.inspect()).rejects.toMatchObject({statusCode: 404});

            // A new network with the same name is as good as the old one
            const {id} = await network("app");

            await container.start();

            expect((await container.inspect()).State).toMatchObject({Status: "running", ExitCode: 0, Error: ""});
            expect((await networksOf(container)).app.NetworkID).toBe(id);
            expect(await members("app")).toEqual(["one"]);

            await run("three");
            expect(await docker.listContainers()).toHaveLength(2);
        });
    });

    describe("connect", () => {
        it("should connect a running container", async () => {
            const {docker, network, run, members, networksOf} = await getContext(),
                  app = await network("app"),
                  container = await run("one");

            await app.connect({Container: "one", EndpointConfig: {Aliases: ["web"], DriverOpts: {o: "1"}}});

            const networks = await networksOf(container);

            expect(Object.keys(networks)).toEqual(["bridge", "app"]);
            expect(networks.app).toMatchObject({NetworkID: app.id, Aliases: ["web"], DriverOpts: {o: "1"}});
            expect(await members("app")).toEqual(["one"]);
            expect((await docker.listContainers({filters: {network: ["app"]}}))[0].Id).toBe(container.id);

            await expect(app.connect({Container: container.id})).rejects.toMatchObject(
                error(403, "endpoint with name one already exists in network app")
            );

            await container.pause();
            expect(await members("app")).toEqual(["one"]);
            await container.unpause();
            await container.stop();
            expect(await members("app")).toEqual([]);
            await container.start();
            expect(await members("app")).toEqual(["one"]);
        });

        it("should keep the first settings of a container that isn't running", async () => {
            const {network, create, members, networksOf} = await getContext(),
                  app = await network("app"),
                  container = await create("one");

            await app.connect({Container: "one", EndpointConfig: {Aliases: ["first"]}});
            await app.connect({Container: "one", EndpointConfig: {Aliases: ["second"]}});

            expect((await networksOf(container)).app.Aliases).toEqual(["first"]);
            expect(await members("app")).toEqual([]);
        });

        it("should show a network by its name when the container is created with its id", async () => {
            const {network, create, networksOf} = await getContext(),
                  {id} = await network("app"),
                  container = await create("one", {
                      HostConfig: {NetworkMode: id},
                      NetworkingConfig: {EndpointsConfig: {app: {Aliases: ["web"]}}}
                  });

            expect((await container.inspect()).HostConfig.NetworkMode).toBe(id);
            expect(await networksOf(container)).toEqual({app: expect.objectContaining({NetworkID: id, Aliases: ["web"]})});
        });

        it("should reject what Docker rejects", async () => {
            const {docker, network, create} = await getContext(),
                  app = await network("app"),
                  sharing = "container sharing network namespace with another container or host cannot be connected to any other network",
                  isPrivate = "container cannot be connected to multiple networks with one of the networks in private (none) mode",
                  one = await create("one");

            await create("host", {HostConfig: {NetworkMode: "host"}});
            await create("none", {HostConfig: {NetworkMode: "none"}});
            await create("shared", {HostConfig: {NetworkMode: `container:${one.id}`}});

            const cases: [name: string, body: object, statusCode: number, message: string][] = [
                ["app", {}, 400, "invalid name or ID supplied: \"\""],
                ["app", {Container: "missing"}, 404, "No such container: missing"],
                ["missing", {Container: "one"}, 404, "network missing not found"],
                ["app", {Container: "host"}, 400, sharing],
                ["app", {Container: "shared"}, 400, sharing],
                ["app", {Container: "none"}, 400, isPrivate],
                ["none", {Container: "one"}, 400, isPrivate],
                ["host", {Container: "one"}, 400, "cannot connect container to host network - container must be created in host network mode"],
                ["bridge", {Container: "one", EndpointConfig: {Aliases: ["web"]}}, 400,
                    "invalid endpoint settings:\nnetwork-scoped aliases are only supported for user-defined networks"]
            ];

            for(const [name, body, statusCode, message] of cases) {
                await expect(docker.getNetwork(name).connect(body)).rejects.toMatchObject(error(statusCode, message));
            }

            await docker.getNetwork("none").disconnect({Container: "none"});
            await app.connect({Container: "none"});
        });
    });

    describe("disconnect", () => {
        it("should disconnect a container", async () => {
            const {docker, network, run, members, networksOf} = await getContext(),
                  app = await network("app"),
                  container = await run("one", {HostConfig: {NetworkMode: "app"}});

            await app.disconnect({Container: "one"});

            expect(await networksOf(container)).toEqual({});
            expect(await members("app")).toEqual([]);

            await expect(app.disconnect({Container: "one", Force: true})).rejects.toMatchObject(
                error(500, `container ${container.id} is not connected to network app`)
            );
            await expect(docker.getNetwork("missing").disconnect({Container: "one"})).rejects.toMatchObject(
                error(404, "network missing not found")
            );

            await container.stop();
            await expect(app.disconnect({Container: "one"})).rejects.toMatchObject(
                error(500, `container ${container.id} is not connected to the network app`)
            );

            await app.remove();
        });

        it("should let a container that isn't running leave a removed network", async () => {
            const {docker, network, create, networksOf} = await getContext(),
                  app = await network("app"),
                  container = await create("one", {HostConfig: {NetworkMode: "app"}});

            await app.remove();
            await docker.getNetwork("app").disconnect({Container: "one"});

            expect(await networksOf(container)).toEqual({});
            await container.start();
        });

        it("should reject what Docker rejects", async () => {
            const {docker, network, run} = await getContext(),
                  app = await network("app");

            await run("host", {HostConfig: {NetworkMode: "host"}});

            await expect(app.disconnect({Container: "missing"})).rejects.toMatchObject(error(404, "No such container: missing"));
            await expect(app.disconnect({Container: "missing", Force: true})).rejects.toMatchObject(
                error(404, "endpoint missing not found")
            );
            await expect(docker.getNetwork("host").disconnect({Container: "host"})).rejects.toMatchObject(
                error(400, "cannot disconnect container from host network - container was created in host network mode")
            );
        });
    });

    describe("prune", () => {
        it("should remove the custom networks without running containers", async () => {
            const {docker, network, create, run, list} = await getContext();

            await network("used");
            await network("created");
            await network("free");
            await run("one", {HostConfig: {NetworkMode: "used"}});
            await create("two", {HostConfig: {NetworkMode: "created"}});

            expect(await docker.pruneNetworks()).toEqual({NetworksDeleted: ["created", "free"]});
            expect(await docker.pruneNetworks()).toEqual({NetworksDeleted: null});
            expect(await list()).toEqual(["bridge", "host", "none", "used"]);
        });

        it("should support the filters", async () => {
            const {docker, network} = await getContext(),
                  prune = async (filters: object) => (await docker.pruneNetworks({filters})).NetworksDeleted;

            await network("web", {Labels: {role: "web"}});
            await network("db", {Labels: {role: "db"}});
            await network("other");

            expect(await prune({until: ["1h"]})).toBeNull();
            expect(await prune({label: ["role=web"]})).toEqual(["web"]);
            expect(await prune({"label!": ["role"]})).toEqual(["other"]);
            await expect(prune({name: ["db"]})).rejects.toMatchObject(error(400, "invalid filter 'name'"));
            await expect(prune({until: ["abc"]})).rejects.toMatchObject({statusCode: 400});
        });
    });
});
