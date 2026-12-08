import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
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

// Parses the merge-drivers input: a YAML list whose entries are either the
// name of a built-in driver or a mapping with name, files and (for a custom
// driver) either script or script-path. A single name may be given on its own.
export function parseMergeDrivers(input) {
  if (!input?.trim()) return []

  let entries = parse(input)
  if (entries == null) return []
  if (!Array.isArray(entries)) entries = [entries]

  const drivers = entries.map(normalizeEntry)
  const names = drivers.map((driver) => driver.name)
  const duplicate = names.find((name, index) => names.indexOf(name) !== index)
  if (duplicate) {
    throw new Error(`Merge driver "${duplicate}" is listed more than once.`)
  }

  return drivers
}

function normalizeEntry(entry) {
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
    throw new Error(`Unknown built-in merge driver "${name}" (built-in drivers: ${known}). Give a script or script-path to add a custom driver.`)
  }
  if (custom && builtIn) {
    throw new Error(`Merge driver "${name}" is built in; give a custom driver a different name.`)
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

  const patterns = normalizeFiles(name, files ?? builtIn?.files)

  if (builtIn) {
    return { name, files: patterns, description: builtIn.description, path: join(DRIVERS_DIR, name) }
  }
  return script != null
    ? { name, files: patterns, description: `${name} merge driver`, script }
    : { name, files: patterns, description: `${name} merge driver`, scriptPath }
}

function normalizeFiles(name, files) {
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

// Writes each custom driver's script to scriptDir and returns the drivers
// with the path git should run. A script-path is read relative to repoDir and
// copied, so a pull request that changes the script can't change how staging
// merges.
export async function writeDriverScripts(drivers, scriptDir, repoDir) {
  const custom = drivers.filter((driver) => driver.script != null || driver.scriptPath != null)
  if (custom.length) await mkdir(scriptDir, { recursive: true })

  return Promise.all(
    drivers.map(async (driver) => {
      if (!custom.includes(driver)) return driver

      const source = driver.script ?? (await readScriptFile(driver, repoDir))
      const path = join(scriptDir, driver.name)
      const script = source.startsWith('#!') ? source : `#!/usr/bin/env bash\n${source}`
      await writeFile(path, script.endsWith('\n') ? script : `${script}\n`)
      await chmod(path, 0o755)
      return { ...driver, path }
    }),
  )
}

async function readScriptFile(driver, repoDir) {
  try {
    return await readFile(resolve(repoDir, driver.scriptPath), 'utf8')
  } catch (error) {
    throw new Error(`Merge driver "${driver.name}" can't read its script-path ${driver.scriptPath}: ${error.message}`)
  }
}

export function driverCommand(path) {
  return `'${path.replaceAll("'", "'\\''")}' %O %A %B %L %P`
}

export function attributeLines(drivers) {
  return drivers.flatMap((driver) => driver.files.map((pattern) => `${pattern} merge=${driver.name}`))
}
