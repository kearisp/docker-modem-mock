import {describe, it, expect} from "@jest/globals";
import {PassThrough} from "stream";
import {createDocker, frame, readAll, readChunks} from "../../test/createDocker";


const OUTPUT = {AttachStdout: true, AttachStderr: true};

const exec = async (container: any, params: object = {}, start: object = {}) => {
    const command = await container.exec({Cmd: ["ls"], ...OUTPUT, ...params}),
          stream = await command.start({hijack: true, stdin: false, ...start});

    return {command, stream};
};

const output = async (container: any, ...cmd: string[]): Promise<string> => {
    const {stream} = await exec(container, {Cmd: cmd, Tty: true});

    return (await readAll(stream)).toString();
};

describe("ExecController", () => {
    describe("output", () => {
        it("should frame stdout and stderr, and report the exit code", async () => {
            const {docker, modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "out", stderr: "error", exitCode: 3});

            const {command, stream} = await exec(container),
                  stdout = new PassThrough(),
                  stderr = new PassThrough();

            docker.modem.demuxStream(stream, stdout, stderr);

            expect(await command.inspect()).toEqual(expect.objectContaining({Running: true, ExitCode: null}));
            expect((await container.inspect()).ExecIDs).toEqual([command.id]);

            await new Promise((resolve) => stream.on("end", resolve));

            expect(stdout.read().toString()).toBe("out");
            expect(stderr.read().toString()).toBe("error");
            expect(await command.inspect()).toEqual(expect.objectContaining({
                Running: false,
                ExitCode: 3,
                ContainerID: container.id
            }));
            expect((await container.inspect()).ExecIDs).toBeNull();
        });

        it("should keep binary chunks separate", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app"),
                  chunks = [Buffer.from([0x1f, 0x8b, 0x00]), Buffer.from([0xff])];

            modem.exec.for("app").reply({stdout: chunks});

            const {stream} = await exec(container, {Tty: true});

            expect(await readChunks(stream)).toEqual(chunks);
        });

        it("should only send the attached streams", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "out", stderr: "error"});

            const {stream} = await exec(container, {AttachStdout: false});

            expect(await readAll(stream)).toEqual(frame(2, "error"));
        });

        it("should run a detached command without output", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "out", exitCode: 2});

            const {command, stream} = await exec(container, {AttachStdin: true}, {Detach: true, stdin: true});

            expect((await readAll(stream)).length).toBe(0);
            expect((await command.inspect()).ExitCode).toBe(2);
        });
    });

    describe("stdin", () => {
        it("should finish after stdin is closed", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "done"});

            const {command, stream} = await exec(container, {AttachStdin: true, Tty: true}, {stdin: true}),
                  result = readAll(stream);

            stream.write("arch");
            await new Promise((resolve) => setTimeout(resolve, 10));

            expect((await command.inspect()).Running).toBe(true);

            stream.end("ive");

            expect((await result).toString()).toBe("done");
            expect(modem.exec.calls[0].stdin.toString()).toBe("archive");
        });

        it("should finish by itself when stdin is attached but not opened", async () => {
            const {run} = await createDocker(),
                  {stream} = await exec(await run("app"), {AttachStdin: true}, {stdin: false});

            expect((await readAll(stream)).length).toBe(0);
        });

        it("should not wait for stdin with waitStdin: false", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "done", waitStdin: false});

            const {stream} = await exec(container, {AttachStdin: true, Tty: true}, {stdin: true});

            expect((await readAll(stream)).toString()).toBe("done");
        });

        it("should finish when the client drops the stream", async () => {
            const {run} = await createDocker(),
                  {command, stream} = await exec(await run("app"), {AttachStdin: true}, {stdin: true});

            stream.destroy();
            await new Promise((resolve) => stream.on("close", resolve));

            expect(await command.inspect()).toEqual(expect.objectContaining({Running: false, ExitCode: 0}));
        });
    });

    describe("replies", () => {
        it("should have a queue for every container and repeat the last reply", async () => {
            const {modem, run} = await createDocker(),
                  mysql = await run("mysql"),
                  redis = await run("redis");

            modem.exec.for("mysql").reply({stdout: "1"}, {stdout: "2"});
            modem.exec.for("redis").reply({stdout: "redis"});

            expect(await output(mysql, "a")).toBe("1");
            expect(await output(redis, "a")).toBe("redis");
            expect(await output(mysql, "a")).toBe("2");
            expect(await output(mysql, "a")).toBe("2");
        });

        it("should match commands before the queue of the container", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app", "redis-cli").reply({stdout: "executable"});
            modem.exec.for("app", ["redis-cli", "-n", "3"]).reply({stdout: "beginning"});
            modem.exec.for("app", /SHOW \w+/g).reply({stdout: "pattern"});
            modem.exec.for("app").reply({stdout: "other"});

            expect(await output(container, "redis-cli")).toBe("executable");
            expect(await output(container, "redis-cli", "-n", "3", "GET")).toBe("beginning");
            expect(await output(container, "sh", "-c", "mysql -e 'SHOW DATABASES'")).toBe("pattern");
            expect(await output(container, "sh", "-c", "mysql -e 'SHOW DATABASES'")).toBe("pattern");
            expect(await output(container, "ls")).toBe("other");
        });

        it("should replace the replies, and prefer the command that got them last", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app", "ls").reply({stdout: "old"});
            modem.exec.for("app", /ls/).reply({stdout: "pattern"});
            expect(await output(container, "ls")).toBe("pattern");

            modem.exec.for("app", "ls").reply({stdout: "new"});
            expect(await output(container, "ls")).toBe("new");

            modem.exec.for("app", "ls").reply();
            expect(await output(container, "ls")).toBe("pattern");
        });

        it("should call a function on start", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app"),
                  names: string[] = [];

            modem.exec.for("app").reply(async ({containerName, params}) => {
                names.push(containerName);

                return {stdout: params.Cmd?.join(" ")};
            });

            const command = await container.exec({Cmd: ["echo", "1"], Tty: true, ...OUTPUT});

            expect(names).toEqual([]);
            expect((await readAll(await command.start({}))).toString()).toBe("echo 1");
            expect(names).toEqual(["app"]);
        });

        it("should pass on an error of the function", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply(() => {
                throw new Error("Broken test");
            });

            await expect(exec(container)).rejects.toThrow("Broken test");
        });
    });

    describe("container rename", () => {
        it("should move the replies and the calls", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("old");

            modem.exec.for("old").reply({stdout: "1"}, {stdout: "2"});
            modem.exec.for("old", "pwd").reply({stdout: "/"});
            expect(await output(container, "ls")).toBe("1");

            await container.rename({name: "new"});

            expect(await output(container, "ls")).toBe("2");
            expect(await output(container, "pwd")).toBe("/");
            expect(modem.exec.for("new").calls).toHaveLength(3);
            expect(modem.exec.for("old").calls).toHaveLength(0);
            expect(await output(await run("old"), "ls")).toBe("");
        });

        it("should prefer the replies prepared for the new name", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("old");

            modem.exec.for("new").reply({stdout: "new"});
            modem.exec.for("old").reply({stdout: "old"});
            modem.exec.for("old", "pwd").reply({stdout: "/"});
            await container.rename({name: "new"});

            expect(await output(container, "ls")).toBe("new");
            expect(await output(container, "pwd")).toBe("/");
        });

        it("should keep the replies when the rename fails", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "ready"});
            await expect(container.rename({name: "app"})).rejects.toMatchObject({statusCode: 400});

            expect(await output(container, "ls")).toBe("ready");
        });
    });

    it("should record the calls", async () => {
        const {modem, run} = await createDocker(),
              container = await run("app");

        const {command} = await exec(container, {Env: ["A=1"]});
        await exec(await run("other"));

        await command.resize({h: 40, w: 120});

        expect(modem.exec.calls).toHaveLength(2);
        expect(modem.exec.for("app").calls).toHaveLength(1);
        expect(modem.exec.for("app", "cat").calls).toHaveLength(0);
        expect(modem.exec.for("app", "ls").calls[0]).toEqual(expect.objectContaining({
            containerId: container.id,
            containerName: "app",
            params: {Cmd: ["ls"], Env: ["A=1"], ...OUTPUT},
            start: {hijack: true, stdin: false},
            resizes: [{h: 40, w: 120}]
        }));
    });

    it("should fail like Docker does", async () => {
        const {docker, modem, create} = await createDocker(),
              container = await create("app");

        await expect(container.exec({Cmd: ["ls"]})).rejects.toMatchObject({statusCode: 409});
        await expect(docker.getExec("missing").inspect()).rejects.toMatchObject({statusCode: 404});
        expect(modem.exec.calls).toHaveLength(0);

        await container.start();
        await container.pause();
        await expect(container.exec({Cmd: ["ls"]})).rejects.toMatchObject({statusCode: 409});
        await container.unpause();

        await expect(container.exec({Cmd: "ls"})).rejects.toMatchObject({statusCode: 400});
        await expect(container.exec({Cmd: []})).rejects.toMatchObject({statusCode: 400});

        const {command, stream} = await exec(container);

        await expect(command.resize({})).rejects.toMatchObject({statusCode: 400});
        await readAll(stream);
        await expect(command.start({})).rejects.toMatchObject({statusCode: 409});
        await expect(command.resize({h: 1, w: 1})).rejects.toMatchObject({statusCode: 500});
    });

    describe("container stop", () => {
        it.each(["stop", "kill", "restart", "remove"])("should interrupt commands on %s", async (method) => {
            const {run} = await createDocker(),
                  container = await run("app"),
                  {command, stream} = await exec(container, {AttachStdin: true}, {stdin: true}),
                  result = readAll(stream);

            await container[method](method === "remove" ? {force: true} : {});

            expect((await result).length).toBe(0);
            expect(await command.inspect()).toEqual(expect.objectContaining({Running: false, ExitCode: 137}));
        });

        it("should drop the replies but keep the calls", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply({stdout: "container"});
            modem.exec.for("app", "ls").reply({stdout: "command"});
            expect(await output(container, "ls")).toBe("command");

            await container.stop();
            await container.start();

            expect(await output(container, "ls")).toBe("");
            expect(modem.exec.calls).toHaveLength(2);
        });

        it("should keep the replies prepared for a container that is not running", async () => {
            const {modem, run} = await createDocker();

            modem.exec.for("app").reply({stdout: "ready"});

            expect(await output(await run("app"), "ls")).toBe("ready");
        });

        it("should set the replies again on every start", async () => {
            const {modem, run} = await createDocker();

            modem.containers.onStart("app", () => {
                modem.exec.for("app").reply({stdout: "ready"});
            });

            const container = await run("app");

            await container.restart();

            expect(await output(container, "ls")).toBe("ready");
        });

        it("should interrupt a command whose reply is still being prepared", async () => {
            const {modem, run} = await createDocker(),
                  container = await run("app");

            modem.exec.for("app").reply(async () => {
                await container.stop();

                return {stdout: "late"};
            });

            const {command, stream} = await exec(container);

            expect((await readAll(stream)).length).toBe(0);
            expect((await command.inspect()).ExitCode).toBe(137);
        });
    });

    it("should be cleared on reset", async () => {
        const {modem, run} = await createDocker(),
              {stream} = await exec(await run("app"), {AttachStdin: true}, {stdin: true}),
              result = readAll(stream);

        modem.reset();

        await result;
        expect(modem.exec.calls).toHaveLength(0);
    });
});
