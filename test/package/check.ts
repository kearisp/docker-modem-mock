// Compiled in a project where the packed package is installed, see .github/workflows/test.yml
import {
    FileSystem,
    Fixtures,
    ModemMock,
    ModemRecorder
} from "docker-modem-mock";
import type {
    CommandMatch,
    ContainerHandler,
    ContainerInfo,
    ContainerOutput,
    ContainerParams,
    ContainerRun,
    ContainersControl,
    ExecCall,
    ExecControl,
    ExecHandler,
    ExecParams,
    ExecQueue,
    ExecReply,
    ExecStartParams,
    FileSystemDriver,
    ImageOptions,
    ImagesControl,
    Output
} from "docker-modem-mock";


export type PublicTypes = [
    CommandMatch,
    ContainerHandler,
    ContainerInfo,
    ContainerOutput,
    ContainerParams,
    ContainerRun,
    ContainersControl,
    ExecCall,
    ExecControl,
    ExecHandler,
    ExecParams,
    ExecQueue,
    ExecReply,
    ExecStartParams,
    FileSystemDriver,
    ImageOptions,
    ImagesControl,
    Output
];

const fixtures: Fixtures = Fixtures.fromFS(new FileSystem("./fixtures")),
      modem = new ModemMock({mockFixtures: fixtures});

// The options and the parent class come from @types/docker-modem
new ModemRecorder({recordFixtures: fixtures, socketPath: "/var/run/docker.sock"});
modem.demuxStream(process.stdin, process.stdout, process.stderr);

export const id: string = modem.images.add("app:1", {Config: {Cmd: ["npm", "start"]}});

modem.exec.for("app", "npm").reply(({params}) => ({stdout: params.Cmd?.join(" ")}));
modem.containers.onStart(/^app/, ({name}) => ({stdout: name, exitCode: 1}));

// @ts-expect-error The types aren't lost, `any` would accept this
modem.images.add(1);
// @ts-expect-error The same for the options of docker-modem
new ModemMock({port: {}});
