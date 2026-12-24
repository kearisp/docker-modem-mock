# Docker API Method Support

This document lists all Docker API methods and parameters that can be mocked using this package.

## Containers

| Method                   | Endpoint                        | Supported Parameters                                                                                                                                                                           | Support Level |
|:-------------------------|:--------------------------------|:-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|:-------------:|
| **List Containers**      | `GET /containers/json`          | `all`, `filters` (name, status, label); `Ports` in response                                                                                                                                    |    🟢 85%     |
| **Create Container**     | `POST /containers/create`       | `Image`, `Labels`, `name` (query), `HostConfig.NetworkMode`, `HostConfig.PortBindings`, `ExposedPorts`, `NetworkingConfig.EndpointsConfig`, `HostConfig.Binds`, `HostConfig.Mounts`, `Volumes` |    🟡 80%     |
| **Inspect Container**    | `GET /containers/{id}/json`     | `id`; `State.ExitCode`, `ExecIDs`, `Config.Tty` | 🟢 95% |
| **Start Container**      | `POST /containers/{id}/start`   | `id`; host port conflict check and auto-allocation                                                                                                                                             |    🟢 100%    |
| **Stop Container**       | `POST /containers/{id}/stop`    | `id`, `t`                                                                                                                                                                                      |    🟢 100%    |
| **Restart Container**    | `POST /containers/{id}/restart` | `id`, `t`                                                                                                                                                                                      |    🟢 100%    |
| **Rename Container**     | `POST /containers/{id}/rename`  | `id`, `name` (query)                                                                                                                                                                           |    🟢 100%    |
| **Resize Container TTY** | `POST /containers/{id}/resize`  | `id`, `h`, `w`                                                                                                                                                                                 |    🟢 100%    |
| **Kill Container**       | `POST /containers/{id}/kill`    | `id`, `signal`                                                                                                                                                                                 |    🟢 100%    |
| **Pause Container**      | `POST /containers/{id}/pause`   | `id`                                                                                                                                                                                           |    🟢 100%    |
| **Unpause Container**    | `POST /containers/{id}/unpause` | `id`                                                                                                                                                                                           |    🟢 100%    |
| **Remove Container**     | `DELETE /containers/{id}`       | `id`, `v` (removes anonymous volumes), `force`, `link`                                                                                                                                         |    🟡 70%     |
| **List processes**       | `GET /containers/{id}/top`      | -                                                                                                                                                                                              |     🔴 0%     |
| **Get container logs**   | `GET /containers/{id}/logs`     | `follow`, `stdout`, `stderr`, `since`, `until`, `timestamps`, `tail` | 🟢 90% |
| **Get changes on FS**    | `GET /containers/{id}/changes`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Export container**     | `GET /containers/{id}/export`   | -                                                                                                                                                                                              |     🔴 0%     |
| **Get container stats**  | `GET /containers/{id}/stats`    | -                                                                                                                                                                                              |     🔴 0%     |
| **Update container**     | `POST /containers/{id}/update`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Wait container**       | `POST /containers/{id}/wait`    | `condition` (not-running, next-exit, removed) | 🟢 100% |
| **Archive container**    | `GET /containers/{id}/archive`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Extract to container** | `PUT /containers/{id}/archive`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Prune containers**     | `POST /containers/prune`        | -                                                                                                                                                                                              |     🔴 0%     |

### Container runs

- A started container keeps running, unless the test sets an exit code with `modem.containers.onStart()` or calls `modem.containers.exit()`.
- State transitions, including the errors for a wrong state, match Docker 29. Among others, stopping a container that is not running fails with `304`, and removing a running one without `force` with `409`.
- `State.ExitCode` is `0` after stop and `137` after kill. Kill with `SIGTERM` or `SIGINT` exits with `0` or `130`, other signals leave the container running.
- Logs are framed with Docker's 8-byte headers, unless the container was created with `Tty: true`.

## Images

| Method            | Endpoint                  | Supported Parameters        |       Support Level        |
|:------------------|:--------------------------|:----------------------------|:--------------------------:|
| **List Images**   | `GET /images/json`        | `all`, `filters`, `digests` |           🟢 80%           |
| **Pull Image**    | `POST /images/create`     | `fromImage`, `tag`          | 🟡 50% (requires fixtures) |
| **Build Image**   | `POST /build`             | `t`, `version`              | 🟡 50% (requires fixtures) |
| **Inspect Image** | `GET /images/{name}/json` | `name`                      |           🟢 90%           |
| **Remove Image**  | `DELETE /images/{name}`   | `name`, `force`, `noprune`  |           🟡 70%           |
| **Get image history**| `GET /images/{name}/history` | -                        |           🔴 0%            |
| **Push image**    | `POST /images/{name}/push`| -                           |           🔴 0%            |
| **Tag image**     | `POST /images/{name}/tag` | -                           |           🔴 0%            |
| **Search images** | `GET /images/search`      | -                           |           🔴 0%            |
| **Prune images**  | `POST /images/prune`      | -                           |           🔴 0%            |
| **Commit container**| `POST /commit`          | -                           |           🔴 0%            |
| **Export image**  | `GET /images/{name}/get`  | -                           |           🔴 0%            |
| **Import image**  | `POST /images/load`       | -                           |           🔴 0%            |

## Networks

