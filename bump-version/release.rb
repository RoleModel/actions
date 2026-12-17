module Release
  FORMAT = /\A(?<version>\d+\.\d+\.\d+)(?:\.(?<label>[a-z]+)\.?(?<number>\d*))?\z/

  def self.parse(string)
    parts = string.match(FORMAT) or
      raise ArgumentError, "Can't bump #{string}: expected MAJOR.MINOR.PATCH[.PRERELEASE]. Pass --version instead."
    version = Version.new(*parts[:version].split('.').map(&:to_i))
    parts[:label] ? Pre.new(version:, label: parts[:label], number: parts[:number].to_i) : version
  end

  Version = Data.define(:major, :minor, :patch) do
    def next(bump, pre: nil)
      bumped = case bump
               when :major then with(major: major + 1, minor: 0, patch: 0)
               when :minor then with(minor: minor + 1, patch: 0)
               when :patch then with(patch: patch + 1)
               end
      pre ? Pre.new(version: bumped, label: pre, number: 1) : bumped
    end

    def kind = patch.nonzero? ? :patch : minor.nonzero? ? :minor : :major
    def to_s = [major, minor, patch].join('.')
  end

  Pre = Data.define(:version, :label, :number) do
    def next(bump, pre: nil)
      raise ArgumentError, "#{self} leads up to a #{version.kind} release, so the bump must be #{version.kind}" unless bump == version.kind
      return version unless pre
      raise ArgumentError, "#{pre} would come before #{label}" if pre < label

      with(label: pre, number: pre == label ? number + 1 : 1)
    end

    def to_s = "#{version}.#{label}.#{number}"
  end
end
