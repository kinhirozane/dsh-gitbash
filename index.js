/**
 * Host-level Agent Git Bash integration.
 *
 * One Host row manages the private shell for every live Windows standard, PTC,
 * or CORDIS Agent. For each Agent it creates a same-key child scope, isolates
 * the `shell` service in that scope, mounts one GitBashExecutor plus the
 * official tool-bash in that isolate, and hides the inherited PowerShell tool
 * and prompt for that Agent only. The Host shell and non-target Agents are
 * never changed.
 *
 * @module dsh-gitbash
 */

import { createScope } from '@deepseek-ai/dsh-scope'
import * as toolBash from '@deepseek-ai/dsh-tool-bash'
import GitBashExecutor from './git-bash-executor.js'

/** Cordis plugin name. */
export const name = '@kinhirozane/dsh-gitbash'

/**
 * Preset identities that receive Agent-private Git Bash. Membership is exact:
 * composedPreset() returns the Agent's bound preset id, never a parent or a
 * similarly named preset. The official standard, PTC, and CORDIS definitions
 * disable their preset-local tool-bash row on Windows, so this integration
 * mounts the only Bash tool in each target Agent's private shell scope.
 */
const TARGET_PRESETS = new Set(['standard', 'ptc', 'cordis'])

/** This integration runs only on Windows. */
const WINDOWS = process.platform === 'win32'

/**
 * Services required before an integration can be mounted. The manager itself
 * uses the first four; the remaining services are required by the private
 * executor and the official bash tool, so the row stays inactive in profiles
 * that cannot host them instead of leaving half-mounted scopes.
 */
export const inject = [
  'agents',
  'agentPresets',
  'tools',
  'systemPrompt',
  'shellEnv',
  'workingDirectory',
  'subprocess',
  'sandbox',
  'sandboxPolicy',
]

/** One mounted Agent integration. */
class AgentIntegration {
  /**
   * @param {object} agent - owning Agent.
   * @param {import('@deepseek-ai/dsh-scope').Scope} scope - Agent-scoped registrations.
   * @param {object} shellCtx - isolated child context that owns the Shell provider.
   * @param {object} executor - GitBashExecutor plugin fiber.
   * @param {object} toolBashFiber - official tool-bash plugin fiber.
   */
  constructor(agent, scope, shellCtx, executor, toolBashFiber) {
    this.agent = agent
    this.scope = scope
    this.shellCtx = shellCtx
    this.executor = executor
    this.toolBash = toolBashFiber
    this.state = 'mounted'
    this.disposal = undefined
  }

  /** Dispose this Agent's scope exactly once. */
  dispose() {
    if (this.disposal !== undefined) return this.disposal
    this.state = 'disposing'
    this.disposal = Promise.resolve().then(() => this.scope.dispose()).then(
      () => { this.state = 'disposed' },
      (error) => {
        this.state = 'disposed'
        throw error
      },
    )
    return this.disposal
  }
}