| Method                   | Endpoint                         | Supported Parameters                                                                             | Support Level  |
|:-------------------------|:---------------------------------|:-------------------------------------------------------------------------------------------------|:--------------:|
| **List networks**        | `GET /networks`                  | -                                                                                                |     🟡 60%     |
| **Inspect network**      | `GET /networks/{id}`             | `id`                                                                                             |     🟡 70%     |
| **Remove network**       | `DELETE /networks/{id}`          | -                                                                                                |     🔴 0%      |
| **Create network**       | `POST /networks/create`          | `Name`, `Driver`, `Internal`, `Attachable`, `Ingress`, `EnableIPv6`, `IPAM`, `Options`, `Labels` |     🟢 80%     |
| **Connect container**    | `POST /networks/{id}/connect`    | -                                                                                                |     🔴 0%      |
| **Disconnect container** | `POST /networks/{id}/disconnect` | -                                                                                                |     🔴 0%      |
| **Prune networks**       | `POST /networks/prune`           | -                                                                                                |     🔴 0%      |

## Volumes

| Method            | Endpoint                  | Supported Parameters                                          | Support Level |
|:------------------|:--------------------------|:--------------------------------------------------------------|:-------------:|
| **List volumes**  | `GET /volumes`            | `filters` (name, driver, label, dangling)                     |    🟢 90%     |
| **Inspect volume**| `GET /volumes/{name}`     | `name`                                                        |    🟢 95%     |
| **Remove volume** | `DELETE /volumes/{name}`  | `name`, `force`; `409` while a container uses the volume      |    🟢 90%     |
| **Create volume** | `POST /volumes/create`    | `Name`, `Driver` (`local` only), `DriverOpts`, `Labels`       |    🟡 75%     |
| **Prune volumes** | `POST /volumes/prune`     | `filters` (label, all)                                        |    🟢 85%     |

### Volumes in containers

- `HostConfig.Binds`, `HostConfig.Mounts` (`bind`, `volume`, `tmpfs`) and `Volumes` are validated on **create** with Docker's error messages and shown in `Mounts` of the inspect response.
- A named volume that doesn't exist yet is created together with the container (`Mounts[].VolumeOptions.Labels` and `DriverConfig` are used only for a new volume). A volume without a source is anonymous and is removed by `DELETE /containers/{id}?v=true`.
- Only absolute paths are treated as host paths (Windows paths are not supported yet).

## Exec

| Method            | Endpoint                      | Supported Parameters | Support Level |
|:------------------|:------------------------------|:---------------------|:-------------:|
| **Exec create**   | `POST /containers/{id}/exec`  | `Cmd`, `AttachStdin`, `AttachStdout`, `AttachStderr`, `Tty`; the rest is only recorded | 🟢 80% |
| **Exec start**    | `POST /exec/{id}/start`       | `Detach`, `hijack`, `stdin`; the output is set by the test | 🟢 90% |
| **Exec inspect**  | `GET /exec/{id}/json`         | `id` | 🟢 90% |
| **Exec resize**   | `POST /exec/{id}/resize`      | `h`, `w` (recorded) | 🟢 100% |

- Replies are set with `modem.exec.for(container, command).reply()`. Without them a command has no output and exits with `0`.
- The output is framed with Docker's 8-byte headers, unless the command was created with `Tty: true`.
- A command waits until stdin is closed only if it was created with `AttachStdin: true` and started with `stdin: true`. `waitStdin` of a reply overrides that.
- When the container stops, its running commands end with `137` and its remaining replies are dropped. When it is renamed, its replies and calls move to the new name.

## Sessions

| Method             | Endpoint        | Supported Parameters  |     Support Level       |
|:-------------------|:----------------|:----------------------|:-----------------------:|
| **Create Session** | `POST /session` | -                     | 🟢 100% (Duplex stream) |

## System

| Method            | Endpoint                  | Supported Parameters | Support Level |
|:------------------|:--------------------------|:---------------------|:-------------:|
| **Check auth**    | `POST /auth`              | -                    |     🔴 0%     |
| **Get info**      | `GET /info`               | -                    |     🔴 0%     |
| **Get version**   | `GET /version`            | -                    |     🔴 0%     |
| **Ping**          | `GET /_ping`              | -                    |     🔴 0%     |
| **Events**        | `GET /events`             | -                    |     🔴 0%     |
| **Data usage**    | `GET /system/df`          | -                    |     🔴 0%     |

### Ports

- `HostConfig.PortBindings` and `ExposedPorts` (plus the image's `Config.ExposedPorts`, if present) are stored on create.
- `Ports` in the list response (running containers only) and `NetworkSettings.Ports` in inspect mirror Docker: a binding without `HostIp` is published on both `0.0.0.0` and `::`; an exposed port without a binding has only `PrivatePort` and `Type` (`null` in inspect).
- An empty `HostPort` is assigned a free host port starting from `32768` on start.
- Host ports are checked on **start** (like Docker, not on create). A port already bound by a running container fails with `500` and `driver failed programming external connectivity on endpoint <name> (<id>): Bind for <ip>:<port> failed: port is already allocated`.
- Exposed ports of an image are only known when the pulled image fixture contains `Config.ExposedPorts`.

---

### Color Legend:
- 🟢 **80-100%**: Method is fully or almost fully implemented according to the Docker API.
- 🟡 **50-79%**: Basic implementation, only main parameters are supported, or functionality depends on fixtures.
- 🔴 **< 50%**: Minimal support or the method is only declared.
