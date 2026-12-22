// Synthesizes the spike's media with AVFoundation: a moving bar (H.264) and a quiet 440 Hz tone (AAC), each
// as fragmented MP4 (an init segment and ~2 s segments), plus the MPD timing the page builds its manifest from.
// Usage: swift make-media.swift <out-dir> [seconds]
import AVFoundation
import UniformTypeIdentifiers

let out = URL(fileURLWithPath: CommandLine.arguments[1])
let seconds = CommandLine.arguments.count > 2 ? Int(CommandLine.arguments[2])! : 240
let (width, height, fps, rate) = (640, 360, 30, 48_000)

final class Sink: NSObject, AVAssetWriterDelegate {
	let name: String
	var index = 0
	var timeline: [[String: Double]] = []
	init(_ name: String) { self.name = name }

	func assetWriter(
		_ writer: AVAssetWriter, didOutputSegmentData data: Data,
		segmentType: AVAssetSegmentType, segmentReport: AVAssetSegmentReport?
	) {
		if segmentType == .initialization {
			try! data.write(to: out.appendingPathComponent("\(name)-init.mp4"))
			return
		}
		index += 1
		try! data.write(to: out.appendingPathComponent("\(name)-\(index).m4s"))
		let track = segmentReport!.trackReports[0]
		timeline.append([
			"start": track.earliestPresentationTimeStamp.seconds, "duration": track.duration.seconds,
		])
	}
}

func write(_ name: String, _ input: AVAssetWriterInput, next: @escaping (Int) -> Bool) -> Sink {
	let sink = Sink(name)
	let writer = AVAssetWriter(contentType: .mpeg4Movie)
	writer.outputFileTypeProfile = .mpeg4AppleHLS
	writer.preferredOutputSegmentInterval = CMTime(seconds: 2, preferredTimescale: 1)
	writer.initialSegmentStartTime = .zero
	writer.delegate = sink
	writer.add(input)
	precondition(writer.startWriting(), "\(String(describing: writer.error))")
	writer.startSession(atSourceTime: .zero)
	var step = 0
	while true {
		while !input.isReadyForMoreMediaData { usleep(500) }
		if !next(step) { break }
		step += 1
	}
	input.markAsFinished()
	let done = DispatchSemaphore(value: 0)
	writer.finishWriting { done.signal() }
	done.wait()
	precondition(writer.status == .completed, "\(String(describing: writer.error))")
	return sink
}

try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
	AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
	AVVideoCompressionPropertiesKey: [
		AVVideoAverageBitRateKey: 400_000, AVVideoMaxKeyFrameIntervalKey: fps * 2,
		AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel, AVVideoAllowFrameReorderingKey: false,
	],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: videoInput, sourcePixelBufferAttributes: [
	kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
	kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
])
let video = write("video", videoInput) { frame in
	if frame >= seconds * fps { return false }
	var buffer: CVPixelBuffer?
	CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
	CVPixelBufferLockBaseAddress(buffer!, [])
	let base = CVPixelBufferGetBaseAddress(buffer!)!
	let stride = CVPixelBufferGetBytesPerRow(buffer!)
	memset(base, 0x30, stride * height)
	// One sweep per second, so a frozen picture shows.
	let x = (frame % fps) * (width - 40) / fps
	for row in 0..<height { memset(base + row * stride + x * 4, 0xE0, 160) }
	CVPixelBufferUnlockBaseAddress(buffer!, [])
	return adaptor.append(buffer!, withPresentationTime: CMTime(value: Int64(frame), timescale: Int32(fps)))
}

let audioInput = AVAssetWriterInput(mediaType: .audio, outputSettings: [
	AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64_000,
])
let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(rate), channels: 1, interleaved: true)!
let chunk = 1024
let audio = write("audio", audioInput) { step in
	if step * chunk >= seconds * rate { return false }
	let size = chunk * 2
	var block: CMBlockBuffer?
	CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: size, blockAllocator: nil,
		customBlockSource: nil, offsetToData: 0, dataLength: size, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
	let samples = (0..<chunk).map { Int16(200 * sin(2 * .pi * 440 * Double(step * chunk + $0) / Double(rate))) }
	samples.withUnsafeBytes { _ = CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: size) }
	var sample: CMSampleBuffer?
	CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format.formatDescription,
		sampleCount: chunk, presentationTimeStamp: CMTime(value: Int64(step * chunk), timescale: Int32(rate)), packetDescriptions: nil, sampleBufferOut: &sample)
	return audioInput.append(sample!)
}

let timing: [String: Any] = ["seconds": seconds, "video": video.timeline, "audio": audio.timeline]
try JSONSerialization.data(withJSONObject: timing).write(to: out.appendingPathComponent("timing.json"))
print("video \(video.index) segments, audio \(audio.index) segments")
