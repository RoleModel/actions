Prerelease = Data.define(:release, :label, :number) do
  def next(bump, pre: nil)
    raise ArgumentError, "#{self} leads up to a #{release.kind} release, so the bump must be #{release.kind}" unless bump == release.kind
    return release unless pre
    raise ArgumentError, "#{pre} would come before #{label}" if pre < label

    with(label: pre, number: pre == label ? number + 1 : 1)
  end

  def to_s = "#{release}.#{label}.#{number}"
end
