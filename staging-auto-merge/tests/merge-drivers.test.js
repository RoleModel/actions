import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getExecOutput } from '@actions/exec'
import StagingAutoMerge from '../src/staging-auto-merge.js'
import MergeDrivers from '../src/merge-drivers.js'

const driversFrom = (input) => new MergeDrivers(input).validate()

describe('MergeDrivers parsing', () => {
  it('returns no drivers for a blank input', () => {
    expect(driversFrom('')).toEqual([])
    expect(driversFrom('  \n')).toEqual([])
    expect(driversFrom('[]')).toEqual([])
  })

  it('accepts a built-in driver name on its own', () => {
    const [driver] = driversFrom('railsschema')

    expect(driver).toMatchObject({ name: 'railsschema', files: ['db/schema.rb'] })
    expect(driver.path).toMatch(/drivers\/railsschema$/)
  })

  it('mixes built-in and custom drivers', () => {
    const drivers = driversFrom(`
- railsschema
- name: lockfile
  files: [Gemfile.lock, "*.lock"]
  script: |
    exec bin/merge-lockfile "$@"
`)

    expect(drivers.map((driver) => driver.name)).toEqual(['railsschema', 'lockfile'])
    expect(drivers[1]).toMatchObject({ files: ['Gemfile.lock', '*.lock'], script: 'exec bin/merge-lockfile "$@"\n' })
  })

  it('accepts a custom driver whose script is a file in the repo', () => {
    const [driver] = driversFrom('- name: lockfile\n  files: Gemfile.lock\n  script-path: bin/merge-lockfile')

    expect(driver).toMatchObject({ name: 'lockfile', files: ['Gemfile.lock'], scriptPath: 'bin/merge-lockfile' })
    expect(driver.script).toBeUndefined()
  })

  it('lets a custom driver take a built-in driver\'s name', () => {
    const [driver] = driversFrom('- name: railsschema\n  files: db/schema.rb\n  script-path: bin/merge-schema')

    expect(driver).toMatchObject({ name: 'railsschema', files: ['db/schema.rb'], scriptPath: 'bin/merge-schema' })
    expect(driver.path).toBeUndefined()
  })

  it('lets a built-in driver apply to other files', () => {
    const [driver] = driversFrom('- name: railsschema\n  files: db/primary_schema.rb')

    expect(driver.files).toEqual(['db/primary_schema.rb'])
  })

  it.each([
    ['an unknown built-in driver', 'nope', /Unknown built-in merge driver "nope"/],
    ['a custom driver without files', '- name: mine\n  script: exit 0', /"mine" needs files/],
    ['both a script and a script-path', '- name: mine\n  files: x\n  script: exit 0\n  script-path: bin/x', /not both/],
    ['a blank script-path', '- name: mine\n  files: x\n  script-path: ""', /needs a script-path/],
    ['a name git config cannot hold', '- name: "my driver"\n  files: x\n  script: exit 0', /name must be/],
    ['a file pattern with a space', '- name: mine\n  files: "a b"\n  script: exit 0', /invalid file pattern/],
    ['a misspelled key', '- name: mine\n  file: x\n  script: exit 0', /unknown keys: file/],
    ['the same driver twice', '- railsschema\n- railsschema', /listed more than once/],
    ['a custom driver alongside the built-in it is named after', '- railsschema\n- name: railsschema\n  files: x\n  script: exit 0', /listed more than once/],
    ['a custom driver named after a built-in without files', '- name: railsschema\n  script: exit 0', /"railsschema" needs files/],
  ])('rejects %s', (_, input, message) => {
    expect(() => driversFrom(input)).toThrow(message)
  })
})

describe('driverCommand', () => {
  it('quotes the script path for the shell git runs it with', () => {
    expect(new MergeDrivers('').driverCommand("/tmp/it's here/x")).toBe("'/tmp/it'\\''s here/x' %O %A %B %L %P")
  })
})

