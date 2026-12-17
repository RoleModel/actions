require 'json'

module VersionFile
  def self.for(path) = File.basename(path) == 'package.json' ? PackageJson.new(path) : RubyConstant.new(path)

  class RubyConstant
    VERSION_ASSIGNMENT = /(?<assignment>\bVERSION\s*=\s*)(?<quote>["'])(?<version>[^"']+)\k<quote>/

    def initialize(path) = @path = path
    def version = File.read(@path)[VERSION_ASSIGNMENT, :version]

    def write(version)
      File.write @path, File.read(@path).sub(VERSION_ASSIGNMENT, "\\k<assignment>\\k<quote>#{version}\\k<quote>")
    end
  end

  class PackageJson
    def initialize(path) = @path = path
    def version = JSON.parse(File.read(@path))['version']

    def write(version)
      system 'npm', 'version', version, '--no-git-tag-version', '--ignore-scripts',
             chdir: File.dirname(@path), out: File::NULL, exception: true
    end
  end
end
