// Runs in a project where the packed package is installed, see .github/workflows/test.yml
import assert from "assert";
import Docker from "dockerode";
import {ModemMock} from "docker-modem-mock";


const modem = new ModemMock(),
      docker = new Docker({modem});

modem.images.add("app:1");

const container = await docker.createContainer({Image: "app:1", name: "app"});

await container.start();

assert.strictEqual((await container.inspect()).State.Status, "running");

modem.containers.exit("app", 3);

assert.deepStrictEqual(await container.wait(), {StatusCode: 3});
