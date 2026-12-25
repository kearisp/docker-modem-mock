# Docker API Method Support

This document lists all Docker API methods and parameters that can be mocked using this package.

## Containers

| Method                   | Endpoint                        | Supported Parameters                                                                                                                                                                           | Support Level |
|:-------------------------|:--------------------------------|:-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|:-------------:|
| **List Containers**      | `GET /containers/json`          | `all`, `limit`, `filters` (see [Container list](#container-list))                                                                                                                              |    🟢 85%     |
| **Create Container**     | `POST /containers/create`       | `Image`, `Labels`, `name` (query), `HostConfig.NetworkMode`, `HostConfig.PortBindings`, `ExposedPorts`, `NetworkingConfig.EndpointsConfig`, `HostConfig.Binds`, `HostConfig.Mounts`, `Volumes`, `HostConfig.AutoRemove`; the rest is only shown (see [Container config](#container-config)) |    🟢 80%     |
| **Inspect Container**    | `GET /containers/{id}/json`     | `id`; `State.ExitCode`, `ExecIDs`, `Config.Tty` | 🟢 95% |
| **Start Container**      | `POST /containers/{id}/start`   | `id`; host port conflict check and auto-allocation                                                                                                                                             |    🟢 100%    |
| **Stop Container**       | `POST /containers/{id}/stop`    | `id`, `t`                                                                                                                                                                                      |    🟢 100%    |
| **Restart Container**    | `POST /containers/{id}/restart` | `id`, `t`                                                                                                                                                                                      |    🟢 100%    |
| **Rename Container**     | `POST /containers/{id}/rename`  | `id`, `name` (query)                                                                                                                                                                           |    🟢 100%    |
| **Resize Container TTY** | `POST /containers/{id}/resize`  | `id`, `h`, `w`                                                                                                                                                                                 |    🟢 100%    |
| **Kill Container**       | `POST /containers/{id}/kill`    | `id`, `signal`                                                                                                                                                                                 |    🟢 100%    |
| **Pause Container**      | `POST /containers/{id}/pause`   | `id`                                                                                                                                                                                           |    🟢 100%    |
| **Unpause Container**    | `POST /containers/{id}/unpause` | `id`                                                                                                                                                                                           |    🟢 100%    |
| **Remove Container**     | `DELETE /containers/{id}`       | `id`, `v` (removes anonymous volumes), `force`; `link` is ignored                                                                                                                              |    🟢 90%     |
| **List processes**       | `GET /containers/{id}/top`      | -                                                                                                                                                                                              |     🔴 0%     |
| **Get container logs**   | `GET /containers/{id}/logs`     | `follow`, `stdout`, `stderr`, `since`, `until`, `timestamps`, `tail` | 🟢 90% |
| **Get changes on FS**    | `GET /containers/{id}/changes`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Export container**     | `GET /containers/{id}/export`   | -                                                                                                                                                                                              |     🔴 0%     |
| **Get container stats**  | `GET /containers/{id}/stats`    | -                                                                                                                                                                                              |     🔴 0%     |
| **Update container**     | `POST /containers/{id}/update`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Wait container**       | `POST /containers/{id}/wait`    | `condition` (not-running, next-exit, removed) | 🟢 100% |
| **Archive container**    | `GET /containers/{id}/archive`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Extract to container** | `PUT /containers/{id}/archive`  | -                                                                                                                                                                                              |     🔴 0%     |
| **Attach to container**  | `POST /containers/{id}/attach`  | `stream`, `logs`, `stdin`, `stdout`, `stderr` (see [Attach](#attach)) | 🟢 90% |
| **Prune containers**     | `POST /containers/prune`        | `filters` (label, label!, until) | 🟢 95% |

### Container names

- A container is found by its full id, name (with or without the leading `/`) or the beginning of its id. A beginning that matches several containers fails with `400`.
- A container created without `name` gets a generated one, like `brave_turing`.
- A name that is already in use fails with `409`, and an invalid one with `400`, both on create and rename.

### Container config

- `Config` in the inspect response is built from the create request and the image, like in Docker: `Env` is merged, an own `Entrypoint` drops the image's `Cmd`, and `Hostname` is the short id by default. `Path`, `Args` and `Command` of the list follow from it.
- `HostConfig` shows the values from the request over the defaults of Docker 29. They are only shown, for example `Memory` doesn't limit anything.
- `Cmd` and `Entrypoint` have to be arrays, and a container without a command fails with `400`. So an image fixture needs `Config.Cmd` or `Config.Entrypoint`, unless the request has its own.

### Container list

- The newest container goes first. `limit` and the `status` filter count the stopped containers too, the other filters need `all` for that.
- Filters: `ancestor` (tag or id of the image, without its descendants), `before`, `exited`, `id`, `label`, `name` (a regular expression), `network`, `since`, `status`, `volume`. An unknown filter fails with `400`, and `expose`, `health`, `is-task`, `isolation` and `publish` with `501`.

### Container runs

- A container with `HostConfig.AutoRemove` is removed with its anonymous volumes when it exits or fails to start, but not on restart.
- A started container keeps running, unless the test sets an exit code with `modem.containers.onStart()` or calls `modem.containers.exit()`.
- State transitions, including the errors for a wrong state, match Docker 29. Among others, stopping a container that is not running fails with `304`, and removing a running one without `force` with `409`.
- `State.ExitCode` is `0` after stop and `137` after kill. Kill with `SIGTERM` or `SIGINT` exits with `0` or `130`, other signals leave the container running.
- Logs are framed with Docker's 8-byte headers, unless the container was created with `Tty: true`.
- Unlike in Docker, `wait` by the full id still returns the exit code of a container that was removed because of `AutoRemove`: a container of the mock may exit before its start request is over.

### Attach

- A container can be attached before its start. The stream gets the output of `modem.containers.onStart()` and `modem.containers.log()`, framed like the logs, and ends when the container exits. `logs: true` adds the previous output.
- Attaching to an exited container waits for its next run, like in Docker. When the container is removed, the stream ends, though Docker leaves it open for a container that never started.
- The input is recorded only with `stdin: true` and for a container created with `OpenStdin: true`, see `modem.containers.stdin()`. Closing it doesn't stop the container, use `modem.containers.exit()`.
- `detachKeys` and attaching via WebSocket are not supported.

### Ports

- `HostConfig.PortBindings` and `ExposedPorts` (plus the image's `Config.ExposedPorts`, if present) are stored on create.
- `Ports` in the list response (running containers only) and `NetworkSettings.Ports` in inspect mirror Docker: a binding without `HostIp` is published on both `0.0.0.0` and `::`; an exposed port without a binding has only `PrivatePort` and `Type` (`null` in inspect).
- An empty `HostPort` is assigned a free host port starting from `32768` on start.
- Host ports are checked on **start** (like Docker, not on create). A port already bound by a running container fails with `500` and `driver failed programming external connectivity on endpoint <name> (<id>): Bind for <ip>:<port> failed: port is already allocated`.
- Exposed ports of an image are only known when its fixture or the options of `modem.images.add()` contain `Config.ExposedPorts`.

## Images

| Method            | Endpoint                  | Supported Parameters        |       Support Level        |
|:------------------|:--------------------------|:----------------------------|:--------------------------:|
| **List Images**   | `GET /images/json`        | `filters` (before, dangling, label, label!, reference, since, until); `all`, `digests` and `shared-size` are ignored | 🟢 90% |
| **Pull Image**    | `POST /images/create`     | `fromImage`, `tag`          | 🟡 70% (requires fixtures, unless the image is already there) |
| **Build Image**   | `POST /build`             | `t`, `version`              | 🟡 50% (requires fixtures) |
| **Inspect Image** | `GET /images/{name}/json` | `name`                      |           🟢 90%           |
| **Remove Image**  | `DELETE /images/{name}`   | `name`, `force`; `409` while a container uses the image; `noprune` is ignored | 🟢 90% |
| **Get image history**| `GET /images/{name}/history` | -                        |           🔴 0%            |
| **Push image**    | `POST /images/{name}/push`| -                           |           🔴 0%            |
| **Tag image**     | `POST /images/{name}/tag` | `repo`, `tag`               |           🟢 100%          |
| **Search images** | `GET /images/search`      | -                           |           🔴 0%            |
| **Prune images**  | `POST /images/prune`      | `filters` (dangling, label, label!, until) | 🟢 95%      |
| **Commit container**| `POST /commit`          | -                           |           🔴 0%            |
| **Export image**  | `GET /images/{name}/get`  | -                           |           🔴 0%            |
| **Import image**  | `POST /images/load`       | -                           |           🔴 0%            |

### Image data

- An image is found by its name (`latest` by default, `docker.io/library/` may be omitted), digest, id or the beginning of its id.
- A tag belongs to one image. When a pull, a build or `tag` gives it to another one, the previous image stays without this tag. Pulling the same image again doesn't duplicate it.
- `pull` and `build` replay their fixtures. Without a fixture, `pull` succeeds only for an image that the mock already has, for example after `modem.images.add()`. Otherwise `pull` fails with `404` and `build` with `500`, and the message names the missing file.
- The inspect response is the recorded image fixture, or what was passed to `modem.images.add()`, with the current `RepoTags` and `RepoDigests`. The list takes `Created`, `Size`, `Labels`, `RepoDigests` and `Descriptor` from it too.

## Networks

| Method                   | Endpoint                         | Supported Parameters                                                                             | Support Level  |
|:-------------------------|:---------------------------------|:-------------------------------------------------------------------------------------------------|:--------------:|
| **List networks**        | `GET /networks`                  | `filters` (dangling, driver, id, label, name, scope, type)                                       |     🟢 95%     |
| **Inspect network**      | `GET /networks/{id}`             | `id`                                                                                             |     🟢 80%     |
| **Remove network**       | `DELETE /networks/{id}`          | `id`; `403` for a predefined network or while a running container uses the network               |     🟢 95%     |
| **Create network**       | `POST /networks/create`          | `Name`, `Driver`, `Internal`, `Attachable`, `Ingress`, `EnableIPv4`, `EnableIPv6`, `IPAM`, `Options`, `Labels` | 🟢 85% |
| **Connect container**    | `POST /networks/{id}/connect`    | `Container`, `EndpointConfig` (`Aliases`, `DriverOpts`)                                          |     🟢 80%     |
| **Disconnect container** | `POST /networks/{id}/disconnect` | `Container`, `Force`                                                                             |     🟢 90%     |
| **Prune networks**       | `POST /networks/prune`           | `filters` (label, label!, until)                                                                 |     🟢 95%     |

### Containers in networks

- The mock doesn't allocate subnets, IP and MAC addresses: these fields stay empty.
- Like in Docker, a container is listed in `Containers` of a network only while it's running, so a network of stopped containers can be removed. Such a container fails to start with `404` until a network with the same name is created again.
- `NetworkID` and `EndpointID` of a container are filled right after create, while Docker does it on start.
- The network driver isn't checked: a network is created with any `Driver`.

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
| **Get info**      | `GET /info`               | -                    |    🟢 80%     |
| **Get version**   | `GET /version`            | -                    |    🟢 100%    |
| **Ping**          | `GET /_ping`              | -                    |    🟢 100%    |
| **Events**        | `GET /events`             | -                    |     🔴 0%     |
| **Data usage**    | `GET /system/df`          | -                    |     🔴 0%     |

- The mock introduces itself as Docker 29.6.1 with the API 1.55 on linux/amd64. The values are the same on every machine, only the numbers of containers and images in `info` depend on the state of the mock.
- `modem.version` doesn't affect the answers, and an old API version isn't rejected.

### Unsupported methods

A method that the mock doesn't implement fails with `statusCode` `501` and the message `docker-modem-mock doesn't support GET /system/df`.

---

### Color Legend:
- 🟢 **80-100%**: Method is fully or almost fully implemented according to the Docker API.
- 🟡 **50-79%**: Basic implementation, only main parameters are supported, or functionality depends on fixtures.
- 🔴 **< 50%**: Minimal support or the method is only declared.
