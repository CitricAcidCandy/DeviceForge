# DeviceForge

**English** · [简体中文](docs/README.zh-CN.md)

DeviceForge is a browser-based workbench for mobile developers and QA teams. Connect a phone to a Windows host, open the workbench from your laptop, and install a build, mirror the screen, or record a performance trace. The browser, HTTP API, and MCP clients share the same devices, jobs, logs, and artifacts.

![DeviceForge device workspace with a selected Android device, screen preview, and capture controls](docs/images/device-workspace.png)

## What you can do

- **Work with a device.** Switch between connected devices, launch apps, take screenshots, and control a mirrored Android screen. The preview is labeled when mirroring is off.
- **Test a build.** Drop an APK, APKS, or AAB into the app panel. Inspect package metadata and signatures, then install the build with the required tools.
- **Investigate a slowdown.** Start sampling when an app launches. Compare frame rate, CPU usage, and memory, then inspect call stacks on supported devices.
- **Automate a workflow.** Run device actions through HTTP or MCP and follow the job through to its logs and output files.

Available actions depend on the installed plugins, host tools, and device permissions. Android and HarmonyOS providers expose different capabilities. The full distribution currently targets **Windows x64**.

## Quick start

Install [Node.js](https://nodejs.org/) **22.18 or later** with npm on the host. If you already have a trusted DeviceForge `.tgz`, open PowerShell in its folder and use its actual filename in the command below. You only need Rust when building from source.

> **Network access**  A fresh installation listens on all IPv4 interfaces by default. Authentication is off unless you configure `APK_API_TOKEN`. Use a trusted LAN and keep both ports off the public internet. For local access only, append `start --ip 127.0.0.1` to the command.

```powershell
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge
```

Open [the workbench](http://127.0.0.1:7030). From another computer, replace `127.0.0.1` with the host's LAN address. Press **Ctrl+C** in the host terminal to stop the server.

### Connect your first Android device

1. Open **Market** and check the Android device plugin. Full builds with revision tracking install missing bundled plugins and update changed code at startup, even when the version number stays the same. Settings, data and disabled states are preserved. Newer versions and plugins you removed are left alone.
2. Open the plugin's dependencies and sync missing tools. DeviceForge checks local tools and the shared cache first. Downloads require a reachable market or upstream source. For Java-based tools, install Java on the host, set `JAVA_HOME` or add `java` to `PATH`, restart DeviceForge, and scan again.
3. Enable USB debugging, connect the phone to the host, and approve the debugging prompt on the phone. Open **Devices**, refresh the list, select the phone, and start mirroring.

### Build from source

Install stable Rust with support for the 2024 edition and the MSVC C++ build tools. The first build downloads dependencies, including the public [DeviceForge SDK](https://github.com/CitricAcidCandy/DeviceForge-SDK). No sibling checkout is required.

```powershell
git clone https://github.com/CitricAcidCandy/DeviceForge.git
cd DeviceForge
npm ci --ignore-scripts
npm ci --prefix frontend --ignore-scripts
$env:CARGO_INCREMENTAL = '0'
npm run pack:full
```

Find the `.tgz` in `artifacts/full-package/npm/` and follow the quick start above. A successful rebuild replaces the previous output. The default package excludes the AI assistant and AI SDK plugins. Third-party tools may require separate downloads.

| Command | Output |
| --- | --- |
| `npm run pack:cli` | Host and web client without bundled business plugins |
| `npm run pack:official-plugins` | Installable ZIPs in `artifacts/plugins/` |
| `npm run pack:all` | Official plugins, full package, and standalone resource server |

See the [packaging guide](docs/官方插件合包与统一构建.md) for build options and the [registry guide](resource-server/docs/npx发行入口.md) for running a version published by your team.

## HTTP and MCP

| Interface | Default local address | Port option |
| --- | --- | --- |
| Workbench and HTTP API | `http://127.0.0.1:7030` | `--port` |
| MCP over Streamable HTTP | `http://127.0.0.1:7032/mcp` | `--mcp-port` |

Point your MCP client at the second address. If authentication is enabled, send `Authorization: Bearer <token>`. The default Index exposes only `deviceforge.search` and `deviceforge.execute`. Search with `{"query":"devices"}`, or skip search when you know the ID. For example, call `deviceforge.execute` with `{"id":"deviceforge.list_devices","arguments":{}}`. Legacy clients that call tools by their original names must use `/mcp?mode=full`. See the [MCP guide](backend/docs/guides/MCP服务.md).

## Plugins and storage

A plugin can provide host operations, browser UI, or both. Install a trusted ZIP from the market's local import dialog, or connect the CLI to a running host from a second terminal.

```powershell
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge plugin install ./my-plugin.zip
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge plugin list
```

Plugins run as trusted code. Review their source before installation. To share releases within a team, run `npm run start:resource-server` from the repository and set `start --marketplace-url http://127.0.0.1:7040` on the same host. The [resource server](resource-server/README.md) is optional for local imports.

Data lives on the host under `~/.deviceforge` by default. `--data-dir` or `DEVICEFORGE_DATA_DIR` selects the data directory, including `config.json`. `DEVICEFORGE_USER_DIR` controls installed plugins, shared tools, and plugin settings separately. Logs default to `logs/` under the data directory and can be moved with `DEVICEFORGE_LOG_DIR`.

The optional `context.extensions.surfaces` SDK capability lets a plugin contribute actions or views to host-owned tool groups and non-modal windows, with host-managed resizing, screen avoidance, focus and per-tool layout restore. Plugins can also define their own surfaces for other plugins to extend. Existing canvas tool plugins keep their `@1` data and fall back to their original UI on hosts without this capability. See the [public extensions examples](examples/extensions/README.md) and the [2026-12-22 verification record](docs/通用插件扩展验收-20261222.md) for runnable UI, device-provider, automation and recursive-extension cases and the measured coverage boundaries.

## Development

[Backend](backend/README.md) · [Frontend](frontend/README.md) · [CLI](cli/README.md) · [Plugin examples](examples/) · [SDK](https://github.com/CitricAcidCandy/DeviceForge-SDK)

[Report a bug](https://github.com/CitricAcidCandy/DeviceForge/issues) with the host version, OS, device model, plugin versions, reproduction steps, and expected and observed results. Remove credentials, device identifiers, and personal data from logs and screenshots. For pull requests, include focused tests and state which platforms you verified.

## License and acknowledgments

DeviceForge is released under the [MIT License](LICENSE). We thank the authors and maintainers of the tools, libraries, and design resources that make DeviceForge possible. See [Third-party acknowledgments](THIRD_PARTY_NOTICES.md) for direct dependencies, tool authors, and project links. Third-party works retain their own terms.
