import {describe, it, expect} from "@jest/globals";
import {createDocker, frame, readAll} from "../../test/createDocker";


describe("ContainerController", () => {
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

    it("should work with a versioned API", async () => {
        const {modem, run} = await createDocker({version: "v1.48"});

        modem.containers.onStart("job", {exitCode: 3});

        expect(await (await run("job")).wait()).toEqual({StatusCode: 3});
    });
});
