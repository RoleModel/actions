#!/usr/bin/env ruby

require 'thor'
require_relative 'release'
require_relative 'version_file'

class VersionBumper < Thor::Group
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
    files.each { _1.write(new_version_string) }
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
    @current_version_string ||= files.first&.version or
      raise Thor::Error, "No VERSION constant or \"version\" key in #{file_path_glob} or package.json"
  end

  def files
    @files ||= Dir.glob([file_path_glob, 'package.json']).uniq { File.expand_path(_1) }.map { VersionFile.for(_1) }.select(&:version)
  end

  class << self
    def exit_on_failure? = true
    def banner = 'version_bumper.rb [VERSION_FILE_GLOB] [--patch|--major|--version VERSION] [--pre LABEL]'
    def desc = 'Bump the VERSION constant and/or the version key in package.json'
  end
end

VersionBumper.start(ARGV) if __FILE__ == $PROGRAM_NAME
