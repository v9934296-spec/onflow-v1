// Built and run only on the macOS test host. The simulator remains signed out.
import Foundation
import Vision

let image = URL(fileURLWithPath: CommandLine.arguments[1])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
try VNImageRequestHandler(url: image, options: [:]).perform([request])
let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string.lowercased() }
// The paragraph also mentions Apple. Require a separate line for the native button.
let button = lines.contains { line in
    let label = line.trimmingCharacters(in: .whitespaces)
    return label.hasSuffix("sign in with apple") && label.count < 25
}
let body = lines.joined(separator: " ").contains("footage")
guard button && body else {
    print("Waiting for sign-in content (button: \\(button), body: \\(body))")
    exit(1)
}
print("Found the native Apple sign-in label and the account privacy text.")
