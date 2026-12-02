import { getExecOutput } from '@actions/exec'
import MergeDrivers from './merge-drivers.js'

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

  async mergeStagedPullRequests() {
    const openPullRequests = await this.octokit.paginate(this.octokit.rest.pulls.list, {
      ...this.repo,
      state: 'open',
      sort: 'created',
      direction: 'asc',
      per_page: 100,
    })
    const stagedPullRequests = openPullRequests.filter((pr) => this.hasStagingLabel(pr.labels))

    this.openPullRequestsByHead = new Map(openPullRequests.map((pr) => [pr.head.ref, pr]))
    this.stagedPullRequestsByHead = new Map(stagedPullRequests.map((pr) => [pr.head.ref, pr]))
    this.stagedPullRequestCountsByBase = new Map()
    for (const pr of stagedPullRequests) {
      const count = this.stagedPullRequestCountsByBase.get(pr.base.ref) ?? 0
      this.stagedPullRequestCountsByBase.set(pr.base.ref, count + 1)
    }
    this.mergedBranches = new Map()

    for (const pr of stagedPullRequests) {
      await this.mergePullRequest(pr)
    }
  }

  // Merges a staged pull request, merging its base branch first when the base is staged too or
  // is shared by several staged pull requests. The pull request then adds only its own commits.
  async mergePullRequest(pr) {
    const { title, number, head: { ref: branch }, base: { ref: baseBranch } } = pr
    if (this.mergedBranches.has(branch)) return this.mergedBranches.get(branch)

    // Marks the branch before merging its base, so a cycle of base branches ends.
    this.mergedBranches.set(branch, false)
    const baseMerged = await this.mergeBaseBranch(baseBranch)
    const merged = await this.squashMerge({ branch, title, number, since: baseMerged ? baseBranch : null })
    this.mergedBranches.set(branch, merged)
    return merged
  }

  async mergeBaseBranch(branch) {
    if (branch === this.primaryBranch) return false

    const stagedPullRequest = this.stagedPullRequestsByHead.get(branch)
    if (stagedPullRequest) return this.mergePullRequest(stagedPullRequest)

    if ((this.stagedPullRequestCountsByBase.get(branch) ?? 0) < 2) return false

    if (!this.mergedBranches.has(branch)) {
      const title = this.openPullRequestsByHead.get(branch)?.title ?? `Merge branch '${branch}'`
      this.mergedBranches.set(branch, await this.squashMerge({ branch, title }))
    }
    return this.mergedBranches.get(branch)
  }

  // Squashes origin/<branch> onto HEAD as one commit. With `since`, only the commits on the branch
  // that aren't on origin/<since> are applied. On a conflict, comments on the pull request `number`
  // (if any) and removes its staging label.
  async squashMerge({ branch, title, number, since }) {
    const args = ['merge-tree', '--write-tree']
    if (since) {
      const { stdout } = await this.exec('git', ['merge-base', `origin/${since}`, `origin/${branch}`])
      args.push(`--merge-base=${stdout.trim()}`)
    }
    args.push('HEAD', `origin/${branch}`)

    this.logger.info(since ? `Merging ${branch} (commits not on ${since})` : `Merging ${branch}`)
    const { exitCode, stdout, stderr } = await this.exec('git', args, { ignoreReturnCode: true })

    if (exitCode !== 0) {
      if (number) {
        await this.createMergeConflictComment(number, stdout, stderr)
        await this.removeStagingLabel(number)
      }
      return false
    }

    await this.commitTree(stdout.split('\n')[0].trim(), title)
    return true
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

  async createMergeConflictComment(issueNumber, execOutput, execError) {
    await this.octokit.rest.issues.createComment({
      owner: this.repo.owner,
      repo: this.repo.repo,
      issue_number: issueNumber,
      body: this.formatCommentBody(execOutput, execError),
    })
  }
}
