require 'minitest/autorun'
require 'tmpdir'
require_relative '../changelog_entry'

class ChangelogEntryTest < Minitest::Test
  LINKED = <<~MD
    # Change Log

    ## [v2.2.5] Oct 6, 2026

    - Automate version bumps

    [v2.2.5]: https://github.com/RoleModel/turbo-confirm/releases/tag/v2.2.5
  MD

  def test_splits_a_description_into_bullets
    assert_equal ['- One', '- Two', '- Three'], ChangelogEntry.from_description("One $> - Two\nThree\n")
    assert_empty ChangelogEntry.from_description('  ')
  end

  def test_adds_the_newest_entry_first_with_its_link
    changelog = ChangelogEntry.new(LINKED).with_entry(tag: 'v2.3.0', bullets: ['- Hover trigger'], date: 'Oct 9, 2026',
                                                      url: 'https://github.com/RoleModel/turbo-confirm/releases/tag/v2.3.0')

    assert_equal <<~MD, changelog
      # Change Log

      ## [v2.3.0] Oct 9, 2026

      - Hover trigger

      ## [v2.2.5] Oct 6, 2026

      - Automate version bumps

      [v2.3.0]: https://github.com/RoleModel/turbo-confirm/releases/tag/v2.3.0
      [v2.2.5]: https://github.com/RoleModel/turbo-confirm/releases/tag/v2.2.5
    MD
  end

  def test_adds_no_link_to_a_changelog_that_keeps_none
    changelog = ChangelogEntry.new("# Changelog\n\n## [v1.0.0] Jan 1, 2026\n\n- First\n")
                              .with_entry(tag: 'v1.1.0', bullets: ['- Second'], date: 'Oct 9, 2026', url: 'https://example.com')

    assert_equal "# Changelog\n\n## [v1.1.0] Oct 9, 2026\n\n- Second\n\n## [v1.0.0] Jan 1, 2026\n\n- First\n", changelog
  end

  def test_starts_the_first_entry_under_the_title
    changelog = ChangelogEntry.new("# Changelog\n").with_entry(tag: 'v0.1.0', bullets: ['- First'], date: 'Oct 9, 2026', url: 'x')

    assert_equal "# Changelog\n\n## [v0.1.0] Oct 9, 2026\n\n- First\n", changelog
  end

  def test_turns_the_unreleased_section_into_the_entry_with_its_link
    source = <<~MD
      # Changelog

      ## [Unreleased]

      ### Added

      - Work in progress

      ## [v1.0.0] Jan 1, 2026

      - First

      [Unreleased]: https://example.com/compare/v1.0.0...HEAD
      [v1.0.0]: https://example.com/v1.0.0
    MD
    changelog = ChangelogEntry.new(source)
    bullets = changelog.bullets(description: 'Hover trigger', previous_tag: 'v1.0.0')

    assert_equal <<~MD, changelog.with_entry(tag: 'v1.1.0', bullets:, date: 'Oct 10, 2026', url: 'https://example.com/v1.1.0')
      # Changelog

      ## [v1.1.0] Oct 10, 2026

      - Hover trigger
      ### Added

      - Work in progress

      ## [v1.0.0] Jan 1, 2026

      - First

      [v1.1.0]: https://example.com/v1.1.0
      [Unreleased]: https://example.com/compare/v1.0.0...HEAD
      [v1.0.0]: https://example.com/v1.0.0
    MD
  end

  def test_turns_a_trailing_unreleased_section_into_the_entry
    changelog = ChangelogEntry.new("# Changelog\n\n## Unreleased\n\n- Work in progress\n")

    assert_equal "# Changelog\n\n## [v1.1.0] Oct 10, 2026\n\n- Work in progress\n",
                 changelog.with_entry(tag: 'v1.1.0', bullets: changelog.bullets(description: '', previous_tag: 'v1.0.0'),
                                      date: 'Oct 10, 2026', url: 'x')
  end

  def test_reads_a_section_of_a_pull_request_description
    body = "## Problem\r\n\r\nIt broke.\r\n\r\n## Changelog\r\n\r\n- Fixed it,\r\n  across two lines\r\n\r\n### Detail\r\n\r\nKept\r\n\r\n## Verification\r\n\r\nTests\r\n"

    assert_equal ["- Fixed it,\n  across two lines\n\n### Detail\n\nKept"], ChangelogEntry.from_pull_request(body, 'changelog')
  end

  def test_reads_nothing_without_the_section_or_a_heading
    assert_empty ChangelogEntry.from_pull_request("## Problem\n\nIt broke.\n", 'Changelog')
    assert_empty ChangelogEntry.from_pull_request("## Changelog\n\n## Next\n", 'Changelog')
    assert_empty ChangelogEntry.from_pull_request("## Changelog\n\n- Fixed it\n", '')
    assert_empty ChangelogEntry.from_pull_request(nil, 'Changelog')
  end

  def test_places_pull_request_notes_between_the_description_and_unreleased_notes
    changelog = ChangelogEntry.new("# Changelog\n\n## Unreleased\n\n- Work in progress\n")

    assert_equal ['- Hover trigger', '- Fixed it', '- Work in progress'],
                 changelog.bullets(description: 'Hover trigger', previous_tag: 'v1.0.0', pull_request_notes: ['- Fixed it'])
  end

  def test_reads_each_pull_request_since_the_previous_tag_oldest_first
    in_repo do
      commit 'Before the release'
      git 'tag', 'v1.0.0'
      pull_requests = {
        commit('Add a hover trigger (#12)') => { 'number' => 12, 'body' => "## Changelog\n\n- Hover trigger\n" },
        commit('Fix the anchor in Safari (#13)') => { 'number' => 13, 'body' => "## Why\n\nIt broke.\n" },
        commit('Bump rack from 3.1 to 3.2 (#14)', author: 'dependabot[bot]') => { 'number' => 14, 'body' => '' },
        commit('Second commit of a merged branch') => { 'number' => 12, 'body' => "## Changelog\n\n- Hover trigger\n" }
      }
      commit 'Pushed without a pull request'

      assert_equal ['- Hover trigger', '- Fix the anchor in Safari (#13)', '- Pushed without a pull request', '- Update dependencies'],
                   ChangelogEntry.from_pull_requests_since('v1.0.0', 'Changelog', pull_request: pull_requests.method(:[]))
    end
  end

  def test_reads_no_pull_requests_unless_one_has_the_section
    in_repo do
      commit 'Before the release'
      git 'tag', 'v1.0.0'
      sha = commit 'Fix the anchor in Safari (#13)'

      assert_empty ChangelogEntry.from_pull_requests_since('v1.0.0', 'Changelog', pull_request: { sha => { 'number' => 13 } }.method(:[]))
      assert_empty ChangelogEntry.from_pull_requests_since('v1.0.0', '', pull_request: ->(_) { flunk })
    end
  end

  def test_reads_only_this_commits_pull_request_without_the_previous_tag
    in_repo do
      commit 'Before the release'
      sha = commit 'Add a hover trigger (#12)'

      assert_equal ['- Hover trigger'],
                   ChangelogEntry.from_pull_requests_since('v', 'Changelog',
                                                           pull_request: { sha => { 'number' => 12, 'body' => "## Changelog\n\n- Hover trigger" } }.method(:[]))
    end
  end

  def test_drafts_bullets_for_an_empty_unreleased_section
    in_repo do
      commit 'Before the release'
      git 'tag', 'v1.0.0'
      commit 'Add a hover trigger (#12)'

      assert_equal ['- Add a hover trigger (#12)'],
                   ChangelogEntry.new("# Changelog\n\n## [Unreleased]\n\n## [v1.0.0] Jan 1, 2026\n")
                                 .bullets(description: '', previous_tag: 'v1.0.0')
    end
  end

  def test_drafts_from_commits_since_the_previous_tag_folding_in_bot_commits
    in_repo do
      commit 'Before the release'
      git 'tag', 'v1.0.0'
      commit 'Add a hover trigger (#12)'
      commit 'Bump rack from 3.1 to 3.2', author: 'dependabot[bot]'
      commit 'Fix the anchor in Safari'

      assert_equal ['- Fix the anchor in Safari', '- Add a hover trigger (#12)', '- Update dependencies'],
                   ChangelogEntry.from_commits_since('v1.0.0')
    end
  end

  def test_drafts_a_placeholder_without_history
    in_repo do
      commit 'Only commit'

      assert_equal [ChangelogEntry::PLACEHOLDER], ChangelogEntry.from_commits_since('v0.9.0')
      git 'tag', 'v1.0.0'
      assert_equal [ChangelogEntry::PLACEHOLDER], ChangelogEntry.from_commits_since('v1.0.0')
    end
  end

  private

  # Isolated from the developer's git config, where tag or commit signing would open an editor or prompt.
  def in_repo(&)
    isolated = { 'GIT_CONFIG_GLOBAL' => File::NULL, 'GIT_CONFIG_NOSYSTEM' => '1' }
    previous = ENV.to_h.slice(*isolated.keys)
    ENV.update(isolated)
    Dir.mktmpdir { |dir| Dir.chdir(dir) { git('init', '--quiet') && yield } }
  ensure
    isolated.each_key { |key| ENV[key] = previous[key] }
  end

  def commit(subject, author: 'Andy')
    git '-c', "user.name=#{author}", '-c', 'user.email=a@example.com', 'commit', '--quiet', '--allow-empty', '-m', subject
    `git rev-parse HEAD`.chomp
  end

  def git(*args) = system('git', *args, exception: true)
end
