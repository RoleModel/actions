# RoleModel/actions

## [v3.20.1] Dec 31, 2026

- `rails-ci.yml` accepts an optional `SECRET_KEY_BASE` secret and defaults it to `test-key`, so Rails processes that start in parallel no longer race to create `tmp/local_secret.txt`.

## [v3.20.0] Dec 21, 2026

- `release.yml` passes `ROLEMODEL_PACKAGE_REPO_READ_TOKEN` to bundler, so a gem that installs from the RoleModel package registry can be bumped and published

## [v3.19.0] Dec 17, 2026

- Add Prerelease Support for RubyGems (#57)

## [v3.18.0] Dec 11, 2026

- `rails-ci.yml` installs gems after `apt_packages`, so a gem cache miss no longer races apt while compiling native gems such as `cairo` and `poppler`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## [v3.17.2] Dec 9, 2026

- The asset cache key now covers assets in `engines/*` and `packs/*`.

## [v3.17.1] Dec 8, 2026

- `release.yml` reads each merged pull request's **Changelog** section by default, so callers get pull request notes in their changelog entries without passing `pull-request-section`.

## [v3.17.0] Dec 8, 2026

- Document the permissions staging-auto-merge needs #none (#47)
- `changelog-entry`'s `pull-request-section` reads every pull request merged since the previous release, not just the last one. Each contributes its section, or its commit subject when it has none, oldest first. When no pull request has the section, the entry comes from the description, Unreleased notes or commit subjects as before.
- `release.yml` takes a `pull-request-section` input and reads pull requests with the App's token, so callers need no new permissions.

## [v3.16.0] Dec 2, 2026

- `rails-ci.yml` sets `PGHOST`, `PGUSER` and `PGPASSWORD` for the Postgres service, so a `database.yml` that leaves the host and credentials unset, like a stock `rails new` one, connects in CI without a CI-only block. `POSTGRES_USER` and `POSTGRES_PASSWORD` are still set.

## [v3.15.3] Dec 2, 2026

- `rails-ci` balances parallel spec groups using the default branch's latest runtimes. It used to prefer the branch's own last run, however old, so a long-lived or rebased branch was split using months-old timings and a couple of groups ran a minute past the rest.

## [v3.15.2] Dec 2, 2026

- `rails-ci.yml`, `linting-and-non-system-tests` and `system-tests` call `test-cleanup` and `test-runtime-analyzer` at `@v3` instead of `@v1`. The `v1` tag of `test-cleanup` still used `actions/upload-artifact@v4`, which targets Node 20 and printed GitHub's Node 20 deprecation warning plus Node's `punycode` and `url.parse()` warnings on every run. Both actions take the same inputs at `v3`.
- `rails-ci.yml` publishes the Project Stats check with `actions/github-script@v9` instead of `@v7`, which also targeted Node 20.

## [v3.15.1] Dec 2, 2026

- Releases now write their own `CHANGELOG.md` entry from the merged pull request's **Changelog** section, falling back to Unreleased notes and then the commit subjects. Pull requests no longer edit `CHANGELOG.md`.
- The release workflow commits the changelog entry through GitHub's API as the `rms-version-manager` App, so the commit is signed and passes `main`'s protection. The attempts in #42 and #48 were rejected and never released.

## [v3.15.0] Dec 1, 2026

- `changelog-entry` can take its notes from a section of the merged pull request's description, through the new opt-in `pull-request-section` input. A repository that releases on every merge can keep changelog notes out of pull request diffs, so two open pull requests no longer collide on the changelog or guess the same version. Callers that leave it blank are unaffected.

## [v3.14.0] Dec 1, 2026

- Add a `postgres_image` input to `rails-ci.yml`, so an app can run its specs against a Postgres image with extensions built in. Set `postgres_image: pgvector/pgvector` and `postgres_version: pg17` for pgvector. The default, `postgres`, keeps the image every app uses today.

## [v3.13.3] Oct 26, 2026

- `rails-ci.yml` installs `apt_packages` with `NEEDRESTART_MODE=l`, so needrestart lists the services it would restart instead of restarting them. It restarted `systemd-resolved` and `systemd-networkd`, and a background step that made a network call at that moment failed with `lookup api.github.com ... connection refused` (the Brakeman step's reviewdog check run was the usual one). In a systemd container, 10 package reinstalls restarted the resolver every time and failed 9 lookups; with the change, none.

## [v3.13.2] Oct 20, 2026

- `staging-auto-merge` now pages through every open pull request, repository label, and closed `Staging`-labeled pull request. It read only the first page of each (30 items), and open pull requests are listed oldest first, so in a repository with more than 30 open the newest labeled ones were silently left off `staging`. Closed-PR label cleanup now asks for only the `Staging`-labeled ones instead of the 30 most recently closed.

## [v3.13.1] Oct 12, 2026

- Set up the parallel test databases with `parallel:load_schema` alone in `rails-ci.yml` and both composite actions. Its `db:purge` already drops and creates each database, so the `parallel:create` pass only added a second round of Rails boots. Setting up 16 databases locally went from about 11.5s to 5.7s.

## [v3.13.0] Oct 9, 2026

- Add a `release.yml` reusable workflow that cuts a release end to end. A `workflow_dispatch` run bumps the version, updates lockfiles, adds a changelog entry, and pushes the version commit and tag with a GitHub App token. The tag push (or one made by hand) creates the GitHub release and publishes to RubyGems and/or npm with trusted publishing. (#34)
- Add `bump-version`, `changelog-entry`, and `push-version-tag` composite actions, extracted from the `bin/bump_version` + `bin/tag` scripts duplicated across our gems. `bump-version` bumps a Ruby `VERSION` constant or `package.json` (both, for a gem that ships an npm package). `changelog-entry` turns an `Unreleased` section into the release's entry, and drafts the entry from commits when there's no description or Unreleased notes. `push-version-tag` commits, tags, and pushes atomically. (#34)

## [v3.12.0] Oct 8, 2026

- Stop setting `CAPYBARA_DRIVER: js` in `rails-ci.yml`, so specs written for `rack_test` no longer run in a browser. To keep the old behavior, add `CAPYBARA_DRIVER=js` to `extra_env`.

## [v3.11.3] Aug 31, 2026

- Pass `--runtime-log tmp/turbo_rspec_runtime.log` to `parallel_rspec` in `rails-ci.yml` and both composite actions. They cached the runtime log at that path, but `parallel_rspec` reads `tmp/parallel_runtime_rspec.log`, so it found nothing and silently grouped specs by file size — leaving ~30% of a 16-process runner idle. Also renames the two cache steps to "Load/Save Spec Runtime Stats". (#33)

## [v3.11.2] Aug 20, 2026

- Bump outdated `actions/checkout` and `actions/setup-node` references, including `setup-node` in `rails-ci.yml`. (#30)

## [v3.11.1] Aug 16, 2026

- Wait for `apt_packages` to finish installing before Project Stats runs, since it boots the app and can dlopen libraries (e.g. `libvips`) that apt installs. (#29)

## [v3.11.0] Aug 14, 2026

- Hotfix: revert a stray `project-stats@claude/project-stats-ci-integration-234e1e` branch reference introduced in v3.10.0 back to `project-stats@v3`. (#28)

## [v3.10.0] Aug 14, 2026

- Add optional `project-stats` input to `rails-ci.yml` (default `true`). When enabled, it runs `bin/rails stats` in the background and publishes the results as a "Project Stats" GitHub check alongside Test Results. (#27)

## [v3.9.0] Aug 11, 2026

- Add `failure-screenshot-dir` input to `rails-ci.yml` (default `tmp/capybara`) so apps that configure `Capybara.save_path` to a different directory (e.g. so `rails tmp:clear` deletes screenshots) can upload from the right place. (#26)

## [v3.8.1] Aug 7, 2026

- Key the `rails-ci.yml` asset cache on build tooling config too (`app/assets/config/**/*`, `*.config.{js,mjs,cjs,ts}`, `.node-version`), not just asset sources — a tooling change that alters the compiled bundle without touching a hashed source file was previously served a stale cached bundle. (#25)

## [v3.8.0] Aug 4, 2026

- Export `GOOGLE_CHROME_BIN` from the runner's preinstalled Chrome in `rails-ci.yml`. (#22)

## [v3.7.0] Jul 31, 2026

- Fix a `rails-ci.yml` race where Setup Parallel Databases could boot the app before backgrounded `apt_packages` installation finished, intermittently failing with errors like `Typelib file for namespace 'Poppler' (any version) not found`. App-booting steps now wait on the apt install; lint steps that don't boot the app are unaffected. (#23)

## [v3.6.0] Jul 23, 2026

- Tighten `rails-ci.yml` step dependencies so gem-only and yarn-only steps unblock as soon as their one real dependency finishes, instead of all waiting on each other, and bump stale action pins. (#21)

## [v3.5.0] Jul 9, 2026

- Add the `rails-ci.yml` reusable workflow, encapsulating an entire Rails app's CI — linting, Brakeman, dependency audit, asset compilation/caching, and `parallel_rspec` — behind a single `workflow_call` job, with `background:`/`wait:`/`parallel:` step scheduling so independent setup work (Ruby/gem install, apt packages, Node/Yarn install, asset cache restore, turbo-test runtime cache restore) overlaps instead of running sequentially.
  - Inputs: `runner`, `timeout`, `apt_packages`, `rubocop_command`, `dependency_audit_command`, `js_lint_command`, `brakeman_version`, `postgres_version`, `playwright`, `extra_env`.
  - Secrets: `RAILS_MASTER_KEY`, `BUNDLE_RUBYGEMS__PKG__GITHUB__COM` (falls back to `secrets.GITHUB_TOKEN`), `extra_secrets`. (#19)

## [v3.3.0] Mar 11, 2026

- Add optional `web-driver` input to `system-tests` action.
  - default value is `selenium`
  - `playwright` is also supported

## [v3.2.0] Mar 5, 2026

- Add new `staging-auto-merge` action, migrated from https://github.com/RoleModel/staging-auto-merge.
  - Update staging conflict handling to remove the `Staging` label immediately when merge conflicts occur.
  - Update staging squash commit messages to omit PR numbers.

## [v3.1.0] Feb 26, 2026

Add new `project-stats` action which provides a markdown version of
the output of `bin/rails stats` to your workflow's summary page on Github.

## [v3.0.0] Feb 17, 2026

Update Dependency Actions + Add an Input (#6) #major

- Standardize wording, Quoting, & Capitalization
  across composite actions
- Add optional input (needs-compiled-assets) to
  linting-and-non-system-tests action (def. true)
- Update Dependency Actions
  - actions/cache v4 -> v5
  - actions/setup-node v4 -> v6
  - mikepenz/action-junit-report v4 -> v6
  - browser-actions/setup-chrome v1 -> v2
  - actions/upload-artifact v4 -> v6

## [v2.0.0] Apr 11, 2025

We originally had a shared workflow that contained all of these actions, but that
was too restrictive. Some projects needed special things to happen (custom install
step, setting up special ENV variables, or needing special secrets that we didn't want
to pass into the composite actions). As an alternative strategy, we're going to provide
many "composite" actions which you can reference from your projects `.github/workflows/ci.yml`.

New Composite Actions:

- compile assets
- non system tests
- and system tests

## [v1.0.0] Feb 18, 2025

- Add `test-cleanup` action to save logs
- Add `test-runtime-analyzer` action to post test runtimes

[v3.20.1]: https://github.com/RoleModel/actions/releases/tag/v3.20.1
[v3.20.0]: https://github.com/RoleModel/actions/releases/tag/v3.20.0
[v3.19.0]: https://github.com/RoleModel/actions/releases/tag/v3.19.0
[v3.18.0]: https://github.com/RoleModel/actions/releases/tag/v3.18.0
[v3.17.2]: https://github.com/RoleModel/actions/releases/tag/v3.17.2
[v3.17.1]: https://github.com/RoleModel/actions/releases/tag/v3.17.1
[v3.17.0]: https://github.com/RoleModel/actions/releases/tag/v3.17.0
[v3.16.0]: https://github.com/RoleModel/actions/releases/tag/v3.16.0
[v3.15.3]: https://github.com/RoleModel/actions/releases/tag/v3.15.3
[v3.15.2]: https://github.com/RoleModel/actions/releases/tag/v3.15.2
[v3.15.1]: https://github.com/RoleModel/actions/releases/tag/v3.15.1
[v3.11.2]: https://github.com/RoleModel/actions/releases/tag/v3.11.2
[v3.11.1]: https://github.com/RoleModel/actions/releases/tag/v3.11.1
[v3.11.0]: https://github.com/RoleModel/actions/releases/tag/v3.11.0
[v3.10.0]: https://github.com/RoleModel/actions/releases/tag/v3.10.0
[v3.9.0]: https://github.com/RoleModel/actions/releases/tag/v3.9.0
[v3.8.1]: https://github.com/RoleModel/actions/releases/tag/v3.8.1
[v3.8.0]: https://github.com/RoleModel/actions/releases/tag/v3.8.0
[v3.7.0]: https://github.com/RoleModel/actions/releases/tag/v3.7.0
[v3.6.0]: https://github.com/RoleModel/actions/releases/tag/v3.6.0
[v3.5.0]: https://github.com/RoleModel/actions/releases/tag/v3.5.0
[v3.3.0]: https://github.com/RoleModel/actions/releases/tag/v3.3.0
[v3.2.0]: https://github.com/RoleModel/actions/releases/tag/v3.2.0
[v3.1.0]: https://github.com/RoleModel/actions/releases/tag/v3.1.0
[v3.0.0]: https://github.com/RoleModel/actions/releases/tag/v3.0.0
[v2.0.0]: https://github.com/RoleModel/actions/releases/tag/v2.0.0
[v1.0.0]: https://github.com/RoleModel/actions/releases/tag/v1.0.0
