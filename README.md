# @kinhirozane/dsh-gitbash

A Git Bash shell integration for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness).

`@kinhirozane/dsh-gitbash` provides a native Git Bash environment for DSH agents on Windows. It enables the `bash` tool to execute commands through Git for Windows in the `standard`, `ptc`, and `cordis` presets.

## Features

- **Git Bash execution** — Run shell commands using Git for Windows.
- **Bash compatibility** — Use Bash syntax and the Git Bash environment instead of PowerShell.
- **Background execution** — Retains the standard DSH Bash tool's background job support.
- **Sandbox integration** — Uses DSH's existing command execution and permission mechanisms.
- **Preset support** — Available in `standard`, `ptc`, and `cordis` sessions.

## Requirements

- **Operating system:** Windows (`win32`).
- **DSH version:** `0.3.0-rc.1`. Other versions have not been verified.
- **Git for Windows:** A working installation that includes `bin/bash.exe`.

The plugin automatically locates Git Bash in standard installation directories or through a `PATH` entry containing `git.exe`.

If Git Bash cannot be detected automatically, its executable path can be specified using `bashPath` in the preset configuration.

## Installation

The first public release is the public scoped package `@kinhirozane/dsh-gitbash` on the official npm Registry.

Install the latest version with the DSH CLI.

<details>
<summary><strong>DSH Desktop</strong></summary>

Use the `dsh` CLI bundled with DSH Desktop (not the standalone CLI installed from npm). Completely exit DSH Desktop before running a profile-management command.

```powershell
dsh plugin --profile desktop add '@kinhirozane/dsh-gitbash@latest'
```

</details>

<details>
<summary><strong>DSH Web</strong></summary>

Use the ordinary `dsh` CLI.

```powershell
dsh plugin --profile web add '@kinhirozane/dsh-gitbash@latest'
```

</details>

The CLI updates the profile configuration. Restart DSH after installing, then start a new session using `standard`, `ptc`, or `cordis`.

## Usage

Once installed and enabled, the `bash` tool executes commands through Git Bash.

Use Bash syntax when issuing shell commands. PowerShell commands and PowerShell-specific syntax are not supported.

The plugin does not change the shell environment of other presets or replace the Host's default shell.

## Configuration

The executor settings are defined in the bundled preset configuration.

| Setting          | Default         | Description                                                     |
| ---------------- | --------------- | --------------------------------------------------------------- |
| `bashPath`       | Auto-detected   | Absolute path to Git for Windows' `bin/bash.exe`                |
| `cwd`            | `process.cwd()` | Default working directory                                       |
| `timeoutMs`      | `120000`        | Default foreground command timeout, in milliseconds             |
| `maxTimeoutMs`   | `600000`        | Maximum foreground command timeout, in milliseconds             |
| `maxOutputBytes` | `64000`         | Maximum in-memory output size per stream, in bytes              |
| `maxSpillBytes`  | `64 MiB`        | Maximum spill-file size per stream                              |
| `graceMs`        | `3000`          | Grace period before forced process termination, in milliseconds |

### Git Bash path

If Git for Windows is installed in a non-standard location and automatic detection fails, set `bashPath` to the absolute path of its `bin/bash.exe`.

A standalone `bash` executable is not used as a fallback because it may resolve to WSL rather than Git for Windows.

## Limitations

### Windows sandbox restrictions

Git Bash relies on the MSYS2 runtime. In the tested Windows environment, this runtime could not initialize under DSH's ACL-based restricted-token sandbox.

Consequently:

- `read-only` and `workspace-write` execution are unavailable in that environment.
- `danger-full-access` was verified to work.

Other Windows configurations have not been verified, so sandbox behavior may vary.

## Upgrading

Upgrade by running the same `add @kinhirozane/dsh-gitbash@latest` command again; there is no need to uninstall first.

<details>
<summary><strong>DSH Desktop</strong></summary>

Use the `dsh` CLI bundled with DSH Desktop (not the standalone CLI installed from npm). Completely exit DSH Desktop before running a profile-management command.

```powershell
dsh plugin --profile desktop add '@kinhirozane/dsh-gitbash@latest'
```

</details>

<details>
<summary><strong>DSH Web</strong></summary>

Use the ordinary `dsh` CLI.

```powershell
dsh plugin --profile web add '@kinhirozane/dsh-gitbash@latest'
```

</details>

The CLI updates the profile configuration. Restart DSH after upgrading, then start a new session to use the updated plugin.

## Uninstallation

Remove the plugin from each profile where it is installed.

<details>
<summary><strong>DSH Desktop</strong></summary>

Use the `dsh` CLI bundled with DSH Desktop (not the standalone CLI installed from npm). Completely exit DSH Desktop before running a profile-management command.

```powershell
dsh plugin --profile desktop remove '@kinhirozane/dsh-gitbash'
```

</details>

<details>
<summary><strong>DSH Web</strong></summary>

Use the ordinary `dsh` CLI.

```powershell
dsh plugin --profile web remove '@kinhirozane/dsh-gitbash'
```

</details>

Restart DSH after removing. Removing the plugin does not delete files outside the managed profile, such as downloaded package archives.

## License

This project is licensed under the [MIT License](https://github.com/kinhirozane/dsh-gitbash/blob/master/LICENSE).
