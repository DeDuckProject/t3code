Pod::Spec.new do |s|
  s.name = 'WristBridge'
  s.version = '0.1.0'
  s.summary = 'Watch Connectivity bridge for the unofficial Wrist experiment.'
  s.author = 'Wrist contributors'
  s.homepage = 'https://github.com/pingdotgg/t3code'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'WatchConnectivity'
  s.swift_version = '5.0'
end
