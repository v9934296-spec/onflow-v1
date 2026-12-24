import AVFoundation
import Vision

// Inspect only the two paused event frames. No images or landmarks leave the device.
func ghostLandmarks(_ uri: String, _ seconds: Double) throws -> [String: Double] {
  guard seconds.isFinite, seconds >= 0, seconds < 30,
        let url = URL(string: uri), url.isFileURL,
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
        url.resolvingSymlinksInPath().deletingLastPathComponent().standardizedFileURL.path ==
          docs.appendingPathComponent("onflow/queued-clips").resolvingSymlinksInPath().standardizedFileURL.path
  else { return [:] }

  let reader = AVAssetImageGenerator(asset: AVURLAsset(url: url))
  reader.appliesPreferredTrackTransform = true
  reader.maximumSize = CGSize(width: 960, height: 960)
  reader.requestedTimeToleranceBefore = CMTime(seconds: 0.045, preferredTimescale: 600)
  reader.requestedTimeToleranceAfter = reader.requestedTimeToleranceBefore
  var actual = CMTime.invalid
  let image = try reader.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: &actual)
  guard abs(actual.seconds - seconds) < 0.05 else { return [:] }
  let request = VNDetectHumanBodyPoseRequest()
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  guard let people = request.results, people.count == 1, let person = people.first else { return [:] }
  let neck = try person.recognizedPoint(.neck)
  let root = try person.recognizedPoint(.root)
  guard min(neck.confidence, root.confidence) >= 0.7 else { return [:] }
  return ["aspect": Double(image.width) / Double(image.height),
          "neckX": Double(neck.location.x), "neckY": Double(neck.location.y),
          "rootX": Double(root.location.x), "rootY": Double(root.location.y)]
}
