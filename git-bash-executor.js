/**
 * Git Bash service provider for the `ctx.shell` capability seam, mounted in the
 * same isolated realm as the `bash` tool that consumes it, so the Host's own
 * `ctx.shell` (PowerShell on Windows) is untouched.
 *
 * Local process mechanics, deadlines, output budgets, spill files, and the
 * model-facing command environment are inherited from
 * `@deepseek-ai/dsh-bash-local`. This provider resolves Git Bash, confines
 * that exact executable through `ctx.sandbox`, classifies confined startup
 * failures, and adds the Agent's shell prompt section. Wrapping the resolved
 * path is necessary because a bare `bash` on Windows can resolve to WSL.
 *
 * @module dsh-gitbash/git-bash-executor
 */

import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import {
  SandboxUnavailableError,
  classifyRunnerFailure,
  isRunnerSpawnFailure,
  matchesSignature,
} from '@deepseek-ai/dsh-sandbox'
import z from '@deepseek-ai/schemastery'
import { resolveGitBashPath } from './git-bash.js'

/** Windows exit status of a process the CRT/loader failed to initialize (`STATUS_DLL_INIT_FAILED`). */
const WINDOWS_DLL_INIT_FAILED = 3221225794

/**
 * MSYS2 fatal-startup diagnostics used to recognize a confined Git Bash process
 * that could not initialize. A marker is only considered together with the
 * failed-initialization status; ordinary command output is not classified from
 * the marker alone.
 */
const MSYS_STARTUP_FAILURE_MARKER = '*** fatal error - '
const MSYS_STARTUP_FAILURE_OBJECTS = ['couldn\'t create signal pipe', 'NtCreateDirectoryObject', 'CreateFileMapping']

/**
 * Detect the known MSYS2 startup-failure symptom in a confined run. A match is
 * treated as a failure to launch Git Bash, so the command never ran.
 * @param {import('@deepseek-ai/dsh-shell').ShellRunResult} result - settled confined run.
 * @returns {string | undefined} the matched runtime line, or undefined when the
 * startup failure is not recognized.
 */
function msysStartupFailure(result) {
  if (result.exitCode !== WINDOWS_DLL_INIT_FAILED) return undefined
  return result.stderr.text.split('\n').find(line => line.includes(MSYS_STARTUP_FAILURE_MARKER)
    && MSYS_STARTUP_FAILURE_OBJECTS.some(object => line.includes(object)))?.trim()
}

/**
 * Plugin config: the local bash executor's knobs (restated in this standalone
 * schema) plus the Git Bash executable. Keep the defaults in step with
 * `@deepseek-ai/dsh-bash-local`; the inherited `resolve` validates the resolved
 * values with `assertServiceableBashConfig`.
 */
export const Config = z.object({
  /** Default working directory for commands (default: process.cwd()). */
  cwd: z.string().volatile(),
  /** Default foreground timeout in milliseconds. */
  timeoutMs: z.number().default(120_000).volatile(),
  /** Upper bound for per-call timeout overrides. */
  maxTimeoutMs: z.number().default(600_000).volatile(),
  /** Per-stream in-memory output cap; overflow spills to a temp file. */
  maxOutputBytes: z.number().default(64_000).volatile(),
  /** Per-stream spill-file cap; larger streams retain only their in-memory tail. */
  maxSpillBytes: z.number().default(64 * 1024 * 1024).volatile(),
  /** Grace period for kill escalation and inherited pipes. */
  graceMs: z.number().default(3_000).volatile(),
  /**
   * Explicit Git Bash executable (`.../Git/bin/bash.exe`). When omitted, a Git
   * for Windows installation is probed; a bare `bash` on PATH is never used
   * because on a WSL host it names the Windows Subsystem for Linux.
   */
  bashPath: z.string().volatile(),
})

/**
 * Decorate the handle's foreground projection in place, memoized once. The
 * handle keeps its identity because per-process sandbox facts key on it.
 * @param {import('@deepseek-ai/dsh-shell').ShellExecution} execution - live handle.
 * @param {(result: import('@deepseek-ai/dsh-shell').ShellRunResult) => object} map - result transform.
 * @param {(error: unknown) => never} [mapError] - rejection transform.
 * @returns {import('@deepseek-ai/dsh-shell').ShellExecution} the same handle.
 */
