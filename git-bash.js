/**
 * Git Bash executable resolution for the Windows shell executor. It uses only
 * Node built-ins so it does not depend on the DSH runtime.
 *
 * Automatic discovery probes well-known Git for Windows roots and PATH entries
 * that contain `git.exe`. A bare `bash` on Windows PATH is never a candidate:
 * it may resolve to WSL's `bash.exe`, which must not stand in for Git Bash. An
 * explicit `bashPath` is accepted when it is an absolute existing file or
 * symbolic link.
 *
 * @module dsh-gitbash/git-bash
 */

import { lstatSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

/** Accept a regular file or symbolic link; other entry types are not candidates. */
function candidateExists(candidate) {
  try {
    const stat = lstatSync(candidate)
    return stat.isFile() || stat.isSymbolicLink()
  } catch {
    // A missing or unreadable candidate is simply absent.
    return false
  }
}

/**
 * Well-known Git for Windows install roots plus roots derived from a PATH entry
 * that carries `git.exe`, in resolution order.
 * @param {NodeJS.ProcessEnv} [env] - environment to probe; defaults to `process.env`.
 * @returns {string[]} absolute `bin/bash.exe` candidates, de-duplicated.
 */
export function candidateGitBashPaths(env = process.env) {
  /** @type {string[]} */
  const candidates = []
  /** @param {string | undefined} root - a Git installation root. */
  const addRoot = (root) => {
    if (root !== undefined && root.length > 0) candidates.push(join(root, 'bin', 'bash.exe'))
  }
  addRoot(join(env.ProgramFiles ?? 'C:\\Program Files', 'Git'))
  const programFilesX86 = env['ProgramFiles(x86)']
  if (programFilesX86 !== undefined && programFilesX86.length > 0) addRoot(join(programFilesX86, 'Git'))
  const localAppData = env.LOCALAPPDATA
  if (localAppData !== undefined && localAppData.length > 0) addRoot(join(localAppData, 'Programs', 'Git'))
  // Git for Windows places git.exe in <root>\cmd, <root>\bin, or <root>\mingw64\bin;
  // derive candidate bash.exe locations from the PATH entry that offers git.
  for (const entry of (env.PATH ?? '').split(';')) {
    const dir = entry.trim().replace(/^"|"$/g, '')
    if (dir.length === 0 || !candidateExists(join(dir, 'git.exe'))) continue
    candidates.push(
      join(dir, 'bash.exe'),
      join(dir, '..', 'bin', 'bash.exe'),
      join(dir, '..', '..', 'bin', 'bash.exe'),
    )
  }
  // Entries such as `<root>\cmd` reach the installation root through `..`.
  return [...new Set(candidates.map(candidate => resolve(candidate)))]
}

/**
 * Resolve the Git Bash executable the executor spawns.
 * @param {string | undefined} configured - explicit `bashPath` config value.
 * @param {NodeJS.ProcessEnv} [env] - environment to probe; defaults to `process.env`.
 * @param {NodeJS.Platform} [platform] - platform to resolve for; defaults to the process platform.
 * @returns {string} the configured absolute path, or the first existing Git for
 * Windows `bin/bash.exe` candidate.
 * @throws {Error} when the configured path is unusable or no Git Bash installation exists.
 */
export function resolveGitBashPath(configured, env = process.env, platform = process.platform) {
  if (platform !== 'win32') {
    throw new Error('dsh-gitbash: Git Bash is a Windows shell (bash.exe); this executor runs on win32 only')
  }
  if (configured !== undefined && configured.length > 0) {
    if (!isAbsolute(configured)) {
      throw new Error(
        `dsh-gitbash: bashPath must be an absolute path to Git's bin/bash.exe, got ${JSON.stringify(configured)}`,
      )
    }
    if (!candidateExists(configured)) {
      throw new Error(`dsh-gitbash: bashPath does not exist: ${configured}`)
    }
    return configured
  }
  const candidates = candidateGitBashPaths(env)
  for (const candidate of candidates) {
    if (candidateExists(candidate)) return candidate
  }
  throw new Error(
    'dsh-gitbash: Git Bash was not found. Install Git for Windows, or set the executor `bashPath` config to '
    + `Git's bin/bash.exe. Probed: ${candidates.length === 0 ? '(no candidates)' : candidates.join(', ')}`,
  )
}
