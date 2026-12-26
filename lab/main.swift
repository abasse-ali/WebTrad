import Foundation

// One request a line: {"id":1,"image":"<base64>","languages":["en"]}; one answer a line.
while let line = readLine(strippingNewline: true) {
    autoreleasepool {
        guard let ask = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let id = ask["id"] as? Int,
              let data = Data(base64Encoded: ask["image"] as? String ?? "") else { return }
        var answer: [String: Any] = ["id": id]
        do {
            answer["lines"] = try TextReader.read(data, languages: ask["languages"] as? [String] ?? []).map { line -> [String: Any] in
                [
                    "text": line.text, "confidence": line.confidence, "box": line.box, "height": line.height, "angle": line.angle,
                    "words": line.words.map { ["text": $0.text, "box": $0.box] as [String: Any] },
                ]
            }
        } catch {
            answer["error"] = "\(error)"
        }
        if let out = try? JSONSerialization.data(withJSONObject: answer) {
            FileHandle.standardOutput.write(out + Data("\n".utf8))
        }
    }
}