function decorateResult(execution, map, mapError) {
  const base = execution.result.bind(execution)
  /** @type {Promise<object> | undefined} */
  let decorated
  execution.result = () => {
    decorated ??= base().then(map, mapError)
    return decorated
  }
  return execution
}

/**
 * Git Bash executor over `ctx.subprocess`, confining through `ctx.sandbox`.
 * Commands run as `<git-bash> -c <command>`; a confined mode wraps that argv in
 * the selected runner and reports the sandbox facts the `bash` tool renders.
 *
 * State uses plain properties, not `#private` fields: Cordis exposes a Service
 * through a scoped proxy, and a private field is unreadable through that proxy
 * (the shipped executors declare TypeScript-private fields, which are erased).
 */
export class GitBashExecutor extends LocalBashExecutor {
  static inject = ['subprocess', 'sandbox', 'sandboxPolicy', 'systemPrompt']

  static Config = Config

  /**
   * Per-process confinement facts retained until settlement, so overlapping
   * calls classify each process against the runner facts it actually used.
   */
  processFacts = new Map()

  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx - owning context.
   * @param {object} config - validated plugin config.
   */
  constructor(ctx, config) {
    super(ctx, config)
    this.sandboxModeValue = ctx.sandboxPolicy.defaultMode
    this.declaredBashPath = config.bashPath.get()
    this.resolvedBashPath = undefined
    ctx.systemPrompt.section({
      name: 'shell:git-bash',
      // Immediately before the official `tool:bash` section (order 1000).
      order: 990,
      text: 'The current command execution environment is Git Bash (MSYS2 Bash) on Windows. '
        + 'Run shell commands through the `bash` tool using Bash syntax; PowerShell cmdlets and '
        + '`$env:` syntax are not valid in this shell.',
      retirement: 'The Git Bash shell environment guidance no longer applies.',
    })
  }

  /** The configured default mode — the capability fact the tool layer reads. */
  get sandboxMode() {
    return this.sandboxModeValue
  }

  /**
   * Resolved program descriptor for inspection and reporting. An unresolvable
   * installation reports no program here instead of throwing; execution reports
   * the resolution diagnostic itself.
   */
  get program() {
    const resolved = this.resolveProgram()
    return resolved === undefined ? undefined : { dialect: 'bash', executable: resolved }
  }

  /**
   * Stamp a complete per-call policy onto the spec. Tool calls supply the
   * session's resolved policy; lower-level callers fall back to deployment policy.
   * @param {import('@deepseek-ai/dsh-shell').ShellExecRequest} request - caller request.
   * @returns {import('@deepseek-ai/dsh-shell').ShellExecSpec} resolved spec.
   */
  resolve(request) {
    return { ...super.resolve(request), sandboxPolicy: request.sandboxPolicy ?? this.ctx.sandboxPolicy.resolve() }
  }

