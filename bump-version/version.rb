Version = Data.define(:major, :minor, :patch) do
  def self.parse(string)
    parts = string.match(/\A(?<release>\d+\.\d+\.\d+)(?:\.(?<label>[a-z]+)\.?(?<number>\d*))?\z/) or
      raise ArgumentError, "Can't bump #{string}: expected MAJOR.MINOR.PATCH[.PRERELEASE]. Pass --version instead."
    release = new(*parts[:release].split('.').map(&:to_i))
    parts[:label] ? Prerelease.new(release:, label: parts[:label], number: parts[:number].to_i) : release
  end

  def next(bump, pre: nil)
    bumped = case bump
             when :major then with(major: major + 1, minor: 0, patch: 0)
             when :minor then with(minor: minor + 1, patch: 0)
             when :patch then with(patch: patch + 1)
             end
    pre ? Prerelease.new(release: bumped, label: pre, number: 1) : bumped
  end

  def kind = patch.nonzero? ? :patch : minor.nonzero? ? :minor : :major
  def to_s = [major, minor, patch].join('.')
end

Prerelease = Data.define(:release, :label, :number) do
  def next(bump, pre: nil)
    raise ArgumentError, "#{self} leads up to a #{release.kind} release, so the bump must be #{release.kind}" unless bump == release.kind
    return release unless pre
    raise ArgumentError, "#{pre} would come before #{label}" if pre < label

    with(label: pre, number: pre == label ? number + 1 : 1)
  end

  def to_s = "#{release}.#{label}.#{number}"
end
