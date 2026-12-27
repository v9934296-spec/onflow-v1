import UIKit
import AVFoundation
import ExpoModulesCore

private enum PreparationFailure: Error {
  case invalidSource, unsupportedTracks, exportFailed
}

public final class OnflowVideoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OnflowVideo")
    // Small, in-memory contact sheet images only. Never read a library
    // original, fetch a URL or write another persistent media file.
    AsyncFunction("preview") { (uri: String) async throws -> String in
      let documents = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                                  appropriateFor: nil, create: false)
      let directory = documents.resolvingSymlinksInPath().appendingPathComponent("onflow/queued-clips")
      guard let source = URL(string: uri), source.isFileURL,
            source.standardizedFileURL.resolvingSymlinksInPath().deletingLastPathComponent().path == directory.path,
            ["mp4", "mov"].contains(source.pathExtension.lowercased()) else {
        throw PreparationFailure.invalidSource
      }
      let generator = AVAssetImageGenerator(asset: AVURLAsset(url: source))
      generator.appliesPreferredTrackTransform = true
      generator.maximumSize = CGSize(width: 320, height: 320)
      let frame = try generator.copyCGImage(at: .zero, actualTime: nil)
      guard let jpeg = UIImage(cgImage: frame).jpegData(compressionQuality: 0.75) else {
        throw PreparationFailure.exportFailed
      }
      return "data:image/jpeg;base64," + jpeg.base64EncodedString()
    }

    AsyncFunction("landmarks") { (uri: String, seconds: Double) async throws -> [String: Double] in
      try ghostLandmarks(uri, seconds)
    }
    AsyncFunction("prepare") { (uri: String, bitrate: Int) async throws -> [String: String] in
      guard let source = URL(string: uri), source.isFileURL,
            source.standardizedFileURL.resolvingSymlinksInPath().path.hasPrefix(URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path + "/"),
            [4_000_000, 6_000_000].contains(bitrate) else {
        throw PreparationFailure.invalidSource
      }
      let asset = AVURLAsset(url: source)
      let target = FileManager.default.temporaryDirectory
        .appendingPathComponent("onflow-" + UUID().uuidString + ".mp4")
      do {
        try await encode(asset, to: target, bitrate: bitrate)
        var result = ["uri": target.absoluteString]
        if let created = asset.creationDate?.dateValue, created <= Date() {
          result["capturedAt"] = ISO8601DateFormatter().string(from: created)
        }
        return result
      } catch {
        try? FileManager.default.removeItem(at: target)
        throw error
      }
    }
  }
}

// Only decoded video and audio enter the writer. Never copy metadata tracks,
// file-level metadata (including GPS), or source URLs into the upload.
private func encode(_ asset: AVURLAsset, to target: URL, bitrate: Int) async throws {
  guard let video = asset.tracks(withMediaType: .video).first,
        asset.duration.seconds > 0, asset.duration.seconds <= 30 else {
    throw PreparationFailure.invalidSource
  }
  let size = video.naturalSize
  guard size.width > 0, size.height > 0 else { throw PreparationFailure.invalidSource }
  let scale = min(1, 1080 / max(size.width, size.height))
  let width = max(2, Int(size.width * scale) / 2 * 2)
  let height = max(2, Int(size.height * scale) / 2 * 2)
  let reader = try AVAssetReader(asset: asset)
  let writer = try AVAssetWriter(outputURL: target, fileType: .mp4)
  writer.metadata = []
  writer.shouldOptimizeForNetworkUse = true
  let videoSource = AVAssetReaderTrackOutput(track: video, outputSettings: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  ])
  let videoSink = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: width, AVVideoHeightKey: height,
    AVVideoScalingModeKey: AVVideoScalingModeResizeAspect,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitrate]
  ])
  var transform = video.preferredTransform
  transform.tx *= scale
  transform.ty *= scale
  videoSink.transform = transform
  var pairs = [(videoSource, videoSink)]
  if let audio = asset.tracks(withMediaType: .audio).first {
    let source = AVAssetReaderTrackOutput(track: audio, outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM
    ])
    let sink = AVAssetWriterInput(mediaType: .audio, outputSettings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100,
      AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 128000
    ])
    pairs.append((source, sink))
  }
  for (source, sink) in pairs {
    guard reader.canAdd(source), writer.canAdd(sink) else { throw PreparationFailure.unsupportedTracks }
    reader.add(source)
    writer.add(sink)
  }
  guard reader.startReading(), writer.startWriting() else { throw PreparationFailure.exportFailed }
  writer.startSession(atSourceTime: .zero)
  // Interleave audio and video without blocking the main thread. Keep original
  // timestamps. Above 60 fps discard extras rather than synthesizing frames.
  var lastFrame = -Double.infinity
  var lastProgress = ProcessInfo.processInfo.systemUptime
  do {
    while !pairs.isEmpty {
      guard reader.status != .failed, writer.status == .writing,
            ProcessInfo.processInfo.systemUptime - lastProgress < 30 else {
        throw PreparationFailure.exportFailed
      }
      var progressed = false
      for index in pairs.indices.reversed() {
        let (source, sink) = pairs[index]
        if !sink.isReadyForMoreMediaData { continue }
        progressed = true
        guard let sample = source.copyNextSampleBuffer() else {
          sink.markAsFinished()
          pairs.remove(at: index)
          continue
        }
        if sink === videoSink {
          let pts = CMSampleBufferGetPresentationTimeStamp(sample).seconds
          if video.nominalFrameRate > 60 && pts - lastFrame < 1.0 / 60.0 - 0.00001 { continue }
          lastFrame = pts
        }
        guard sink.append(sample) else { throw PreparationFailure.exportFailed }
      }
      if progressed { lastProgress = ProcessInfo.processInfo.systemUptime }
      else { try await Task.sleep(nanoseconds: 2_000_000) }
    }
    guard reader.status == .completed, lastFrame.isFinite else { throw PreparationFailure.exportFailed }
    await writer.finishWriting()
    guard writer.status == .completed else { throw PreparationFailure.exportFailed }
  } catch {
    reader.cancelReading()
    if writer.status == .writing { writer.cancelWriting() }
    throw error
  }
}
