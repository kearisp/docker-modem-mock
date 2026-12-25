import {EndpointSettings} from "../types/EndpointSettings";
import {Network} from "../types/Network";
import {generateId} from "./generateId";


export const buildEndpoint = (network: Network, config?: Partial<EndpointSettings> | null): EndpointSettings => {
    return {
        NetworkID: network.Id,
        EndpointID: generateId(),
        Gateway: "",
        IPAddress: "",
        IPPrefixLen: 0,
        IPv6Gateway: "",
        GlobalIPv6Address: "",
        GlobalIPv6PrefixLen: 0,
        MacAddress: "",
        Aliases: config?.Aliases ? [...config.Aliases] : null,
        DriverOpts: config?.DriverOpts ? {...config.DriverOpts} : null
    };
};
