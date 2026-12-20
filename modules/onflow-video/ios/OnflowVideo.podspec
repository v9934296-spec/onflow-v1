Pod::Spec.new do |s|
  s.name           = 'OnflowVideo'
  s.version        = '1.0.0'
  s.summary        = 'OnFlow video preparation'
  s.description    = 'Prepare H.264 skate videos for analysis'
  s.author         = 'OnFlow'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '15.1',
  }
  s.source         = { git: 'https://github.com/v9934296-spec/onflow-v1.git' }
  s.static_framework = true
  s.swift_version = '5.9'

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
