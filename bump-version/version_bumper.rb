#!/usr/bin/env ruby

require 'json'
require 'thor'
require_relative 'release'

class VersionBumper < Thor::Group
  VERSION_PATTERN = /(?<assignment>\bVERSION\s*=\s*)(?<quote>["'])(?<version>[^"']+)\k<quote>/

  argument :file_path_glob, type: :string, optional: true, default: 'lib/*/version.rb',
                            desc: 'File holding the official version constant. (package.json supported automatically)'

  class_exclusive do
    class_option :patch, type: :boolean, lazy_default: false, desc: 'Bump patch version instead of minor version'
    class_option :major, type: :boolean, lazy_default: false, desc: 'Bump major version instead of minor version'
    class_option :minor, type: :boolean, lazy_default: true, desc: 'Bump minor version (default behavior)'
    class_option :version, type: :string, desc: 'Bump to a specific version (overrides all other flags)'
  end
  class_option :pre, type: :string,
                     desc: 'Prerelease label (e.g. alpha): starts a prerelease of the bumped version, or continues the current one'
  class_exclusive :version, :pre

  def validate_new_version
    if options.version?
      return if options[:version].match?(/\A\d/) && Gem::Version.correct?(options[:version])

      raise Thor::Error, "#{options[:version].inspect} isn't an acceptable version format"
    end
    raise Thor::Error, "#{options[:pre].inspect} isn't a prerelease label like alpha" if options.pre? && !options[:pre].match?(/\A[a-z]+\z/)

    new_version_string
  end

  def bump_version
    file_paths.each { |path| package_json?(path) ? npm_version : bump_constant(path) }
  end

  def report_new_version
    say "Bumped version from #{current_version_string} to #{set_color(new_version_string, :yellow)}", :green
    return unless ENV['GITHUB_OUTPUT']

    File.write(ENV['GITHUB_OUTPUT'], "version=#{new_version_string}\nprevious-version=#{current_version_string}\n", mode: 'a')
  end

  private

  def new_version_string
    @new_version_string ||= options.version? ? options[:version] : Release.parse(current_version_string).next(bump_kind, pre: options[:pre]).to_s
  rescue ArgumentError => e
    raise Thor::Error, e.message
  end

  def bump_kind = %i[major patch].find { options[_1] } || :minor

  def current_version_string
    @current_version_string ||= file_paths.map { |path| version_in(path) }.compact.first or
      raise Thor::Error, "No VERSION constant or \"version\" key in #{file_paths}"
  end

  def version_in(path)
    return JSON.parse(File.read(path))['version'] if package_json?(path)

    File.read(path)[VERSION_PATTERN, :version]
  end

  def bump_constant(path)
    File.write path, File.read(path).sub(VERSION_PATTERN, "\\k<assignment>\\k<quote>#{new_version_string}\\k<quote>")
  end

  def npm_version
    system 'npm', 'version', new_version_string, '--no-git-tag-version', '--ignore-scripts', out: File::NULL, exception: true
  end

  def package_json?(path) = File.basename(path) == 'package.json'

  def file_paths
    @file_paths ||= Dir.glob([file_path_glob, 'package.json'])
  end

  class << self
    def exit_on_failure? = true
    def banner = 'version_bumper.rb [VERSION_FILE_GLOB] [--patch|--major|--version VERSION] [--pre LABEL]'
    def desc = 'Bump the VERSION constant and/or the version key in package.json'
  end
end

VersionBumper.start(ARGV) if __FILE__ == $PROGRAM_NAME
