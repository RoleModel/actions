import { getExecOutput } from '@actions/exec'
import MergeDrivers from './merge-drivers.js'
import MergeSequencePlanner from './merge-sequence-planner.js'

export default class StagingAutoMerge {
  // mergeDrivers is the merge-drivers input; scriptDir is where custom driver
  // scripts are written.
  constructor(octokit, primaryBranch, repo, logger = console, { mergeDrivers = '', scriptDir } = {}) {
    if (!primaryBranch) {
      throw new Error('Primary branch is required.')
    }

    if (!repo?.owner || !repo?.repo) {
      throw new Error('Repository owner and name are required.')
    }

    this.octokit = octokit
    this.logger = logger
    this.primaryBranch = primaryBranch
    this.repo = repo
    this.mergeDrivers = new MergeDrivers(mergeDrivers, { runner: this, logger, scriptDir })
  }

  async run() {
    this.mergeDrivers.validate()
    await this.validateStagingLabel()
    await this.configureGitUser()
    await this.resetToPrimaryBranch()
    await this.mergeDrivers.install()
    await this.mergeStagedPullRequests()
    await this.pushChanges()
    await this.cleanupClosedPullRequests()
  }

  async configureGitUser() {
    await this.exec('git config --global user.email "github-actions@github.com"')
    await this.exec('git config --global user.name "github-actions"')
  }

  async resetToPrimaryBranch() {
    await this.exec('git', ['reset', '--hard', `origin/${this.primaryBranch}`])
  }

  async validateStagingLabel() {
    this.stagingLabelName = await this.findStagingLabelName()

    if (!this.stagingLabelName) {
      throw new Error('Required label "Staging" was not found in this repository.')
    }

    this.logger.info('Label Name: ', this.stagingLabelName)
  }

  /**
   * Merges the staged pull requests in the order MergeSequencePlanner gives, skipping any step whose
   * required steps didn't merge.
   */
  async mergeStagedPullRequests() {
    const allOpenPullRequests = await this.octokit.paginate(this.octokit.rest.pulls.list, {
      ...this.repo,
      state: 'open',
      sort: 'created',
      direction: 'asc',
      per_page: 100,
    })
    const stagedPullRequests = allOpenPullRequests.filter((pr) => this.hasStagingLabel(pr.labels))
    const steps = new MergeSequencePlanner(stagedPullRequests, {
      primaryBranch: this.primaryBranch,
      allOpenPullRequests,
    }).plan()

    const merged = new Set()
    for (const step of steps) {
      if (!step.requires.every((id) => merged.has(id))) {
        this.logger.info(`Skipping ${step.branch} because a branch it is based on was not merged`)
        continue
      }

      if (await this.mergeStep(step)) merged.add(step.id)
    }
  }

  /**
   * Squashes origin/<branch> onto HEAD as one commit. With `since`, only the commits on the branch
   * that aren't on origin/<since> are applied.
   *
   * @param {import('./merge-sequence-planner.js').MergeStep} step
   * @returns {Promise<boolean>} Whether the step merged.
   */
  async mergeStep(step) {
    const { branch, title, since } = step
    const args = ['merge-tree', '--write-tree']
    if (since) {
      const { stdout } = await this.exec('git', ['merge-base', `origin/${since}`, `origin/${branch}`])
      args.push(`--merge-base=${stdout.trim()}`)
    }
    args.push('HEAD', `origin/${branch}`)

    this.logger.info(since ? `Merging ${branch} (commits not on ${since})` : `Merging ${branch}`)
    const { exitCode, stdout, stderr } = await this.exec('git', args, { ignoreReturnCode: true })

    if (exitCode !== 0) {
      await this.reportConflicts(step, this.formatCommentBody(stdout, stderr))
      return false
    }

    await this.commitTree(stdout.split('\n')[0].trim(), title)
    return true
  }

