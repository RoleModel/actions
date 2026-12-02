import { getInput, setFailed } from '@actions/core'
import { getOctokit, context } from '@actions/github'
import StagingAutoMerge from './staging-auto-merge.js'
import { parseMergeDrivers } from './merge-drivers.js'

try {
  const token = getInput('github-token', { required: true })
  const primaryBranch = getInput('primary-branch', { required: true })
  const mergeDrivers = parseMergeDrivers(getInput('merge-drivers'))
  const octokit = getOctokit(token)
  const stagingAutoMerge = new StagingAutoMerge(octokit, primaryBranch, context.repo, console, { mergeDrivers })

  await stagingAutoMerge.run()
} catch (error) {
  setFailed(error)
}
