import { appendFile, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

// src/ while testing, dist/ once built: both sit next to drivers/.
const DRIVERS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'drivers')

export const BUILT_IN_DRIVERS = {
  railsschema: {
    description: 'db/schema.rb version merge',
    files: ['db/schema.rb'],
  },
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

export default class MergeDrivers {
  /**
   *
   * @param {string} input - The YAML string for the merge-drivers action input
   * @param {*} param1
   */
  constructor(input, { runner, logger = console, scriptDir } = {}) {
    this.input = input
    this.runner = runner
    this.logger = logger
    this.scriptDir = scriptDir ?? join(process.env.RUNNER_TEMP || tmpdir(), 'staging-auto-merge-drivers')
  }

  validate() {
    this.drivers = this.parse(this.input)
    return this.drivers
  }

  get names() {
    return this.drivers.map((driver) => driver.name)
  }

  async install() {
    const drivers = this.drivers ?? this.validate()
    if (!drivers.length) return

    const repoDir = (await this.runner.execOutput('git', ['rev-parse', '--show-toplevel'])).trim()
    const installed = await this.writeScripts(repoDir)

    for (const driver of installed) {
      await this.runner.exec('git', ['config', `merge.${driver.name}.name`, driver.description])
      await this.runner.exec('git', ['config', `merge.${driver.name}.driver`, this.driverCommand(driver.path)])
    }

    const attributesPath = (
      await this.runner.execOutput('git', ['rev-parse', '--path-format=absolute', '--git-path', 'info/attributes'])
    ).trim()
    await mkdir(dirname(attributesPath), { recursive: true })
    await appendFile(attributesPath, `${this.attributeLines(installed).join('\n')}\n`)

    this.logger.info('Merge drivers: ', this.names.join(', '))
  }

  /**
   * Copies each custom driver's script from the repository's base branch.
   * This ensures no PR changes to the driver script are pulled in, so its
   * behavior is consistent for the full merge.
   */
  async writeScripts(repoDir) {
    if (this.drivers.some((driver) => this.isCustom(driver))) await mkdir(this.scriptDir, { recursive: true })

    return Promise.all(
      this.drivers.map(async (driver) => {
        if (!this.isCustom(driver)) return driver

        const source = driver.script ?? (await this.readScriptFile(driver, repoDir))
        const path = join(this.scriptDir, driver.name)
        const script = source.startsWith('#!') ? source : `#!/usr/bin/env bash\n${source}`
        await writeFile(path, script.endsWith('\n') ? script : `${script}\n`)
        await chmod(path, 0o755)
        return { ...driver, path }
      }),
    )
  }

  parse(input) {
    if (!input?.trim()) return []

    let entries = parse(input)
    if (entries == null) return []
    if (!Array.isArray(entries)) entries = [entries]

    const drivers = entries.map((entry) => this.normalizeEntry(entry))
    const names = drivers.map((driver) => driver.name)
    const duplicate = names.find((name, index) => names.indexOf(name) !== index)
    if (duplicate) {
      throw new Error(`Merge driver "${duplicate}" is listed more than once.`)
    }

    return drivers
  }

  normalizeEntry(entry) {
    if (typeof entry === 'string') entry = { name: entry }

    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`Each merge driver must be a name or a mapping, got: ${JSON.stringify(entry)}`)
    }

    const { name, files, script, 'script-path': scriptPath, ...rest } = entry
    const unknownKeys = Object.keys(rest)
    if (unknownKeys.length) {
      throw new Error(`Merge driver "${name}" has unknown keys: ${unknownKeys.join(', ')}`)
    }

    if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
      throw new Error(`Merge driver name must be letters, numbers, "-" or "_", got: ${JSON.stringify(name)}`)
    }

    const builtIn = BUILT_IN_DRIVERS[name]
    const custom = script != null || scriptPath != null
    if (!custom && !builtIn) {
      const known = Object.keys(BUILT_IN_DRIVERS).join(', ')
      throw new Error(
        `Unknown built-in merge driver "${name}" (built-in drivers: ${known}). Give a script or script-path to add a custom driver.`,
      )
    }
    if (script != null && scriptPath != null) {
      throw new Error(`Merge driver "${name}" takes a script or a script-path, not both.`)
    }
    if (script != null && (typeof script !== 'string' || !script.trim())) {
      throw new Error(`Merge driver "${name}" needs a script.`)
    }
    if (scriptPath != null && (typeof scriptPath !== 'string' || !scriptPath.trim())) {
      throw new Error(`Merge driver "${name}" needs a script-path.`)
    }

    // A custom driver may take a built-in driver's name; it replaces that driver.
    const patterns = this.normalizeFiles(name, custom ? files : (files ?? builtIn.files))

    if (!custom) {
      return { name, files: patterns, description: builtIn.description, path: join(DRIVERS_DIR, name) }
    }
    return script != null
      ? { name, files: patterns, description: `${name} merge driver`, script }
      : { name, files: patterns, description: `${name} merge driver`, scriptPath }
  }

  normalizeFiles(name, files) {
    const patterns = typeof files === 'string' ? [files] : files

    if (!Array.isArray(patterns) || patterns.length === 0) {
      throw new Error(`Merge driver "${name}" needs files: a pattern or a list of patterns.`)
    }

    for (const pattern of patterns) {
      if (typeof pattern !== 'string' || !pattern.trim() || /\s/.test(pattern)) {
        throw new Error(`Merge driver "${name}" has an invalid file pattern: ${JSON.stringify(pattern)}`)
      }
    }

    return patterns
  }

  isCustom(driver) {
    return driver.script != null || driver.scriptPath != null
  }

  async readScriptFile(driver, repoDir) {
    try {
      return await readFile(resolve(repoDir, driver.scriptPath), 'utf8')
    } catch (error) {
      throw new Error(`Merge driver "${driver.name}" can't read its script-path ${driver.scriptPath}: ${error.message}`)
    }
  }

  driverCommand(path) {
    return `'${path.replaceAll("'", "'\\''")}' %O %A %B %L %P`
  }

  attributeLines(drivers) {
    return drivers.flatMap((driver) => driver.files.map((pattern) => `${pattern} merge=${driver.name}`))
  }
}
