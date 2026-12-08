#!/usr/bin/env ruby

require 'json'
require 'open3'

class ChangelogEntry
  PLACEHOLDER = '- _No description yet. Fill this in._'.freeze
  LINK = /^\[[^\]]+\]: /
  UNRELEASED_SECTION = /^## \[?Unreleased\]?[^\n]*\n?(?<notes>.*?)(?=^## |^\[[^\]]+\]: |\z)/mi

  # Bullets typed into the workflow form, separated by `$>` or newlines.
  def self.from_description(description)
    description.to_s.split(/\$>|\n/).map(&:strip).reject(&:empty?).map { _1.start_with?('- ') ? _1 : "- #{_1}" }
  end

  # Without a description: the subjects of the commits since the previous release, with bot commits
  # (Dependabot) folded into one line. Falls back to a placeholder when there's no history to read.
  def self.from_commits_since(tag)
    commits = commits("#{tag}..HEAD") or return [PLACEHOLDER]

    bullets = draft(commits.map { |_, author, subject| [author, subject, []] })
    bullets.empty? ? [PLACEHOLDER] : bullets
  end

  # The `heading` section of each pull request merged since the previous release, oldest first, with the commit's
  # subject standing in for a pull request without one. None unless a pull request has the section, leaving the
  # entry to the other sources. Without the previous release's tag, just the pull request merged as this commit.
  def self.from_pull_requests_since(tag, heading, pull_request: method(:pull_request_for))
    return [] if heading.to_s.strip.empty?

    commits = commits("#{tag}..HEAD") || commits('-1')
    entries = commits.reverse.map { |sha, author, subject| [sha, author, subject, pull_request.(sha)] }
                     .uniq { |sha, *, pr| pr&.dig('number') || sha }
                     .map { |_, author, subject, pr| [author, subject, from_pull_request(pr&.dig('body'), heading)] }
    entries.any? { |*, notes| notes.any? } ? draft(entries) : []
  end

  def self.commits(*range)
    log, status = Open3.capture2('git', 'log', '--no-merges', '--format=%H%x09%an%x09%s', *range, err: File::NULL)
    log.lines(chomp: true).map { _1.split("\t", 3) } if status.success?
  end

  # Each entry's notes, else its subject, with bot entries that have no notes folded into one line.
  def self.draft(entries)
    bots, people = entries.partition { |author, _, notes| notes.empty? && author.casecmp?('dependabot[bot]') }
    bullets = people.flat_map { |_, subject, notes| notes.empty? ? ["- #{subject}"] : notes }
    bullets << '- Update dependencies' if bots.any?
    bullets
  end

  def self.pull_request_for(sha)
    json, status = Open3.capture2('gh', 'api', "repos/#{ENV.fetch('GITHUB_REPOSITORY')}/commits/#{sha}/pulls", '--jq', '.[0]')
    JSON.parse(json) if status.success? && !json.strip.empty?
  end

  # The text under `heading` (at any level) in a pull request's description, up to the next heading as high or
  # higher, kept whole like the Unreleased notes.
  def self.from_pull_request(body, heading)
    return [] if heading.to_s.strip.empty?

    lines = body.to_s.gsub("\r\n", "\n").lines
    start = lines.index { _1.match?(/^#+\s+#{Regexp.escape(heading.strip)}\s*$/i) }
    return [] unless start

    level = lines[start][/^#+/].size
    notes = lines.drop(start + 1).take_while { !_1.match?(/^\#{1,#{level}}\s/) }.join.strip
    notes.empty? ? [] : [notes]
  end

  attr_reader :source

  def initialize(source)
    @source = source
  end

  # The description's bullets, then the pull request's notes, then any notes already under Unreleased. With
  # none, they're drafted from the commits since the previous release.
  def bullets(description:, previous_tag:, pull_request_notes: [])
    bullets = self.class.from_description(description) + pull_request_notes + unreleased_notes
    bullets.empty? ? self.class.from_commits_since(previous_tag) : bullets
  end

  # In place of the Unreleased section if there is one, else newest first under the title. A
  # reference-style link to the release joins the others, if the changelog keeps them.
  def with_entry(tag:, bullets:, date:, url:)
    entry = "## [#{tag}] #{date}\n\n#{bullets.join("\n")}\n\n"
    changelog =
      if source.match?(UNRELEASED_SECTION) then source.sub(UNRELEASED_SECTION) { entry }
      elsif source.match?(/^## /) then source.sub(/^## /) { entry + _1 }
      else "#{source.rstrip}\n\n#{entry}"
      end
    changelog = changelog.sub(LINK) { "[#{tag}]: #{url}\n#{_1}" } if source.match?(LINK)
    "#{changelog.rstrip}\n"
  end

  private

  def unreleased_notes
    notes = source[UNRELEASED_SECTION, :notes].to_s.strip
    notes.empty? ? [] : [notes]
  end
end

if __FILE__ == $PROGRAM_NAME
  path = ENV.fetch('CHANGELOG_FILE', 'CHANGELOG.md')
  unless File.file?(path)
    puts "No changelog at #{path.inspect}; skipping"
    exit
  end

  prefix = ENV.fetch('TAG_PREFIX', 'v')
  tag = "#{prefix}#{ARGV.fetch(0)}"
  changelog = ChangelogEntry.new(File.read(path))
  previous_tag = "#{prefix}#{ENV.fetch('PREVIOUS_VERSION', '')}"
  pull_request_notes = ChangelogEntry.from_pull_requests_since(previous_tag, ENV.fetch('PULL_REQUEST_SECTION', ''))
  bullets = changelog.bullets(description: ENV.fetch('DESCRIPTION', ''), previous_tag:, pull_request_notes:)

  url = "#{ENV.fetch('GITHUB_SERVER_URL', 'https://github.com')}/#{ENV.fetch('GITHUB_REPOSITORY', '')}/releases/tag/#{tag}"
  File.write(path, changelog.with_entry(tag:, bullets:, date: Time.now.utc.strftime('%b %-d, %Y'), url:))

  puts "Added #{tag} to #{path}:", bullets
end
