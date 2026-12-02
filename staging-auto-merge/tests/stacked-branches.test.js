import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getExecOutput } from '@actions/exec'
import StagingAutoMerge from '../src/staging-auto-merge.js'

// Runs the action against real Git repositories: an origin, a clone to build branches in,
// and a clone of the staging branch for the action to work in.
describe('StagingAutoMerge with real branches', () => {
  let root
  let env
  let octokit

  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  const write = (cwd, file, content) => writeFileSync(join(cwd, file), content)
  const commit = (cwd, file, content, message) => {
    write(cwd, file, content)
    git(cwd, 'add', file)
    git(cwd, 'commit', '-qm', message)
  }

  const pr = (number, branch, base, labels = ['Staging']) => ({
    number,
    title: `PR ${branch}`,
    head: { ref: branch },
    base: { ref: base },
    labels: labels.map((name) => ({ name })),
  })

  const runAction = async (pullRequests) => {
    const runner = join(root, 'runner')
    git(root, 'clone', '-q', '-b', 'staging', join(root, 'origin.git'), runner)
    octokit.rest.pulls.list.mockResolvedValue({ data: pullRequests })

    const action = new StagingAutoMerge(octokit, 'main', { owner: 'rolemodel', repo: 'app' }, { info: () => {} })
    action.exec = (command, args, options) => getExecOutput(command, args, { ...options, cwd: runner, env, silent: true })
    await action.run()
    return runner
  }

  const stagingSubjects = (runner) => git(runner, 'log', '--reverse', '--format=%s', 'origin/main..origin/staging').split('\n')

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'staging-auto-merge-'))
    const gitConfig = join(root, 'gitconfig')
    writeFileSync(gitConfig, '[user]\n\temail = test@example.com\n\tname = Test\n[init]\n\tdefaultBranch = main\n')
    env = { ...process.env, HOME: root, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' }

    git(root, 'init', '-q', '--bare', 'origin.git')
    git(root, 'clone', '-q', join(root, 'origin.git'), 'work')

    octokit = {
      paginate: async (method, params) => (await method(params)).data,
      rest: {
        issues: {
          listLabelsForRepo: vi.fn().mockResolvedValue({ data: [{ name: 'Staging' }] }),
          listForRepo: vi.fn().mockResolvedValue({ data: [] }),
          removeLabel: vi.fn(),
          createComment: vi.fn(),
        },
        pulls: { list: vi.fn() },
      },
    }
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const work = () => join(root, 'work')

  const setupMain = () => {
    commit(work(), 'shared.txt', 'original\n', 'Initial commit')
    git(work(), 'branch', 'staging')
  }

  const push = () => git(work(), 'push', '-q', '--all', 'origin')

  it('merges a staged base pull request, then only the new commits of the pull request stacked on it', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'base-feature')
    commit(work(), 'shared.txt', 'first draft\n', 'Base draft')
    git(work(), 'checkout', '-qb', 'stacked-feature')
    commit(work(), 'stacked.txt', 'stacked\n', 'Stacked change')
    // The base changes the same line again after the stacked branch was cut from it.
    git(work(), 'checkout', '-q', 'base-feature')
    commit(work(), 'shared.txt', 'final draft\n', 'Base revision')
    push()

    const runner = await runAction([pr(1, 'base-feature', 'main'), pr(2, 'stacked-feature', 'base-feature')])

    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled()
    expect(stagingSubjects(runner)).toEqual(['PR base-feature', 'PR stacked-feature'])
    expect(readFileSync(join(runner, 'shared.txt'), 'utf8')).toBe('final draft\n')
    expect(readFileSync(join(runner, 'stacked.txt'), 'utf8')).toBe('stacked\n')
  })

  it('merges the base first even when the stacked pull request was opened before it', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'base-feature')
    commit(work(), 'base.txt', 'base\n', 'Base change')
    git(work(), 'checkout', '-qb', 'stacked-feature')
    commit(work(), 'stacked.txt', 'stacked\n', 'Stacked change')
    push()

    const runner = await runAction([pr(2, 'stacked-feature', 'base-feature'), pr(1, 'base-feature', 'main')])

    expect(stagingSubjects(runner)).toEqual(['PR base-feature', 'PR stacked-feature'])
  })

  it('merges a shared base branch once, then the new commits of each pull request based on it', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'epic')
    commit(work(), 'shared.txt', 'epic draft\n', 'Epic draft')
    git(work(), 'checkout', '-qb', 'part-one')
    commit(work(), 'one.txt', 'one\n', 'Part one')
    git(work(), 'checkout', '-q', 'epic')
    git(work(), 'checkout', '-qb', 'part-two')
    commit(work(), 'two.txt', 'two\n', 'Part two')
    git(work(), 'checkout', '-q', 'epic')
    commit(work(), 'shared.txt', 'epic final\n', 'Epic revision')
    push()

    const runner = await runAction([pr(1, 'part-one', 'epic'), pr(2, 'part-two', 'epic')])

    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled()
    expect(stagingSubjects(runner)).toEqual(["Merge branch 'epic'", 'PR part-one', 'PR part-two'])
    expect(readFileSync(join(runner, 'shared.txt'), 'utf8')).toBe('epic final\n')
  })

  it('titles a shared base branch commit after its open pull request', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'epic')
    commit(work(), 'epic.txt', 'epic\n', 'Epic')
    git(work(), 'checkout', '-qb', 'part-one')
    commit(work(), 'one.txt', 'one\n', 'Part one')
    git(work(), 'checkout', '-q', 'epic')
    git(work(), 'checkout', '-qb', 'part-two')
    commit(work(), 'two.txt', 'two\n', 'Part two')
    push()

    const runner = await runAction([pr(3, 'epic', 'main', []), pr(1, 'part-one', 'epic'), pr(2, 'part-two', 'epic')])

    expect(stagingSubjects(runner)).toEqual(['PR epic', 'PR part-one', 'PR part-two'])
    expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled()
  })

  it('merges a lone pull request on an unstaged base branch as one commit', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'epic')
    commit(work(), 'epic.txt', 'epic\n', 'Epic')
    git(work(), 'checkout', '-qb', 'part-one')
    commit(work(), 'one.txt', 'one\n', 'Part one')
    push()

    const runner = await runAction([pr(1, 'part-one', 'epic')])

    expect(stagingSubjects(runner)).toEqual(['PR part-one'])
    expect(readFileSync(join(runner, 'epic.txt'), 'utf8')).toBe('epic\n')
  })

  it('merges a stacked pull request in full when its base pull request conflicts', async () => {
    setupMain()
    git(work(), 'checkout', '-qb', 'base-feature')
    commit(work(), 'shared.txt', 'base\n', 'Base change')
    git(work(), 'checkout', '-qb', 'stacked-feature')
    commit(work(), 'stacked.txt', 'stacked\n', 'Stacked change')
    git(work(), 'checkout', '-q', 'main')
    commit(work(), 'shared.txt', 'main\n', 'Main change')
    push()

    await runAction([pr(1, 'base-feature', 'main'), pr(2, 'stacked-feature', 'base-feature')])

    const commentedOn = octokit.rest.issues.createComment.mock.calls.map(([{ issue_number }]) => issue_number)
    expect(commentedOn).toEqual([1, 2])
    expect(octokit.rest.issues.createComment.mock.calls[0][0].body).toContain('shared.txt')
  })
})
