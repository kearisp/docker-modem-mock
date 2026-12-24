# docker-modem-mock

[![npm version](https://img.shields.io/npm/v/docker-modem-mock.svg)](https://www.npmjs.com/package/docker-modem-mock)
[![Publish](https://github.com/kearisp/docker-modem-mock/actions/workflows/publish-latest.yml/badge.svg?event=release)](https://github.com/kearisp/docker-modem-mock/actions/workflows/publish-latest.yml)
[![License](https://img.shields.io/npm/l/docker-modem-mock)](https://github.com/kearisp/docker-modem-mock/blob/master/LICENSE)

[![npm total downloads](https://img.shields.io/npm/dt/docker-modem-mock.svg)](https://www.npmjs.com/package/docker-modem-mock)
[![bundle size](https://img.shields.io/bundlephobia/minzip/docker-modem-mock)](https://bundlephobia.com/package/docker-modem-mock)
![Coverage](https://gist.githubusercontent.com/kearisp/f17f46c6332ea3bb043f27b0bddefa9f/raw/coverage-docker-modem-mock-latest.svg)

A mock implementation of `docker-modem` for testing purposes. This package allows you to mock Docker API calls in your tests when your code interacts with Docker (e.g., creating containers), but you don't need a real Docker daemon or to test the actual container contents.

## Features

- **Image Management**: Pulling, building, listing, inspecting, and deleting images.
- **Container Lifecycle**: Creating, starting, stopping, listing, and inspecting containers.
- **Volume Management**: Creating, listing, inspecting, pruning, and removing volumes, including `Binds` and `Mounts` of containers.
- **Exec, Wait and Logs**: Set the output and exit codes of commands and containers, and check what was executed.
- **Fixture-based Responses**: Use pre-recorded or custom fixtures to simulate Docker API responses for complex operations like `pull` and `build`.
- **Dockerode Integration**: Seamlessly works with `dockerode` by replacing its underlying modem.
- **Mock Support**: Detailed list of supported Docker API methods can be found in [MOCK_SUPPORT.md](https://github.com/kearisp/docker-modem-mock/blob/master/MOCK_SUPPORT.md).

## Installation

```bash
npm install docker-modem-mock --save-dev
```

## Usage

### Basic Setup with Dockerode

```typescript
import Docker from "dockerode";
import { ModemMock, Fixtures } from "docker-modem-mock";

const docker = new Docker({
    modem: new ModemMock({
        mockFixtures: Fixtures.fromPath("./test/fixtures")
    })
});
```

### Pulling an Image

```typescript
const stream = await docker.pull("node:18");
stream.on("data", (chunk) => console.log(chunk.toString()));
stream.on("end", () => console.log("Pull complete"));
```

### Building an Image

```typescript
const stream = await docker.buildImage({
    context: "./path/to/context",
    src: ["Dockerfile", "index.js"]
}, {
    t: "my-image:latest"
});
```

### Container Lifecycle

```typescript
const container = await docker.createContainer({
    Image: "node:18",
    name: "my-container"
});

await container.start();
const inspect = await container.inspect();

console.log(inspect.State.Status); // "running"

await container.stop();
```

### Executing Commands

Every container has its own replies, which can also be bound to a command: the executable, the beginning of `Cmd`, or a pattern for the whole `Cmd`. Each command takes the next reply, and the last one repeats.

```typescript
modem.exec.for("mongo", "mongosh").reply({stdout: "shop\nblog\n"});
modem.exec.for("mongo", ["mongodump", "--db", "shop"]).reply({stdout: "dump"}, {stderr: "denied", exitCode: 1});
modem.exec.for("mongo", /SHOW DATABASES/).reply(({params}) => ({stdout: params.Cmd?.join(" ")}));
modem.exec.for("mongo").reply({exitCode: 127}); // any other command

// ...run the code under test

const [call] = modem.exec.for("mongo", "mongosh").calls;

call.params; // options of container.exec()
call.start; // options of exec.start()
call.stdin.toString();
call.resizes; // [{h, w}]
```

When a container stops, its running commands are interrupted with the exit code `137`, and its remaining replies are dropped. If the code under test restarts the container, set the replies in `onStart`:

```typescript
modem.containers.onStart("mongo", () => {
    modem.exec.for("mongo").reply({stdout: "ready"});
});
```

### Containers That Exit

```typescript
modem.containers.onStart(/-migration$/, ({params}) => {
    // Do what the container would do

    return {stderr: "No space left on device", exitCode: 1};
});

await container.start();
await container.wait(); // {StatusCode: 1}
await container.logs({stdout: true, stderr: true}); // Buffer
```

A container without `exitCode` keeps running. The test can control it:

```typescript
modem.containers.log("app", {stdout: "ready\n"});
modem.containers.exit("app", 1);
```

## Fixtures Structure

The mock relies on a specific directory structure for fixtures:

- `records/{version}/image/{imageName}/{tag}.json`: JSON file containing image inspection data.
- `records/{version}/pull/{imageName}/{tag}.jsonl`: JSONL file containing streaming output for image pull.
- `records/{version}/build-{builderVersion}/{imageName}/{tag}.jsonl`: JSONL file containing streaming output for image build.

## Fixtures recorder

Currently, fixtures must be recorded manually; a dedicated command for this will be created in the future.

For now, you can use the following script for this purpose:

```typescript
import Docker from "dockerode";
import { ModemRecorder, Fixtures } from "docker-modem-mock";
import Path from "path";

const docker = new Docker({
    modem: new ModemRecorder({
        recordFixtures: Fixtures.fromPath(Path.resolve("./your-fixtures-dir")),
        // Docker modem setting:
        socketPath: "/var/run/docker.sock"
    })
});

const image = docker.getImage("node:23");

await image.remove().catch(() => undefined);

const stream = await docker.pull("node:23");

stream.on("data", (chunk) => process.stdout.write(chunk.toString()));
stream.on("end", async () => {
    console.log(await image.inspect());
});
```

This script will record the pull response for the image to the `your-fixtures-dir/records/v1/pull/node/23.jsonl` file.

## API

### `ModemMock`

Inherits from `Modem`.

- `constructor(options: Options)`
  - `mockFixtures`: Optional `Fixtures` instance to load initial data.
- `registerFixtures(fixtures: Fixtures)`: Registers additional fixtures.
- `exec.for(containerName: string, command?: string | string[] | RegExp)`: Replies and calls of the commands in a container.
  - `reply(...replies)`: Replaces the replies. A reply is `{stdout, stderr, exitCode, waitStdin}` or a function that returns it.
  - `calls`: The recorded commands.
- `exec.calls`: The commands of all containers.
- `containers.onStart(name: string | RegExp, run)`: Sets what a container does on every start: `{stdout, stderr, exitCode}` or a function that returns it.
- `containers.log(nameOrId, {stdout, stderr})`: Adds output to the logs of a container.
- `containers.exit(nameOrId, exitCode = 0)`: Makes a running container exit.
- `reset()`: Resets the whole state: Docker objects, fixtures, replies, recorded calls, `onStart` handlers and logs. Open streams end, pending `wait` requests are rejected.

### `Fixtures`

- `static fromPath(path: string)`: Creates a `Fixtures` instance from a filesystem path.
- `static fromFS(fs: FileSystem)`: Creates a `Fixtures` instance from a `docker-modem-mock` FileSystem.

## License

MIT
