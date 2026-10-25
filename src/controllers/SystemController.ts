import {Controller, Get} from "../http";
import {DockerStorage} from "../makes/DockerStorage";


// The values are the same on every machine, so tests may rely on them
const VERSION = "29.6.1",
      API_VERSION = "1.55",
      MIN_API_VERSION = "1.40",
      KERNEL_VERSION = "6.12.0",
      GIT_COMMIT = "8ec5ab3",
      GO_VERSION = "go1.26.4",
      BUILD_TIME = "2026-06-26T11:41:04.000000000+00:00",
      CONTAINERD_COMMIT = "e53c7c1516c3b2bff98eb76f1f4117477e6f4e66",
      RUNC_COMMIT = "v1.3.6-0-g491b69ba",
      INIT_COMMIT = "de40ad0";

@Controller()
export class SystemController {
    public constructor(
        protected readonly storage: DockerStorage
    ) {}

    // The modem returns a buffer when the response isn't JSON
    @Get("_ping")
    public ping(): Buffer {
        return Buffer.from("OK");
    }

    @Get("version")
    public version() {
        return {
            Platform: {
                Name: "Docker Engine - Community"
            },
            Version: VERSION,
            ApiVersion: API_VERSION,
            MinAPIVersion: MIN_API_VERSION,
            Os: "linux",
            Arch: "amd64",
            Components: [
                {
                    Name: "Engine",
                    Version: VERSION,
                    Details: {
                        ApiVersion: API_VERSION,
                        Arch: "amd64",
                        BuildTime: BUILD_TIME,
                        Experimental: "false",
                        GitCommit: GIT_COMMIT,
                        GoVersion: GO_VERSION,
                        KernelVersion: KERNEL_VERSION,
                        MinAPIVersion: MIN_API_VERSION,
                        Os: "linux"
                    }
                },
                {
                    Name: "containerd",
                    Version: "v2.2.5",
                    Details: {
                        GitCommit: CONTAINERD_COMMIT
                    }
                },
                {
                    Name: "runc",
                    Version: "1.3.6",
                    Details: {
                        GitCommit: RUNC_COMMIT
                    }
                },
                {
                    Name: "docker-init",
                    Version: "0.19.0",
                    Details: {
                        GitCommit: INIT_COMMIT
                    }
                }
            ],
            GitCommit: GIT_COMMIT,
            GoVersion: GO_VERSION,
            KernelVersion: KERNEL_VERSION,
            BuildTime: BUILD_TIME
        };
    }

    @Get("info")
    public info() {
        const {containers, images} = this.storage,
              running = containers.filter(({State}) => State.Running && !State.Paused).length,
              paused = containers.filter(({State}) => State.Paused).length;

        return {
            ID: "00000000-0000-0000-0000-000000000000",
            Containers: containers.length,
            ContainersRunning: running,
            ContainersPaused: paused,
            ContainersStopped: containers.length - running - paused,
            Images: images.length,
            Driver: "overlayfs",
            DriverStatus: [["driver-type", "io.containerd.snapshotter.v1"]],
            Plugins: {
                Volume: ["local"],
                Network: ["bridge", "host", "ipvlan", "macvlan", "null", "overlay"],
                Authorization: null,
                Log: ["awslogs", "fluentd", "gcplogs", "gelf", "journald", "json-file", "local", "splunk", "syslog"]
            },
            MemoryLimit: true,
            SwapLimit: true,
            CpuCfsPeriod: true,
            CpuCfsQuota: true,
            CPUShares: true,
            CPUSet: true,
            PidsLimit: true,
            IPv4Forwarding: true,
            Debug: false,
            NFd: 0,
            OomKillDisable: false,
            NGoroutines: 0,
            SystemTime: new Date().toISOString(),
            LoggingDriver: "json-file",
            CgroupDriver: "cgroupfs",
            CgroupVersion: "2",
            NEventsListener: 0,
            KernelVersion: KERNEL_VERSION,
            OperatingSystem: "Docker Modem Mock",
            OSVersion: "",
            OSType: "linux",
            Architecture: "x86_64",
            IndexServerAddress: "https://index.docker.io/v1/",
            RegistryConfig: {
                InsecureRegistryCIDRs: ["::1/128", "127.0.0.0/8"],
                IndexConfigs: {
                    "docker.io": {
                        Name: "docker.io",
                        Mirrors: [],
                        Secure: true,
                        Official: true
                    }
                },
                Mirrors: null
            },
            NCPU: 4,
            MemTotal: 8 * 1024 ** 3,
            GenericResources: null,
            DockerRootDir: "/var/lib/docker",
            HttpProxy: "",
            HttpsProxy: "",
            NoProxy: "",
            Name: "docker-modem-mock",
            Labels: [],
            ExperimentalBuild: false,
            ServerVersion: VERSION,
            Runtimes: {
                "io.containerd.runc.v2": {
                    path: "runc"
                },
                runc: {
                    path: "runc"
                }
            },
            DefaultRuntime: "runc",
            Swarm: {
                NodeID: "",
                NodeAddr: "",
                LocalNodeState: "inactive",
                ControlAvailable: false,
                Error: "",
                RemoteManagers: null
            },
            LiveRestoreEnabled: false,
            Isolation: "",
            InitBinary: "docker-init",
            ContainerdCommit: {
                ID: CONTAINERD_COMMIT
            },
            RuncCommit: {
                ID: RUNC_COMMIT
            },
            InitCommit: {
                ID: INIT_COMMIT
            },
            SecurityOptions: ["name=seccomp,profile=builtin", "name=cgroupns"],
            Warnings: null
        };
    }
}
