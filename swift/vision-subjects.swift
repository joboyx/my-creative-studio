// Finds the subjects of a video with Apple Vision, for `mycs run video.reframe` on macOS.
//
// mycs compiles it on demand with `swiftc -O` into the studio home cache (never committed as a
// binary) and runs:
//
//     mycs-vision-subjects <video> [--fps 4]
//
// It decodes the video with AVFoundation (VideoToolbox, the hardware decoder), samples it at
// --fps, and runs three Vision requests per sample on the Neural Engine and GPU: face rectangles,
// human rectangles (people) and attention-based saliency (the most eye-catching area, so a frame
// with no face or person still has a subject), as `python/subjects.py` does with OpenCV.
//
// Protocol: one JSON object per line on stdout.
//   {"type":"video","width":W,"height":H,"fps":F,"duration_s":D}   first
//   {"type":"sample","t":T,"subjects":[{"kind","x","y","w","h","score"}]}   one per sample
//   {"type":"done","samples":N}   last
// Boxes are in source pixels, origin top left; kind is face, person or salient. An error is one
// line on stderr and exit 1; a bad command line is exit 2.

import AVFoundation
import CoreMedia
import Foundation
import Vision

func fail(_ message: String, code: Int32 = 1) -> Never {
  FileHandle.standardError.write(Data("vision-subjects: \(message)\n".utf8))
  exit(code)
}

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  else { fail("cannot encode a JSON line") }
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

func round3(_ value: Double) -> Double { (value * 1000).rounded() / 1000 }

var arguments = Array(CommandLine.arguments.dropFirst())
var rate = 4.0
if let index = arguments.firstIndex(of: "--fps") {
  guard index + 1 < arguments.count, let value = Double(arguments[index + 1]), value > 0 else {
    fail("--fps needs a number above 0", code: 2)
  }
  rate = value
  arguments.removeSubrange(index...(index + 1))
}
guard arguments.count == 1 else { fail("usage: mycs-vision-subjects <video> [--fps 4]", code: 2) }

let asset = AVURLAsset(url: URL(fileURLWithPath: arguments[0]))
guard let track = try await asset.loadTracks(withMediaType: .video).first else {
  fail("\(arguments[0]) has no video track")
}
let size = try await track.load(.naturalSize)
let nominal = Double(try await track.load(.nominalFrameRate))
let fps = nominal > 0 ? nominal : 30
let duration = try await asset.load(.duration).seconds
let width = Double(size.width)
let height = Double(size.height)

let reader = try AVAssetReader(asset: asset)
let output = AVAssetReaderTrackOutput(
  track: track,
  outputSettings: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
  ])
output.alwaysCopiesSampleData = false
reader.add(output)
guard reader.startReading() else {
  fail("cannot read \(arguments[0]): \(reader.error?.localizedDescription ?? "unknown error")")
}

emit([
  "type": "video", "width": Int(width), "height": Int(height), "fps": round3(fps),
  "duration_s": round3(duration),
])

// Vision boxes are normalized with the origin at the bottom left.
func box(_ rect: CGRect, _ kind: String, _ score: Double) -> [String: Any] {
  [
    "kind": kind,
    "x": Int((rect.minX * width).rounded()),
    "y": Int(((1 - rect.maxY) * height).rounded()),
    "w": Int((rect.width * width).rounded()),
    "h": Int((rect.height * height).rounded()),
    "score": round3(score),
  ]
}

let step = max(1, Int((fps / rate).rounded()))
var index = 0
var samples = 0
while let sample = output.copyNextSampleBuffer() {
  defer { index += 1 }
  guard index % step == 0, let pixels = CMSampleBufferGetImageBuffer(sample) else { continue }
  let faces = VNDetectFaceRectanglesRequest()
  let people = VNDetectHumanRectanglesRequest()
  people.upperBodyOnly = false
  let saliency = VNGenerateAttentionBasedSaliencyImageRequest()
  let handler = VNImageRequestHandler(cvPixelBuffer: pixels, options: [:])
  try handler.perform([faces, people, saliency])
  var found: [[String: Any]] = []
  for face in faces.results ?? [] {
    found.append(box(face.boundingBox, "face", Double(face.confidence)))
  }
  for person in people.results ?? [] where person.confidence > 0.5 {
    found.append(box(person.boundingBox, "person", Double(person.confidence)))
  }
  if let salient = saliency.results?.first?.salientObjects?.max(by: {
    $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height
  }) {
    // The largest salient area, capped at half the frame each way around its centre (as the
    // OpenCV finder does), with its share of the frame as the score.
    let rect = salient.boundingBox
    let capped = CGRect(
      x: rect.midX - min(rect.width, 0.5) / 2, y: rect.midY - min(rect.height, 0.5) / 2,
      width: min(rect.width, 0.5), height: min(rect.height, 0.5))
    found.append(box(capped, "salient", Double(rect.width * rect.height)))
  }
  emit(["type": "sample", "t": round3(Double(index) / fps), "subjects": found])
  samples += 1
}
if reader.status == .failed {
  fail("decoding stopped: \(reader.error?.localizedDescription ?? "unknown error")")
}
emit(["type": "done", "samples": samples])
