/**
 * The fields of a GitHub pull request the planner reads.
 *
 * @typedef {object} PullRequest
 * @property {number} number
 * @property {string} title
 * @property {{ ref: string }} head
 * @property {{ ref: string }} base
 */

/**
 * A merge of one branch onto staging.
 *
 * @typedef {object} MergeStep
 * @property {number} id The step's index in the plan.
 * @property {string} branch The branch to merge from origin.
 * @property {string} title The commit message for the squashed commit.
 * @property {number | null} pullRequest The number of the open pull request whose head is `branch`.
 * @property {string | null} since When set, merge only the commits on `branch` that aren't on this
 *   base branch; otherwise merge everything on `branch` that isn't on staging.
 * @property {number[]} requires Ids of earlier steps that must merge before this one can.
 * @property {number[]} requiredBy Numbers of the staged pull requests that need this step,
 *   including its own.
 */

/**
 * Turns the staged pull requests into a flat list of merge steps. A pull request whose base branch
 * is the head of another staged pull request, or is a non-primary branch shared by several staged
 * pull requests, gets a step for that base branch first, then merges only its own commits.
 */
export default class MergeSequencePlanner {
  /**
   * @param {PullRequest[]} stagedPullRequests The open pull requests with the staging label, oldest
   *   first.
   * @param {object} options
   * @param {string} options.primaryBranch
   * @param {PullRequest[]} [options.allOpenPullRequests] Every open pull request, staged ones
   *   included. Lets a shared base branch take its title and pull request from an open pull request
   *   that isn't staged.
   */
  constructor(stagedPullRequests, { primaryBranch, allOpenPullRequests = stagedPullRequests } = {}) {
    if (!primaryBranch) {
      throw new Error('Primary branch is required.')
    }

    this.stagedPullRequests = stagedPullRequests
    this.primaryBranch = primaryBranch
    this.stagedPullRequestsByHead = new Map(stagedPullRequests.map((pr) => [pr.head.ref, pr]))
    this.openPullRequestsByHead = new Map(allOpenPullRequests.map((pr) => [pr.head.ref, pr]))
    this.stagedPullRequestCountsByBase = new Map()
    for (const pr of stagedPullRequests) {
      const count = this.stagedPullRequestCountsByBase.get(pr.base.ref) ?? 0
      this.stagedPullRequestCountsByBase.set(pr.base.ref, count + 1)
    }
  }

  /**
   * Plans the merge steps.
   *
   * @returns {MergeStep[]} The steps in merge order: every step comes after the steps it requires.
   */
  plan() {
    this.steps = []
    this.stepIdsByBranch = new Map()
    this.resolving = new Set()

    for (const pr of this.stagedPullRequests) this.stepFor(pr.head.ref)
    for (const pr of this.stagedPullRequests) this.addRequiredBy(this.stepIdsByBranch.get(pr.head.ref), pr.number)

    return this.steps
  }

  /**
   * Adds the step for a branch, after the step for its base branch if that needs one.
   *
   * @param {string} branch
   * @returns {number} The id of the branch's step.
   */
  stepFor(branch) {
    if (this.stepIdsByBranch.has(branch)) return this.stepIdsByBranch.get(branch)

    const pullRequest = this.openPullRequestsByHead.get(branch)
    const baseBranch = pullRequest?.base.ref

    // Pull request bases can form a cycle (for example, #1 merges a into b, #2 merges b into a). Marking the
    // branch while resolving its base stops the recursion.
    this.resolving.add(branch)
    const baseStepId = baseBranch ? this.baseStepFor(baseBranch) : null
    this.resolving.delete(branch)

    const step = {
      id: this.steps.length,
      branch,
      title: pullRequest?.title ?? `Merge branch '${branch}'`,
      pullRequest: pullRequest?.number ?? null,
      since: baseStepId === null ? null : baseBranch,
      requires: baseStepId === null ? [] : [baseStepId],
      requiredBy: [],
    }
    this.steps.push(step)
    this.stepIdsByBranch.set(branch, step.id)
    return step.id
  }

  /**
   * Finds or adds the step for a base branch, if it gets one.
   *
   * @param {string} branch The base branch.
   * @returns {number | null} The id of the base branch's step, or null when it gets no step of its
   *   own and the branch on it should merge all of its commits.
   */
  baseStepFor(branch) {
    if (branch === this.primaryBranch || this.resolving.has(branch)) return null

    const staged = this.stagedPullRequestsByHead.has(branch)
    const shared = (this.stagedPullRequestCountsByBase.get(branch) ?? 0) >= 2
    return staged || shared ? this.stepFor(branch) : null
  }

  /**
   * Records that a staged pull request needs a step and every step that step requires.
   *
   * @param {number} id The step's id.
   * @param {number} number The staged pull request's number.
   */
  addRequiredBy(id, number) {
    const step = this.steps[id]
    if (step.requiredBy.includes(number)) return

    step.requiredBy.push(number)
    for (const requiredId of step.requires) this.addRequiredBy(requiredId, number)
  }
}
