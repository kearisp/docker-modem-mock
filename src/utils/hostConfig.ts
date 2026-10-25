import {clone} from "./clone";


// What Docker 29 shows for a container created without HostConfig
const getDefaults = (): Record<string, any> => ({
    Binds: null,
    ContainerIDFile: "",
    LogConfig: {
        Type: "json-file",
        Config: {}
    },
    NetworkMode: "bridge",
    PortBindings: {},
    RestartPolicy: {
        Name: "no",
        MaximumRetryCount: 0
    },
    AutoRemove: false,
    VolumeDriver: "",
    VolumesFrom: null,
    ConsoleSize: [0, 0],
    CapAdd: null,
    CapDrop: null,
    CgroupnsMode: "private",
    Dns: null,
    DnsOptions: null,
    DnsSearch: null,
    ExtraHosts: null,
    GroupAdd: null,
    IpcMode: "private",
    Cgroup: "",
    Links: null,
    OomScoreAdj: 0,
    PidMode: "",
    Privileged: false,
    PublishAllPorts: false,
    ReadonlyRootfs: false,
    SecurityOpt: null,
    UTSMode: "",
    UsernsMode: "",
    ShmSize: 67108864,
    Runtime: "runc",
    Isolation: "",
    CpuShares: 0,
    Memory: 0,
    NanoCpus: 0,
    CgroupParent: "",
    BlkioWeight: 0,
    BlkioWeightDevice: null,
    BlkioDeviceReadBps: null,
    BlkioDeviceWriteBps: null,
    BlkioDeviceReadIOps: null,
    BlkioDeviceWriteIOps: null,
    CpuPeriod: 0,
    CpuQuota: 0,
    CpuRealtimePeriod: 0,
    CpuRealtimeRuntime: 0,
    CpusetCpus: "",
    CpusetMems: "",
    Devices: null,
    DeviceCgroupRules: null,
    DeviceRequests: null,
    MemoryReservation: 0,
    MemorySwap: 0,
    MemorySwappiness: null,
    OomKillDisable: false,
    PidsLimit: null,
    Ulimits: null,
    CpuCount: 0,
    CpuPercent: 0,
    IOMaximumIOps: 0,
    IOMaximumBandwidth: 0,
    MaskedPaths: [
        "/proc/acpi", "/proc/asound", "/proc/interrupts", "/proc/kcore", "/proc/keys", "/proc/latency_stats",
        "/proc/sched_debug", "/proc/scsi", "/proc/timer_list", "/proc/timer_stats",
        "/sys/devices/virtual/powercap", "/sys/firmware"
    ],
    ReadonlyPaths: [
        "/proc/bus", "/proc/fs", "/proc/irq", "/proc/sys", "/proc/sysrq-trigger"
    ]
});

/** Puts the values from the create request over the default ones. An empty value doesn't replace a default. */
export const buildHostConfig = (params: Record<string, any> = {}): Record<string, any> => {
    const defaults = getDefaults(),
          config = {...defaults};

    for(const [key, value] of Object.entries(clone(params))) {
        if(value !== null && value !== "") {
            config[key] = value;
        }
    }

    config.RestartPolicy = {
        Name: config.RestartPolicy.Name || defaults.RestartPolicy.Name,
        MaximumRetryCount: config.RestartPolicy.MaximumRetryCount || 0
    };

    config.LogConfig = {
        Type: config.LogConfig.Type || defaults.LogConfig.Type,
        Config: config.LogConfig.Config || {}
    };

    config.ShmSize = config.ShmSize || defaults.ShmSize;

    if(config.Memory > 0 && !config.MemorySwap) {
        config.MemorySwap = config.Memory * 2;
    }

    return config;
};