describe('attributeLines', () => {
  it('routes every pattern to its driver', () => {
    expect(new MergeDrivers('').attributeLines([{ name: 'a', files: ['x', 'y'] }, { name: 'b', files: ['z'] }])).toEqual([
      'x merge=a',
      'y merge=a',
      'z merge=b',
    ])
  })
})

describe('merging with configured drivers', () => {
  // Keep the developer's global git config (signing, hooks) out of the test repo.
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  }
  let repo
  let scriptDir

  const git = (...args) => spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' })
  const git$ = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' })
  const read = (path) => readFileSync(join(repo, path), 'utf8')

  const writeSchema = (version, ...tables) => {
    writeFileSync(
      join(repo, 'db/schema.rb'),
      `ActiveRecord::Schema[8.1].define(version: ${version}) do\n` +
        '  enable_extension "pg_catalog.plpgsql"\n\n' +
        tables.map((table) => `  create_table "${table}"\n`).join('\n') +
        'end\n',
    )
  }

  const commitSchema = (version, ...tables) => {
    writeSchema(version, ...tables)
    git$('commit', '-qam', `schema ${version}`)
  }

  const configure = async (input) => {
    const stagingAutoMerge = new StagingAutoMerge({}, 'main', { owner: 'o', repo: 'r' }, { info: () => {} }, {
      mergeDrivers: input,
      scriptDir,
    })
    stagingAutoMerge.exec = (command, args, options = {}) =>
      getExecOutput(command, args, { ...options, cwd: repo, env, silent: true })
    stagingAutoMerge.mergeDrivers.validate()
    await stagingAutoMerge.mergeDrivers.install()
  }

  // Merges branch into HEAD the way the action does, without touching the working tree.
  const mergeTree = (branch) => {
    const { status, stdout } = git('merge-tree', '--write-tree', 'HEAD', branch)
    return { clean: status === 0, tree: stdout.split('\n')[0].trim() }
  }

  // The same merge the action runs for each pull request: commits the merged tree onto HEAD when it's clean.
  const squashMerge = (branch) => {
    const { clean, tree } = mergeTree(branch)
    if (!clean) return false

    const commit = git$('commit-tree', tree, '-p', 'HEAD', '-m', `Merge ${branch}`).trim()
    git$('reset', '-q', '--hard', commit)
    return true
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'staging-auto-merge-repo-'))
    scriptDir = mkdtempSync(join(tmpdir(), 'staging-auto-merge-scripts-'))
    mkdirSync(join(repo, 'db'))
    writeSchema('2026_01_01_000000', 'accounts', 'people', 'users')
    writeFileSync(join(repo, 'VERSION'), '1.0.0\n')
    git$('init', '-q', '-b', 'main')
    git$('add', '.')
    git$('commit', '-qm', 'base')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
    rmSync(scriptDir, { recursive: true, force: true })
  })

  describe('railsschema', () => {
    describe('when both branches add a migration', () => {
      beforeEach(() => {
        git$('checkout', '-qb', 'first')
        commitSchema('2026_02_01_000000', 'accounts', 'comments', 'people', 'users')
        git$('checkout', '-q', 'main')
        git$('checkout', '-qb', 'second')
        commitSchema('2026_03_01_000000', 'accounts', 'people', 'users', 'widgets')
        git$('checkout', '-q', 'first')
      })

      it('conflicts without the driver', async () => {
        expect(squashMerge('second')).toBe(false)
      })

      it('keeps the newest version and both changes', async () => {
        await configure('railsschema')

        expect(squashMerge('second')).toBe(true)
        expect(read('db/schema.rb')).toContain('define(version: 2026_03_01_000000)')
        expect(read('db/schema.rb')).toContain('create_table "comments"')
        expect(read('db/schema.rb')).toContain('create_table "widgets"')
      })

      it('takes the newest version whichever side holds it', async () => {
        await configure('railsschema')
        git$('checkout', '-q', 'second')

        expect(squashMerge('first')).toBe(true)
        expect(read('db/schema.rb')).toContain('define(version: 2026_03_01_000000)')
      })

      it('commits nothing to the branch', async () => {
        await configure('railsschema')

        expect(git$('status', '--porcelain')).toBe('')
      })
    })

    it('leaves conflict markers around a real conflict only', async () => {
      git$('checkout', '-qb', 'first')
      commitSchema('2026_02_01_000000', 'accounts', 'members', 'people', 'users')
      git$('checkout', '-q', 'main')
      git$('checkout', '-qb', 'second')
      commitSchema('2026_03_01_000000', 'accounts', 'notes', 'people', 'users')
      git$('checkout', '-q', 'first')
      await configure('railsschema')

      const { clean, tree } = mergeTree('second')
      expect(clean).toBe(false)
      const schema = git$('show', `${tree}:db/schema.rb`)
      expect(schema).toContain('define(version: 2026_03_01_000000)')
      expect(schema).toContain('<<<<<<< db/schema.rb (ours)')
      expect(schema).toContain('>>>>>>> db/schema.rb (theirs)')
      expect(schema.match(/define\(version:/g)).toHaveLength(1)
    })
  })

  it('runs a custom driver alongside a built-in one', async () => {
    git$('checkout', '-qb', 'first')
    writeFileSync(join(repo, 'VERSION'), '1.1.0\n')
    commitSchema('2026_02_01_000000', 'accounts', 'comments', 'people', 'users')
    git$('checkout', '-q', 'main')
    git$('checkout', '-qb', 'second')
    writeFileSync(join(repo, 'VERSION'), '1.2.0\n')
    commitSchema('2026_03_01_000000', 'accounts', 'people', 'users', 'widgets')
    git$('checkout', '-q', 'first')

    await configure(`
- railsschema
- name: newest-version
  files: VERSION
  script: |
    # $1 base, $2 ours (receives the result), $3 theirs
    sort -V "$2" "$3" | tail -1 > "$2.merged" && mv "$2.merged" "$2"
`)

    expect(squashMerge('second')).toBe(true)
    expect(read('VERSION')).toBe('1.2.0\n')
    expect(read('db/schema.rb')).toContain('define(version: 2026_03_01_000000)')
  })

  describe('with a script-path', () => {
    const versionDriver = '- name: newest-version\n  files: VERSION\n  script-path: bin/merge-version'

    beforeEach(() => {
      mkdirSync(join(repo, 'bin'))
      writeFileSync(join(repo, 'bin/merge-version'), 'sort -V "$2" "$3" | tail -1 > "$2.merged" && mv "$2.merged" "$2"\n')
      git$('add', 'bin/merge-version')
      git$('commit', '-qm', 'add driver')
      git$('checkout', '-qb', 'first')
      writeFileSync(join(repo, 'VERSION'), '1.1.0\n')
      git$('commit', '-qam', 'first')
      git$('checkout', '-q', 'main')
      git$('checkout', '-qb', 'second')
      writeFileSync(join(repo, 'VERSION'), '1.2.0\n')
      git$('commit', '-qam', 'second')
      git$('checkout', '-q', 'first')
    })

    it('runs the script from the repo', async () => {
      await configure(versionDriver)

      expect(squashMerge('second')).toBe(true)
      expect(read('VERSION')).toBe('1.2.0\n')
    })

    it('keeps running the copy it read when a merge changes the script', async () => {
      await configure(versionDriver)
      writeFileSync(join(repo, 'bin/merge-version'), 'exit 1\n')
      git$('commit', '-qam', 'break driver')

      expect(squashMerge('second')).toBe(true)
    })

    it('says which driver is missing its script', async () => {
      await expect(configure('- name: gone\n  files: VERSION\n  script-path: bin/missing')).rejects.toThrow(
        /"gone" can't read its script-path bin\/missing/,
      )
    })
  })
})