  /**
   * Comments the conflicts on the step's own pull request, if it has one, and tells every other
   * staged pull request that needs the step that its base branch conflicts. Removes the staging
   * label from all of them.
   *
   * @param {import('./merge-sequence-planner.js').MergeStep} step The step that failed to merge.
   * @param {string} conflicts The formatted conflict list.
   */
  async reportConflicts({ branch, pullRequest, requiredBy }, conflicts) {
    let baseComment
    if (pullRequest) {
      baseComment = await this.createComment(pullRequest, conflicts)
    }

    for (const number of requiredBy) {
      if (number === pullRequest) continue

      const intro = `Could not merge into staging: base branch \`${branch}\` has merge conflicts.`
      const body = pullRequest
        ? `${intro} See ${baseComment?.html_url ?? `#${pullRequest}`}.`
        : `${intro}\n\n${conflicts}`
      await this.createComment(number, body)
    }

    for (const number of requiredBy) {
      await this.removeStagingLabel(number)
    }
  }

  async commitTree(tree, message) {
    const { stdout: headTree } = await this.exec('git', ['rev-parse', 'HEAD^{tree}'])
    if (headTree.trim() === tree) return

    const { stdout: commit } = await this.exec('git', ['commit-tree', tree, '-p', 'HEAD', '-m', message])
    await this.exec('git', ['reset', '--hard', commit.trim()])
  }

  async pushChanges() {
    await this.exec('git push --force')
  }

  async cleanupClosedPullRequests() {
    const closedPullRequests = await this.octokit.paginate(this.octokit.rest.issues.listForRepo, {
      ...this.repo,
      state: 'closed',
      labels: this.stagingLabelName,
      per_page: 100,
    })

    for (const closedPr of closedPullRequests) {
      if (closedPr.pull_request) {
        this.logger.info('removing label from: ', closedPr.title)
        await this.removeStagingLabel(closedPr.number)
      }
    }
  }

  async exec(command, args, options) {
    return getExecOutput(command, args, options)
  }

  async execOutput(command, args) {
    const { stdout } = await this.exec(command, args)
    return stdout
  }

  extractFilenamesFromConflicts(logText) {
    const regex = /CONFLICT \(content\): Merge conflict in\s+([^\n]+)/g
    const matches = []
    let match

    while ((match = regex.exec(logText)) !== null) {
      matches.push(match[1])
    }

    return matches
  }

  formatCommentBody(mergeConflictMessage, consoleErrorMessage) {
    const formattedConflictFiles = this.extractFilenamesFromConflicts(mergeConflictMessage).join('\n')

    let conflictMessage = `Merge Conflicts in these files:\n${formattedConflictFiles}`
    if (consoleErrorMessage) {
      conflictMessage += `\n\nMerge Command Error: ${consoleErrorMessage}`
    }
    return conflictMessage
  }

  hasStagingLabel(labels) {
    return labels.some((label) => label.name.toLowerCase() === this.stagingLabelName.toLowerCase())
  }

  async findStagingLabelName() {
    const repoLabels = await this.octokit.paginate(this.octokit.rest.issues.listLabelsForRepo, {
      owner: this.repo.owner,
      repo: this.repo.repo,
      per_page: 100,
    })

    return repoLabels.find((label) => label.name.toLowerCase() === 'staging')?.name
  }

  async removeStagingLabel(issueNumber) {
    if (!this.stagingLabelName) return

    try {
      await this.octokit.rest.issues.removeLabel({
        owner: this.repo.owner,
        repo: this.repo.repo,
        issue_number: issueNumber,
        name: this.stagingLabelName,
      })
    } catch (error) {
      const status = error?.status

      if (status !== 404) {
        throw error
      }
    }
  }

  /**
   * @param {number} issueNumber
   * @param {string} body
   * @returns {Promise<{ html_url: string } | undefined>} The created comment.
   */
  async createComment(issueNumber, body) {
    const response = await this.octokit.rest.issues.createComment({
      owner: this.repo.owner,
      repo: this.repo.repo,
      issue_number: issueNumber,
      body,
    })
    return response?.data
  }
}
