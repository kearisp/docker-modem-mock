import {FileSystem} from "@wocker/helpers";
import Docker from "dockerode";
import {Fixtures} from "../src/makes/Fixtures";
import {ModemMock} from "../src/makes/ModemMock";


const fixtures = Fixtures.fromFS(new FileSystem(`${__dirname}/../fixtures`));

export const createDocker = async (options: object = {}) => {
    const modem = new ModemMock({...options, mockFixtures: fixtures}),
          docker: any = new Docker({modem} as any);

    await readAll(await docker.pull("node:23"));

    const create = (name: string, params: object = {}) => docker.createContainer({name, Image: "node:23", ...params});

    const run = async (name: string, params: object = {}) => {
        const container = await create(name, params);

        await container.start();

        return container;
    };

    return {modem, docker, create, run};
};

export const readChunks = (stream: NodeJS.ReadableStream): Promise<Buffer[]> => {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];

        stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        stream.on("end", () => resolve(chunks));
        stream.on("error", reject);
    });
};

export const readAll = async (stream: NodeJS.ReadableStream): Promise<Buffer> => {
    return Buffer.concat(await readChunks(stream));
};

export const frame = (type: number, content: string): Buffer => {
    return Buffer.concat([Buffer.from([type, 0, 0, 0, 0, 0, 0, content.length]), Buffer.from(content)]);
};
