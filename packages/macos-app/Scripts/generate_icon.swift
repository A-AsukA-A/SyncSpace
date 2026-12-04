import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// Generates an Apple-styled 1024x1024 iconset for SyncSpace and compiles it into AppIcon.icns.
// Pure CoreGraphics + ImageIO — zero AppKit deprecations, works identically in headless builds.
// Usage: swift generate_icon.swift <output.icns>

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: swift generate_icon.swift <output.icns>\n", stderr)
    exit(1)
}

let outputIcnsPath = CommandLine.arguments[1]
let fm = FileManager.default
let tempDir = fm.temporaryDirectory.appendingPathComponent("SyncSpaceIcon-\(UUID().uuidString)")
let iconsetDir = tempDir.appendingPathComponent("AppIcon.iconset")

try fm.createDirectory(at: iconsetDir, withIntermediateDirectories: true)
defer { try? fm.removeItem(at: tempDir) }

let colorSpace = CGColorSpaceCreateDeviceRGB()

func rgba(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) -> CGColor {
    CGColor(colorSpace: colorSpace, components: [r, g, b, a])!
}

func renderIconImage(pixelSize: Int) -> CGImage {
    let s = CGFloat(pixelSize)
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
    guard let ctx = CGContext(
        data: nil,
        width: pixelSize,
        height: pixelSize,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: bitmapInfo
    ) else {
        fatalError("Unable to create CGContext for icon size \(pixelSize)")
    }

    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    ctx.interpolationQuality = .high
    ctx.clear(CGRect(x: 0, y: 0, width: s, height: s))

    // Apple macOS icon grid: ~80.5% rounded-square card centered with ambient shadow room
    let inset = s * 0.098
    let cardRect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let cornerRadius = cardRect.width * 0.2237
    let squircle = CGPath(roundedRect: cardRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    // 1. Soft macOS elevation drop shadow
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.018),
        blur: s * 0.042,
        color: rgba(0.06, 0.07, 0.10, 0.22)
    )
    ctx.addPath(squircle)
    ctx.setFillColor(rgba(1, 1, 1, 1))
    ctx.fillPath()
    ctx.restoreGState()

    // 2. Clip inside squircle for porcelain pure-white canvas surface
    ctx.saveGState()
    ctx.addPath(squircle)
    ctx.clip()

    if let bgGradient = CGGradient(
        colorsSpace: colorSpace,
        colors: [rgba(1.0, 1.0, 1.0, 1.0), rgba(0.972, 0.978, 0.992, 1.0)] as CFArray,
        locations: [0.0, 1.0]
    ) {
        ctx.drawLinearGradient(
            bgGradient,
            start: CGPoint(x: cardRect.midX, y: cardRect.maxY),
            end: CGPoint(x: cardRect.midX, y: cardRect.minY),
            options: []
        )
    }

    // 3. Whisper prismatic aurora ambient tint
    let center = CGPoint(x: cardRect.midX, y: cardRect.midY)
    let haloSpecs: [(dx: CGFloat, dy: CGFloat, r: CGFloat, color: CGColor, clear: CGColor)] = [
        (-0.14,  0.14, 0.36, rgba(0.00, 0.48, 1.00, 0.16), rgba(0.00, 0.48, 1.00, 0)),
        ( 0.16,  0.12, 0.34, rgba(0.69, 0.32, 0.87, 0.16), rgba(0.69, 0.32, 0.87, 0)),
        ( 0.14, -0.14, 0.32, rgba(1.00, 0.18, 0.33, 0.13), rgba(1.00, 0.18, 0.33, 0)),
        (-0.12, -0.15, 0.32, rgba(0.06, 0.73, 0.51, 0.12), rgba(0.06, 0.73, 0.51, 0)),
    ]
    for spec in haloSpecs {
        let p = CGPoint(x: center.x + cardRect.width * spec.dx, y: center.y + cardRect.height * spec.dy)
        let rad = cardRect.width * spec.r
        if let glow = CGGradient(
            colorsSpace: colorSpace,
            colors: [spec.color, spec.clear] as CFArray,
            locations: [0.0, 1.0]
        ) {
            ctx.drawRadialGradient(glow, startCenter: p, startRadius: 0, endCenter: p, endRadius: rad, options: [])
        }
    }

    // 4. Whisper-soft micro-dot spatial grid (visible at >= 64px)
    if pixelSize >= 64 {
        let step = cardRect.width / 10.0
        let dotRadius = max(1.0, s * 0.0045)
        ctx.setFillColor(rgba(0.11, 0.11, 0.13, 0.065))
        var gx = cardRect.minX + step
        while gx < cardRect.maxX - step * 0.4 {
            var gy = cardRect.minY + step
            while gy < cardRect.maxY - step * 0.4 {
                ctx.fillEllipse(in: CGRect(x: gx - dotRadius, y: gy - dotRadius, width: dotRadius * 2, height: dotRadius * 2))
                gy += step
            }
            gx += step
        }
    }

    // 5. Minimalist floating spatial board card behind the prismatic orb
    let backCard = CGRect(
        x: cardRect.minX + cardRect.width * 0.15,
        y: cardRect.minY + cardRect.height * 0.21,
        width: cardRect.width * 0.46,
        height: cardRect.height * 0.35
    )
    let backPath = CGPath(roundedRect: backCard, cornerWidth: s * 0.045, cornerHeight: s * 0.045, transform: nil)
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.008),
        blur: s * 0.025,
        color: rgba(0.06, 0.09, 0.16, 0.09)
    )
    ctx.addPath(backPath)
    ctx.setFillColor(rgba(1.0, 1.0, 1.0, 0.92))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.addPath(backPath)
    ctx.setStrokeColor(rgba(0.11, 0.11, 0.13, 0.09))
    ctx.setLineWidth(max(1.0, s * 0.005))
    ctx.strokePath()

    // Crisp minimal content bars inside card
    let lineH = max(1.5, s * 0.018)
    let lineX = backCard.minX + backCard.width * 0.15

    ctx.setFillColor(rgba(0.00, 0.48, 1.00, 0.56))
    ctx.addPath(CGPath(
        roundedRect: CGRect(x: lineX, y: backCard.maxY - backCard.height * 0.30, width: backCard.width * 0.42, height: lineH),
        cornerWidth: lineH / 2,
        cornerHeight: lineH / 2,
        transform: nil
    ))
    ctx.fillPath()

    ctx.setFillColor(rgba(0.11, 0.11, 0.13, 0.15))
    ctx.addPath(CGPath(
        roundedRect: CGRect(x: lineX, y: backCard.maxY - backCard.height * 0.54, width: backCard.width * 0.66, height: lineH * 0.85),
        cornerWidth: lineH / 2,
        cornerHeight: lineH / 2,
        transform: nil
    ))
    ctx.fillPath()

    ctx.addPath(CGPath(
        roundedRect: CGRect(x: lineX, y: backCard.maxY - backCard.height * 0.74, width: backCard.width * 0.50, height: lineH * 0.85),
        cornerWidth: lineH / 2,
        cornerHeight: lineH / 2,
        transform: nil
    ))
    ctx.fillPath()

    // 6. Sculptural Prismatic AI Orb (upper-right overlapping the spatial card)
    let orbRadius = cardRect.width * 0.23
    let orbCenter = CGPoint(x: center.x + cardRect.width * 0.12, y: center.y + cardRect.height * 0.09)
    let orbRect = CGRect(
        x: orbCenter.x - orbRadius,
        y: orbCenter.y - orbRadius,
        width: orbRadius * 2,
        height: orbRadius * 2
    )

    // Orb chromatic glow shadow
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.015),
        blur: s * 0.055,
        color: rgba(0.35, 0.34, 0.84, 0.40)
    )
    ctx.setFillColor(rgba(1, 1, 1, 1))
    ctx.fillEllipse(in: orbRect)
    ctx.restoreGState()

    // Clip to orb circle & fill rich prismatic spectrum
    ctx.saveGState()
    ctx.addEllipse(in: orbRect)
    ctx.clip()

    if let prism = CGGradient(
        colorsSpace: colorSpace,
        colors: [
            rgba(0.00, 0.48, 1.00, 1.0),
            rgba(0.35, 0.34, 0.84, 1.0),
            rgba(0.69, 0.32, 0.87, 1.0),
            rgba(1.00, 0.18, 0.33, 1.0),
            rgba(1.00, 0.58, 0.00, 1.0),
        ] as CFArray,
        locations: [0.0, 0.26, 0.54, 0.80, 1.0]
    ) {
        ctx.drawLinearGradient(
            prism,
            start: CGPoint(x: orbRect.minX, y: orbRect.maxY),
            end: CGPoint(x: orbRect.maxX, y: orbRect.minY),
            options: []
        )
    }

    // Specular glass highlight on top-left of orb
    let specCenter = CGPoint(x: orbCenter.x - orbRadius * 0.32, y: orbCenter.y + orbRadius * 0.34)
    if let spec = CGGradient(
        colorsSpace: colorSpace,
        colors: [rgba(1, 1, 1, 0.72), rgba(1, 1, 1, 0.0)] as CFArray,
        locations: [0.0, 1.0]
    ) {
        ctx.drawRadialGradient(
            spec,
            startCenter: specCenter,
            startRadius: 0,
            endCenter: specCenter,
            endRadius: orbRadius * 0.85,
            options: []
        )
    }
    ctx.restoreGState()

    // Crisp 4-point white AI sparkle inside the prismatic orb
    let sparkR = orbRadius * 0.48
    let sparkInner = sparkR * 0.23
    let spark = CGMutablePath()
    spark.move(to: CGPoint(x: orbCenter.x, y: orbCenter.y + sparkR))
    spark.addQuadCurve(
        to: CGPoint(x: orbCenter.x + sparkR, y: orbCenter.y),
        control: CGPoint(x: orbCenter.x + sparkInner, y: orbCenter.y + sparkInner)
    )
    spark.addQuadCurve(
        to: CGPoint(x: orbCenter.x, y: orbCenter.y - sparkR),
        control: CGPoint(x: orbCenter.x + sparkInner, y: orbCenter.y - sparkInner)
    )
    spark.addQuadCurve(
        to: CGPoint(x: orbCenter.x - sparkR, y: orbCenter.y),
        control: CGPoint(x: orbCenter.x - sparkInner, y: orbCenter.y - sparkInner)
    )
    spark.addQuadCurve(
        to: CGPoint(x: orbCenter.x, y: orbCenter.y + sparkR),
        control: CGPoint(x: orbCenter.x - sparkInner, y: orbCenter.y + sparkInner)
    )
    spark.closeSubpath()

    ctx.setFillColor(rgba(1, 1, 1, 0.96))
    ctx.addPath(spark)
    ctx.fillPath()

    // Delicate hairline border inside squircle
    ctx.addPath(squircle)
    ctx.setStrokeColor(rgba(0.10, 0.10, 0.12, 0.09))
    ctx.setLineWidth(max(1.0, s * 0.006))
    ctx.strokePath()

    ctx.restoreGState()

    guard let cgImage = ctx.makeImage() else {
        fatalError("Unable to finalize CGImage for size \(pixelSize)")
    }
    return cgImage
}

func savePNG(_ image: CGImage, to url: URL) throws {
    guard let dest = CGImageDestinationCreateWithURL(
        url as CFURL,
        UTType.png.identifier as CFString,
        1,
        nil
    ) else {
        throw NSError(domain: "SyncSpaceIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create PNG destination"])
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        throw NSError(domain: "SyncSpaceIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to finalize PNG"])
    }
}

let specs: [(name: String, px: Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for spec in specs {
    let cgImage = renderIconImage(pixelSize: spec.px)
    try savePNG(cgImage, to: iconsetDir.appendingPathComponent(spec.name))
}

let outputURL = URL(fileURLWithPath: outputIcnsPath)
try fm.createDirectory(at: outputURL.deletingLastPathComponent(), withIntermediateDirectories: true)

let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["-c", "icns", iconsetDir.path, "-o", outputURL.path]
try iconutil.run()
iconutil.waitUntilExit()

if iconutil.terminationStatus != 0 {
    fputs("iconutil failed with exit status \(iconutil.terminationStatus)\n", stderr)
    exit(iconutil.terminationStatus)
}
