import CoreGraphics
import Foundation
import ImageIO
import Vision

/**
 * Reads the text of an image with the system's own recogniser (Vision, the
 * one behind Live Text): on the device, free, without a model to download,
 * and far more accurate on comic lettering than the one of the web version.
 */
enum TextReader {
    enum Failure: Error {
        case unreadableImage
        case unknownLanguage
    }

    /// Boxes in pixels of the image, from its top left corner: [x0, y0, x1, y1].
    struct Word {
        let text: String
        let box: [Double]
    }

    struct Line {
        let text: String
        /// 0 to 1, as Vision gives it (in practice 0.3, 0.5 or 1).
        let confidence: Double
        let box: [Double]
        /// Height of the line itself (its box is higher when it is tilted).
        let height: Double
        /// Tilt in degrees, clockwise.
        let angle: Double
        let words: [Word]
    }

    /// Asked when no language is: the system tells them apart.
    private static let everyLanguage = ["ko", "ja", "zh-Hans", "zh-Hant", "en", "fr", "es", "pt", "it", "de", "ru"]

    /// Languages Vision reads on this system, among those asked ("fr" finds "fr-FR").
    static func known(_ wanted: [String]) -> [String] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        guard let all = try? request.supportedRecognitionLanguages() else { return [] }
        return wanted.compactMap { code in
            all.first { $0.caseInsensitiveCompare(code) == .orderedSame }
                ?? all.first { $0.lowercased().hasPrefix(code.lowercased() + "-") }
        }
    }

    /// The lines of the image, in reading order. Without `languages`, the system finds which one it is.
    static func read(_ data: Data, languages: [String]) throws -> [Line] {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw Failure.unreadableImage }
        let known = known(languages.isEmpty ? everyLanguage : languages)
        guard !known.isEmpty else { throw Failure.unknownLanguage }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = known
        if languages.isEmpty, #available(iOS 16.0, macOS 13.0, *) { request.automaticallyDetectsLanguage = true }
        request.usesLanguageCorrection = true
        // Small lettering on a tall page: lines down to 8 pixels.
        request.minimumTextHeight = Float(min(1.0 / 32, 8 / Double(max(1, image.height))))
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        let w = Double(image.width)
        let h = Double(image.height)
        return (request.results ?? []).compactMap { line($0, width: w, height: h) }
    }

    private static func line(_ found: VNRecognizedTextObservation, width w: Double, height h: Double) -> Line? {
        guard let best = found.topCandidates(1).first else { return nil }
        let text = best.string
        var words: [Word] = []
        var at = text.startIndex
        while at < text.endIndex {
            guard let start = text[at...].firstIndex(where: { !$0.isWhitespace }) else { break }
            let end = text[start...].firstIndex(where: \.isWhitespace) ?? text.endIndex
            if let box = try? best.boundingBox(for: start..<end) {
                words.append(Word(text: String(text[start..<end]), box: pixels(box, w, h)))
            }
            at = end
        }
        // Vision's origin is the bottom left corner.
        let dx = Double(found.bottomRight.x - found.bottomLeft.x) * w
        let dy = Double(found.bottomLeft.y - found.bottomRight.y) * h
        let side = hypot(Double(found.topLeft.x - found.bottomLeft.x) * w, Double(found.topLeft.y - found.bottomLeft.y) * h)
        return Line(
            text: text,
            confidence: Double(best.confidence),
            box: pixels(found, w, h),
            height: (side * 10).rounded() / 10,
            angle: atan2(dy, dx) * 180 / .pi,
            words: words
        )
    }

    private static func pixels(_ r: VNRectangleObservation, _ w: Double, _ h: Double) -> [Double] {
        let xs = [r.topLeft.x, r.topRight.x, r.bottomLeft.x, r.bottomRight.x].map { Double($0) * w }
        let ys = [r.topLeft.y, r.topRight.y, r.bottomLeft.y, r.bottomRight.y].map { (1 - Double($0)) * h }
        return [xs.min()!, ys.min()!, xs.max()!, ys.max()!].map { ($0 * 10).rounded() / 10 }
    }
}
