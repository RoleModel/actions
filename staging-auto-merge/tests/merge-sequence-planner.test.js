import MergeSequencePlanner from '../src/merge-sequence-planner.js'

const pr = (number, branch, base) => ({ number, title: `PR ${branch}`, head: { ref: branch }, base: { ref: base } })

const plan = (staged, unstaged = []) =>
  new MergeSequencePlanner(staged, { primaryBranch: 'main', allOpenPullRequests: [...staged, ...unstaged] }).plan()

describe('MergeSequencePlanner', () => {
  it('requires a primary branch', () => {
    expect(() => new MergeSequencePlanner([])).toThrow('Primary branch is required.')
  })

  it('plans one full merge per pull request on the primary branch', () => {
    expect(plan([pr(1, 'one', 'main'), pr(2, 'two', 'main')])).toEqual([
      { id: 0, branch: 'one', title: 'PR one', pullRequest: 1, since: null, requires: [], requiredBy: [1] },
      { id: 1, branch: 'two', title: 'PR two', pullRequest: 2, since: null, requires: [], requiredBy: [2] },
    ])
  })

  it('plans a staged base pull request before the one stacked on it, whatever their order', () => {
    expect(plan([pr(3, 'top', 'middle'), pr(2, 'middle', 'bottom'), pr(1, 'bottom', 'main')])).toEqual([
      { id: 0, branch: 'bottom', title: 'PR bottom', pullRequest: 1, since: null, requires: [], requiredBy: [3, 2, 1] },
      { id: 1, branch: 'middle', title: 'PR middle', pullRequest: 2, since: 'bottom', requires: [0], requiredBy: [3, 2] },
      { id: 2, branch: 'top', title: 'PR top', pullRequest: 3, since: 'middle', requires: [1], requiredBy: [3] },
    ])
  })

  it('plans a shared base branch with no pull request once, before the pull requests on it', () => {
    expect(plan([pr(1, 'part-one', 'epic'), pr(2, 'part-two', 'epic')])).toEqual([
      { id: 0, branch: 'epic', title: "Merge branch 'epic'", pullRequest: null, since: null, requires: [], requiredBy: [1, 2] },
      { id: 1, branch: 'part-one', title: 'PR part-one', pullRequest: 1, since: 'epic', requires: [0], requiredBy: [1] },
      { id: 2, branch: 'part-two', title: 'PR part-two', pullRequest: 2, since: 'epic', requires: [0], requiredBy: [2] },
    ])
  })

  it('takes a shared base branch title, pull request, and base from its unstaged pull request', () => {
    const steps = plan([pr(1, 'part-one', 'epic'), pr(2, 'part-two', 'epic')], [pr(3, 'epic', 'release'), pr(4, 'release', 'main')])

    expect(steps[0]).toEqual({
      id: 0, branch: 'epic', title: 'PR epic', pullRequest: 3, since: null, requires: [], requiredBy: [1, 2],
    })
  })

  it('stacks a shared base branch on its staged base pull request', () => {
    const steps = plan([pr(1, 'part-one', 'epic'), pr(2, 'part-two', 'epic'), pr(4, 'release', 'main')], [pr(3, 'epic', 'release')])

    expect(steps.map(({ branch, since, requires, requiredBy }) => ({ branch, since, requires, requiredBy }))).toEqual([
      { branch: 'release', since: null, requires: [], requiredBy: [1, 2, 4] },
      { branch: 'epic', since: 'release', requires: [0], requiredBy: [1, 2] },
      { branch: 'part-one', since: 'epic', requires: [1], requiredBy: [1] },
      { branch: 'part-two', since: 'epic', requires: [1], requiredBy: [2] },
    ])
  })

  it('merges a lone pull request on an unstaged base branch in full', () => {
    expect(plan([pr(1, 'part-one', 'epic')])).toEqual([
      { id: 0, branch: 'part-one', title: 'PR part-one', pullRequest: 1, since: null, requires: [], requiredBy: [1] },
    ])
  })

  it('breaks a cycle of base branches', () => {
    const steps = plan([pr(1, 'a', 'b'), pr(2, 'b', 'a')])

    expect(steps.map(({ branch, since, requires, requiredBy }) => ({ branch, since, requires, requiredBy }))).toEqual([
      { branch: 'b', since: null, requires: [], requiredBy: [1, 2] },
      { branch: 'a', since: 'b', requires: [0], requiredBy: [1] },
    ])
  })
})
