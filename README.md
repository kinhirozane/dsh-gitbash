# @kinhirozane/dsh-gitbash

Use Git Bash instead of PowerShell in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) on Windows.

This plugin brings Git Bash to DSH's official Standard, PTC, and CORDIS presets. You can run shell commands with Bash syntax and use Git for Windows without modifying the presets yourself.

## What it does

- **Replaces PowerShell:** The PowerShell tool and its instructions are removed from the three supported presets.
- **Provides Git Bash:** Standard and CORDIS use the `bash` tool directly. PTC uses `tools.bash` inside `run_code`.
- **Leaves everything else alone:** Other presets and DSH's own shell are unchanged.
- **Keeps DSH permissions:** Commands continue to follow DSH's permission and sandbox settings.

## Installation

Install the plugin using the DSH CLI.

<details>
<summary><strong>DSH Desktop</strong></summary>

Use the `dsh` CLI bundled with DSH Desktop, not the standalone CLI installed from npm. Quit DSH Desktop before running the command.

```powershell
dsh plugin --profile desktop add @kinhirozane/dsh-gitbash@latest
```

</details>

<details>
<summary><strong>DSH Web</strong></summary>

Use your regular `dsh` CLI.

```powershell
dsh plugin --profile web add @kinhirozane/dsh-gitbash@latest
```

</details>

Restart DSH after installation, then start a new session with the Standard, PTC, or CORDIS preset.

## Usage

No extra setup is needed. Once installed, Git Bash is available automatically in the supported presets.

| Preset | How to run commands |
| --- | --- |
| Standard | Use the `bash` tool. |
| PTC | Use `tools.bash` inside `run_code`. |
| CORDIS | Use the `bash` tool. |

Write commands using Bash syntax. PowerShell commands and PowerShell-specific syntax are not supported in these sessions.

## Configuration

The plugin detects Git Bash automatically. If it cannot find your installation, you can specify its path in your DSH profile's `cordis.patch.yml`:

```yaml
- id: '@kinhirozane/dsh-gitbash'
  config:
    bashPath: 'C:/Program Files/Git/bin/bash.exe'
```

All settings are optional and apply to every Git Bash session managed by the plugin.

| Setting | Default | Description |
| --- | --- | --- |
| `bashPath` | Auto-detected | Path to Git for Windows' `bin/bash.exe`. |
| `cwd` | `process.cwd()` | Default working directory for commands. |
| `timeoutMs` | `120000` | Default foreground command timeout (milliseconds). |
| `maxTimeoutMs` | `600000` | Maximum foreground command timeout (milliseconds). |
| `maxOutputBytes` | `64000` | Maximum output kept in memory per stream (bytes). |
| `maxSpillBytes` | `64 MiB` | Maximum temporary output file size per stream. |
| `graceMs` | `3000` | Wait time before a command is forcibly stopped (milliseconds). |

The plugin requires Git for Windows and does not fall back to a standalone `bash` command, which might point to WSL instead.

## Requirements and limitations

- **Windows only.**
- **DSH `0.4.0-rc.1`.** Other versions have not been tested.
- **Git for Windows required.** The installation must include a working `bin/bash.exe`.
- **Permission restrictions:** In the Windows environment tested, Git Bash did not start with the `read-only` or `workspace-write` permission presets. The `danger-full-access` preset worked. Behavior may vary on other Windows setups.

## Updating and uninstalling

### Update

Run the installation command again for the profile you want to update. You do not need to uninstall the previous version first.

- **DSH Desktop:** Quit DSH Desktop and use its bundled `dsh` CLI.
- **DSH Web:** Use your regular `dsh` CLI.

Restart DSH after updating and start a new session.

If you previously copied or patched presets to enable Git Bash, revert those changes. This plugin works with the official presets without requiring preset copies or modifications.

### Uninstall

Remove the plugin from each profile where it is installed.

<details>
<summary><strong>DSH Desktop</strong></summary>

Use the `dsh` CLI bundled with DSH Desktop, not the standalone CLI installed from npm. Quit DSH Desktop before running the command.

```powershell
dsh plugin --profile desktop remove @kinhirozane/dsh-gitbash
```

</details>

<details>
<summary><strong>DSH Web</strong></summary>

Use your regular `dsh` CLI.

```powershell
dsh plugin --profile web remove @kinhirozane/dsh-gitbash
```

</details>

Restart DSH after removing the plugin. Removing it does not delete unrelated files outside your DSH profile, such as downloaded package archives.

<details>
<summary><strong>Background jobs and plugin reloads</strong></summary>

If the plugin is disabled or reloaded:

- Git Bash is removed from affected sessions, which return to their normal tools.
- Running foreground commands are cancelled.
- Background jobs continue running and remain available through DSH's job tools.

When an agent is disposed normally, its background jobs are cancelled and cleaned up. Configuration changes may take a moment to apply, so a short-running command may finish before the plugin is disabled.

</details>

## License

This project is licensed under the [MIT License](https://github.com/kinhirozane/dsh-gitbash/blob/master/LICENSE).
