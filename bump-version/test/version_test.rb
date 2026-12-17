require 'minitest/autorun'
require_relative '../version'

class VersionTest < Minitest::Test
  {
    ['1.4.2', :minor, nil] => '1.5.0',
    ['1.4.2', :patch, nil] => '1.4.3',
    ['1.4.2', :major, nil] => '2.0.0',
    ['0.21.0', :major, 'alpha'] => '1.0.0.alpha.1',
    ['1.0.0.alpha.1', :major, 'alpha'] => '1.0.0.alpha.2',
    ['1.0.0.alpha.2', :major, 'beta'] => '1.0.0.beta.1',
    ['1.0.0.rc.1', :major, nil] => '1.0.0',
    ['1.1.0.rc.1', :minor, nil] => '1.1.0',
    ['1.0.1.rc.1', :patch, 'rc'] => '1.0.1.rc.2',
    ['2.0.0.beta2', :major, 'beta'] => '2.0.0.beta.3'
  }.each do |(current, bump, pre), expected|
    define_method("test_#{current}_#{bump}_#{pre}") do
      assert_equal expected, Version.parse(current).next(bump, pre:).to_s
    end
  end

  def test_a_prerelease_only_moves_with_the_bump_that_started_it
    assert_raises(ArgumentError) { Version.parse('1.0.0.alpha.2').next(:minor) }
    assert_raises(ArgumentError) { Version.parse('1.1.0.alpha.2').next(:major, pre: 'alpha') }
  end

  def test_a_prerelease_label_never_goes_backwards
    assert_raises(ArgumentError) { Version.parse('1.0.0.beta.1').next(:major, pre: 'alpha') }
  end

  def test_only_parses_major_minor_patch_with_an_optional_prerelease
    assert_raises(ArgumentError) { Version.parse('2.0.0-beta.1') }
    assert_raises(ArgumentError) { Version.parse('2.0') }
  end
end