  /**
   * Spawn the command under the resolved policy: unconfined under
   * `danger-full-access`, otherwise wrapped in the selected sandbox runner.
   * @param {import('@deepseek-ai/dsh-shell').ShellExecSpec} spec - resolved execution settings.
   * @returns {Promise<import('@deepseek-ai/dsh-shell').ShellExecution>} the live execution handle.
   */
  async execute(spec) {
    // Resolve first so a missing installation fails with its own diagnostic
    // instead of the inherited path's dereference of an undefined program.
    const executable = this.executable()
    const policy = spec.sandboxPolicy
    const { mode } = policy
    if (mode === 'danger-full-access') {
      return decorateResult(
        await super.execute(spec),
        result => ({ ...result, sandbox: { mode, denied: false } }),
      )
    }
    /** @type {import('@deepseek-ai/dsh-sandbox').ConfinedArgv | undefined} */
    let confined
    const execution = await this.executeArgv(spec, async (signal) => {
      const prepared = await this.ctx.sandbox.confine([executable, '-c', spec.command], { ...policy, mode }, signal)
      signal.throwIfAborted()
      confined = prepared
      return prepared.argv
    }, (process) => {
      const facts = confined
      this.processFacts.set(process, {
        mode,
        enforcement: facts.enforcement,
        denialSignatures: facts.denialSignatures,
        runnerFailureRules: facts.runnerFailureRules,
        runnerProgram: facts.argv[0],
        workdir: spec.workdir,
      })
    })
    return decorateResult(execution, (result) => {
      if (confined === undefined) return { ...result, sandbox: { mode, denied: false } }
      const { enforcement, denialSignatures, runnerFailureRules } = confined
      // Runner failure outranks denial: the command never ran.
      const runnerFailure = classifyRunnerFailure(result.exitCode, result.stderr.text, runnerFailureRules)
      if (runnerFailure !== undefined) throw new SandboxUnavailableError(mode, runnerFailure.detail)
      // The runner started, but the MSYS2 runtime did not. Treat this as the
      // sandbox being unavailable, not as a command result, so callers can
      // escalate instead of reading the runtime's exit status as shell output.
      const msysFailure = msysStartupFailure(result)
      if (msysFailure !== undefined) {
        throw new SandboxUnavailableError(mode, `Git Bash could not start confined: ${msysFailure}`)
      }
      return {
        ...result,
        sandbox: {
          mode,
          denied: matchesSignature(result.exitCode, result.stderr.text, denialSignatures),
          enforcement,
        },
      }
    }, (error) => {
      // An upstream abort stays cancellation even when it prevents the spawn.
      if (spec.signal?.aborted === true) spec.signal.throwIfAborted()
      if (confined !== undefined && isRunnerSpawnFailure(error, confined.argv[0], spec.workdir)) {
        throw new SandboxUnavailableError(mode, String(error))
      }
      throw error
    })
  }

  /**
   * Stamp per-process sandbox facts before settlement. Full-access processes
   * have no entry; a signal death is not a denial.
   * @param {import('@deepseek-ai/dsh-shell').ShellProcess} process - settled handle.
   * @param {string} stderr - retained stderr tail.
   * @param {boolean} providerRejected - whether the subprocess provider rejected.
   * @param {unknown} [providerError] - the provider rejection reason.
   */
  onProcessDone(process, stderr, providerRejected, providerError) {
    const facts = this.processFacts.get(process)
    if (facts !== undefined) {
      this.processFacts.delete(process)
      // A provider rejection names no public stage; attribute it to the runner
      // only when the error itself names argv[0].
      const runnerFailed = providerRejected
        ? isRunnerSpawnFailure(providerError, facts.runnerProgram, facts.workdir)
        : classifyRunnerFailure(process.exitCode, stderr, facts.runnerFailureRules) !== undefined
      process.sandbox = {
        mode: facts.mode,
        denied: !runnerFailed && matchesSignature(process.exitCode, stderr, facts.denialSignatures),
        enforcement: facts.enforcement,
        ...(runnerFailed ? { runnerFailed } : {}),
      }
    }
    super.onProcessDone(process, stderr, providerRejected, providerError)
  }

  /**
   * Resolve the Git Bash executable, re-probing when the declared config
   * changes (the config is a live, editable value).
   * @returns {string} absolute `bash.exe` path.
   * @throws {Error} with the resolution diagnostic when none is usable.
   */
  executable() {
    const resolved = this.resolveProgram()
    if (resolved !== undefined) return resolved
    // Throws the precise reason the resolution failed.
    return resolveGitBashPath(this.declaredBashPath)
  }

  /**
   * The cached resolution for the current declared `bashPath`, or undefined
   * when Git Bash is not found. Failures are not cached, so installing Git
   * after startup fixes the next command without a plugin reload.
   * @returns {string | undefined} absolute `bash.exe` path.
   */
  resolveProgram() {
    const declared = this.config.bashPath.get()
    if (declared !== this.declaredBashPath) {
      this.declaredBashPath = declared
      this.resolvedBashPath = undefined
    }
    if (this.resolvedBashPath !== undefined) return this.resolvedBashPath
    try {
      this.resolvedBashPath = resolveGitBashPath(declared)
    } catch {
      return undefined
    }
    return this.resolvedBashPath
  }
}

export default GitBashExecutor