/** Owns the per-Agent integrations and their serialized synchronization. */
class AgentIntegrationManager {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
   * @param {object} config - raw GitBashExecutor config from this plugin's row.
   */
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = config ?? {}
    this.integrations = new Map()
    this.queue = Promise.resolve()
    this.closing = false
    this.closePromise = undefined
  }

  /**
   * @param {object} agent - live Agent.
   * @returns {boolean} whether the Agent qualifies for this integration.
   */
  isEligible(agent) {
    // Match only the exact preset identity bound to this Agent.
    return WINDOWS && TARGET_PRESETS.has(this.ctx.agentPresets.composedPreset(agent.ctx))
  }

  /** Log a synchronization or cleanup problem without taking down the Agent. */
  warn(message, error) {
    this.ctx.logger.warn(`git-bash agent integration: ${message}: ${String(error)}`)
  }

  /**
   * Run one operation after every earlier synchronization. The stored tail
   * never rejects, so one failing operation cannot poison later events.
   */
  enqueue(operation) {
    const run = this.queue.then(operation, operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  /** Synchronize one Agent after its status may have changed. */
  sync(agent) {
    if (this.closing) return Promise.resolve()
    return this.enqueue(() => this.reconcile(agent)).catch((error) => {
      this.warn(`sync failed for agent "${agent.id}"`, error)
    })
  }

  /** Scan all live Agents after activation. */
  syncAll() {
    if (this.closing) return Promise.resolve()
    return this.enqueue(async () => {
      for (const agent of this.ctx.agents.list()) {
        await this.reconcile(agent)
      }
    }).catch((error) => {
      this.warn('initial Agent scan failed', error)
    })
  }

  /** Remove one Agent's integration after its disposal event. */
  forget(agent) {
    if (this.closing) return Promise.resolve()
    return this.enqueue(async () => {
      const integration = this.integrations.get(agent)
      if (integration !== undefined) await this.remove(agent, integration)
    }).catch((error) => {
      this.warn(`cleanup failed for agent "${agent.id}"`, error)
    })
  }

  /** Add, keep, or remove one Agent integration according to its current preset. */
  async reconcile(agent) {
    if (this.closing) return
    try {
      if (!this.isEligible(agent)) {
        const existing = this.integrations.get(agent)
        if (existing !== undefined) await this.remove(agent, existing)
        return
      }
      if (this.integrations.has(agent)) return
      await this.mount(agent)
    } catch (error) {
      this.warn(`sync failed for agent "${agent.id}"`, error)
    }
  }

  /**
   * Make each in-flight bash call drainable when its Agent scope unloads.
   *
   * Tool calls are not Cordis fiber tasks by default. Tracking only this
   * Agent's bash calls lets scope disposal abort them (through the scope fiber
   * signal) and await their settlement before tool-bash and the executor are
   * removed. Detached background jobs remain owned by the Agent and jobs
   * registry, as they are for every producer.
   */
  trackBashCalls(agent, scope) {
    scope.ctx.on('tools/execute', async (exec, next) => {
      if (exec.agent !== agent || exec.name !== 'bash') return next()
      const upstream = exec.signal
      const scopeSignal = scope.ctx.fiber.signal
      exec.signal = AbortSignal.any([upstream, scopeSignal])
      try {
        // A scope already unloading cannot accept new tasks; the fused signal
        // still prevents a late dispatch from starting a command body.
        if (scopeSignal.aborted) return await next()
        return await scope.ctx.fiber.task(() => next())
      } finally {
        exec.signal = upstream
      }
    })
  }

  /** Build one private scope and mount its isolated Shell and official bash tool. */
  async mount(agent) {
    let scope
    try {
      scope = createScope(agent.ctx, agent)
      const shellCtx = scope.ctx.isolate('shell')
      this.trackBashCalls(agent, scope)

      // Mount the provider first, then the official consumer in the same branch.
      const executor = await shellCtx.plugin(GitBashExecutor, this.config)
      const toolBashFiber = await shellCtx.plugin(toolBash, {})

      // Tool visibility and Prompt are separate layers; both stay Agent-scoped.
      scope.ctx.tools.restrict({ deny: ['pwsh'] })
      scope.ctx.systemPrompt.section({
        name: 'tool:pwsh',
        order: scope.ctx.systemPrompt.getSectionOrder('TOOL_PWSH'),
        text: '',
      })

      this.integrations.set(agent, new AgentIntegration(agent, scope, shellCtx, executor, toolBashFiber))
    } catch (error) {
      if (scope !== undefined) {
        try {
          await scope.dispose()
        } catch (disposeError) {
          this.warn(`rollback failed for agent "${agent.id}"`, disposeError)
        }
      }
      throw error
    }
  }

  /** Dispose one integration and remove its state before waiting for teardown. */
  async remove(agent, integration) {
    this.integrations.delete(agent)
    try {
      await integration.dispose()
    } catch (error) {
      this.warn(`cleanup failed for agent "${agent.id}"`, error)
    }
  }

  /** Stop synchronization and dispose every scope owned by this Host plugin. */
  close() {
    if (this.closePromise !== undefined) return this.closePromise
    this.closing = true
    this.closePromise = (async () => {
      await this.queue
      const integrations = [...this.integrations.values()]
      this.integrations.clear()
      await Promise.all(integrations.map(async (integration) => {
        try {
          await integration.dispose()
        } catch (error) {
          this.warn(`cleanup failed for agent "${integration.agent.id}"`, error)
        }
      }))
    })()
    return this.closePromise
  }
}

/**
 * Install the Host-level Agent integration manager.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {object} [config] - raw GitBashExecutor config, forwarded per Agent.
 */
export function apply(ctx, config = {}) {
  const manager = new AgentIntegrationManager(ctx, config)

  // Register teardown before listeners so plugin unload stops accepting work
  // first, drains queued syncs, and only then removes Agent scopes.
  ctx.effect(() => () => manager.close(), '@kinhirozane/dsh-gitbash')

  ctx.on('agent/created', ({ agent }) => manager.sync(agent))
  ctx.on('agent-preset/selected', (sessionId) => {
    const agent = ctx.agents.get(sessionId)
    if (agent !== undefined) return manager.sync(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => manager.forget(agent))

  manager.syncAll()
}
