import Cocoa
import OSLog
import WebKit

private let appLogger = Logger(subsystem: "com.syncspace.app", category: "lifecycle")

// MARK: - Configuration

private struct AppConfig: Sendable {
    let port: Int
    let host: String

    var baseURL: URL {
        URL(string: "http://\(host):\(port)")!
    }

    var healthURL: URL {
        URL(string: "http://\(host):\(port)/api/health")!
    }

    static func resolve() -> AppConfig {
        let env = ProcessInfo.processInfo.environment
        let envPort = (env["SYNCSPACE_PORT"] ?? env["CON_BOARD_PORT"])
            .flatMap { Int($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
            .flatMap { (1...65535).contains($0) ? $0 : nil }
        return AppConfig(port: envPort ?? 4321, host: "127.0.0.1")
    }
}

// MARK: - Thread-safe Output Ring Buffer for Child Daemon Logs

private final class LogRingBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var chunks: [String] = []
    private let maxLines: Int

    init(maxLines: Int = 40) {
        self.maxLines = maxLines
    }

    func append(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        lock.lock()
        defer { lock.unlock() }
        for line in trimmed.split(whereSeparator: \.isNewline) {
            chunks.append(String(line))
        }
        if chunks.count > maxLines {
            chunks.removeFirst(chunks.count - maxLines)
        }
    }

    func tail(limit: Int = 6) -> String {
        lock.lock()
        defer { lock.unlock() }
        return chunks.suffix(limit).joined(separator: "\n")
    }
}

// MARK: - Daemon Lifecycle Manager

private enum DaemonStartResult: Sendable {
    case attachedExternal
    case spawnedManaged
}

private enum DaemonError: LocalizedError {
    case nodeNotFound
    case serverEntryNotFound(searchedPaths: [String])
    case launchFailed(String)
    case exitedEarly(Int32, String)
    case healthTimeout

    var errorDescription: String? {
        switch self {
        case .nodeNotFound:
            return "未找到 Node.js 运行环境。请先安装 Node.js（>= 20）或设置 SYNCSPACE_NODE 环境变量。"
        case .serverEntryNotFound:
            return "本地画板核心组件未就绪，请重新安装或构建 SyncSpace。"
        case .launchFailed(let reason):
            return "无法启动本地 SyncSpace 服务：\(reason)"
        case .exitedEarly(let code, let logTail):
            if logTail.isEmpty {
                return "本地服务启动后意外退出（退出码 \(code)）。"
            }
            return "本地服务启动失败（退出码 \(code)）：\n\(logTail)"
        case .healthTimeout:
            return "本地服务响应超时，请检查端口占用或重试。"
        }
    }
}

@MainActor
private final class DaemonManager {
    private let config: AppConfig
    private let session: URLSession
    private var managedProcess: Process?
    private var stdoutPipe: Pipe?
    private var stderrPipe: Pipe?
    private var logBuffer = LogRingBuffer()

    var ownsRunningDaemon: Bool {
        managedProcess?.isRunning == true
    }

    init(config: AppConfig) {
        self.config = config
        let urlConfig = URLSessionConfiguration.ephemeral
        urlConfig.timeoutIntervalForRequest = 0.8
        urlConfig.timeoutIntervalForResource = 1.2
        urlConfig.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        self.session = URLSession(configuration: urlConfig)
    }

    func isHealthy() async -> Bool {
        var request = URLRequest(url: config.healthURL)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        request.timeoutInterval = 0.7
        do {
            let (_, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return false }
            return (200..<300).contains(http.statusCode)
        } catch {
            return false
        }
    }

    func ensureRunning() async throws -> DaemonStartResult {
        if await isHealthy() {
            appLogger.info("Connected to existing SyncSpace daemon on port \(self.config.port, privacy: .public)")
            return ownsRunningDaemon ? .spawnedManaged : .attachedExternal
        }

        // If a previously spawned process died, clean up its references before respawning.
        if let existing = managedProcess, !existing.isRunning {
            cleanupPipes()
            managedProcess = nil
        }

        guard let nodePath = Self.locateNodeBinary() else {
            throw DaemonError.nodeNotFound
        }

        let (repoRoot, cliPath, searched) = Self.locateServerCLI()
        guard let repoRoot, let cliPath else {
            throw DaemonError.serverEntryNotFound(searchedPaths: searched)
        }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: nodePath)
        process.arguments = [cliPath, "--port", "\(config.port)"]
        process.currentDirectoryURL = URL(fileURLWithPath: repoRoot)

        var env = ProcessInfo.processInfo.environment
        let nodeBinDir = URL(fileURLWithPath: nodePath).deletingLastPathComponent().path
        let existingPath = env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        if !existingPath.split(separator: ":").contains(Substring(nodeBinDir)) {
            env["PATH"] = "\(nodeBinDir):\(existingPath)"
        }
        process.environment = env

        let outPipe = Pipe()
        let errPipe = Pipe()
        let buffer = LogRingBuffer()
        logBuffer = buffer

        outPipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty, let str = String(data: data, encoding: .utf8) else { return }
            buffer.append(str)
        }
        errPipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty, let str = String(data: data, encoding: .utf8) else { return }
            buffer.append(str)
        }

        process.standardOutput = outPipe
        process.standardError = errPipe
        process.standardInput = FileHandle.nullDevice

        do {
            try process.run()
        } catch {
            outPipe.fileHandleForReading.readabilityHandler = nil
            errPipe.fileHandleForReading.readabilityHandler = nil
            throw DaemonError.launchFailed(error.localizedDescription)
        }

        managedProcess = process
        stdoutPipe = outPipe
        stderrPipe = errPipe
        appLogger.info("Spawned managed SyncSpace daemon pid=\(process.processIdentifier, privacy: .public) on port \(self.config.port, privacy: .public)")

        // Poll /api/health rapidly (~120ms cadence) until live (~300ms typical)
        let deadline = Date().addingTimeInterval(12.0)
        while Date() < deadline {
            if await isHealthy() {
                return .spawnedManaged
            }
            if !process.isRunning {
                let code = process.terminationStatus
                let tail = buffer.tail()
                cleanupPipes()
                managedProcess = nil
                // Another daemon might have raced and won the port; re-check health once.
                if await isHealthy() {
                    return .attachedExternal
                }
                throw DaemonError.exitedEarly(code, tail)
            }
            try? await Task.sleep(for: .milliseconds(120))
        }

        stopIfManaged()
        throw DaemonError.healthTimeout
    }

    func stopIfManaged() {
        guard let process = managedProcess else { return }
        cleanupPipes()
        managedProcess = nil

        guard process.isRunning else { return }
        let pid = process.processIdentifier
        appLogger.info("Terminating managed SyncSpace daemon pid=\(pid, privacy: .public)")
        process.terminate()

        let deadline = Date().addingTimeInterval(1.5)
        while process.isRunning && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        if process.isRunning {
            kill(pid, SIGKILL)
        }
    }

    private func cleanupPipes() {
        stdoutPipe?.fileHandleForReading.readabilityHandler = nil
        stderrPipe?.fileHandleForReading.readabilityHandler = nil
        stdoutPipe = nil
        stderrPipe = nil
    }

    // MARK: Path Resolution Helpers

    nonisolated private static func isExecutableFile(_ path: String) -> Bool {
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &isDir)
            && !isDir.boolValue
            && FileManager.default.isExecutableFile(atPath: path)
    }

    nonisolated private static func locateNodeBinary() -> String? {
        let env = ProcessInfo.processInfo.environment
        let home = NSHomeDirectory()

        var candidates: [String] = []
        if let explicit = env["SYNCSPACE_NODE"] ?? env["CON_BOARD_NODE"], !explicit.isEmpty {
            candidates.append(explicit)
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "\(home)/.volta/bin/node",
            "\(home)/.nvm/current/bin/node",
            "\(home)/.fnm/current/bin/node",
            "\(home)/.asdf/shims/node",
            "\(home)/.mise/shims/node",
            "/opt/local/bin/node",
            "/usr/bin/node",
        ])

        if let pathEnv = env["PATH"] {
            for dir in pathEnv.split(separator: ":") where !dir.isEmpty {
                candidates.append("\(dir)/node")
            }
        }

        for candidate in candidates where isExecutableFile(candidate) {
            return candidate
        }

        // Finder/Spotlight launches receive a minimal PATH; check nvm versions directory directly
        let nvmVersionsDir = "\(home)/.nvm/versions/node"
        if let entries = try? FileManager.default.contentsOfDirectory(atPath: nvmVersionsDir) {
            for version in entries.sorted().reversed() {
                let candidate = "\(nvmVersionsDir)/\(version)/bin/node"
                if isExecutableFile(candidate) {
                    return candidate
                }
            }
        }

        // Final fallback: ask login shell for node path
        let probe = Process()
        let pipe = Pipe()
        probe.executableURL = URL(fileURLWithPath: "/bin/zsh")
        probe.arguments = ["-lc", "command -v node"]
        probe.standardOutput = pipe
        probe.standardError = FileHandle.nullDevice
        probe.standardInput = FileHandle.nullDevice
        if (try? probe.run()) != nil {
            probe.waitUntilExit()
            if probe.terminationStatus == 0 {
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                if let resolved = String(data: data, encoding: .utf8)?
                    .trimmingCharacters(in: .whitespacesAndNewlines),
                   !resolved.isEmpty,
                   isExecutableFile(resolved) {
                    return resolved
                }
            }
        }

        return nil
    }

    nonisolated private static func locateServerCLI() -> (repoRoot: String?, cliPath: String?, searched: [String]) {
        let fm = FileManager.default
        let env = ProcessInfo.processInfo.environment
        var candidateRoots: [String] = []
        var seen = Set<String>()

        func addRoot(_ rawPath: String) {
            let normalized = URL(fileURLWithPath: rawPath).standardizedFileURL.path
            if seen.insert(normalized).inserted {
                candidateRoots.append(normalized)
            }
        }

        // 1. Explicit environment override
        if let envRoot = env["SYNCSPACE_ROOT"] ?? env["CON_BOARD_ROOT"], !envRoot.isEmpty {
            addRoot(envRoot)
        }

        // 2. Walk ancestors relative to the .app bundle (e.g. <repo>/packages/macos-app/dist/SyncSpace.app)
        var cursor = Bundle.main.bundleURL.standardizedFileURL
        for _ in 0..<7 {
            addRoot(cursor.path)
            let parent = cursor.deletingLastPathComponent()
            if parent.path == cursor.path { break }
            cursor = parent
        }

        // 3. Walk ancestors from current working directory
        var cwdCursor = URL(fileURLWithPath: fm.currentDirectoryPath).standardizedFileURL
        for _ in 0..<5 {
            addRoot(cwdCursor.path)
            let parent = cwdCursor.deletingLastPathComponent()
            if parent.path == cwdCursor.path { break }
            cwdCursor = parent
        }

        // 4. Build-time fallback baked into Info.plist (allows dragging SyncSpace.app to /Applications)
        if let plistRoot = (Bundle.main.object(forInfoDictionaryKey: "SyncSpaceRepoRoot") as? String)
            ?? (Bundle.main.object(forInfoDictionaryKey: "ConBoardRepoRoot") as? String),
           !plistRoot.isEmpty {
            addRoot(plistRoot)
        }

        var searchedCLIPaths: [String] = []
        for root in candidateRoots {
            let cliPath = URL(fileURLWithPath: root)
                .appendingPathComponent("packages/server/dist/cli.js")
                .path
            searchedCLIPaths.append(cliPath)
            if fm.fileExists(atPath: cliPath) {
                return (root, cliPath, searchedCLIPaths)
            }
        }

        return (nil, nil, searchedCLIPaths)
    }
}

// MARK: - Custom WKWebView with Native Trackpad Gesture Forwarding

@MainActor
private final class BoardWebView: WKWebView {
    static let pinchBridgeScriptSource = """
    (() => {
      if (window.__syncSpaceForwardPinch) return;
      document.documentElement.dataset.conNativeMac = 'true';
      window.__syncSpaceForwardPinch = function(deltaY, clientX, clientY) {
        const target =
          document.elementFromPoint(clientX, clientY) ||
          document.querySelector('.con-viewport') ||
          document.body ||
          document.documentElement;
        if (!target) return;
        const ev = new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          view: window,
          deltaMode: 0,
          deltaX: 0,
          deltaY: deltaY,
          clientX: clientX,
          clientY: clientY,
          ctrlKey: true
        });
        target.dispatchEvent(ev);
      };
    })();
    """

    override func magnify(with event: NSEvent) {
        // Keep allowsMagnification = false so WebKit never double-scales the document,
        // and forward native 120Hz trackpad pinch magnification directly to the web canvas
        // as a ctrlKey WheelEvent anchored at the exact pointer coordinates.
        let mag = Double(event.magnification)
        guard mag != 0 else { return }

        let local = convert(event.locationInWindow, from: nil)
        let clientX = Double(local.x)
        let clientY = Double(isFlipped ? local.y : (bounds.height - local.y))
        // Matches web canvas zoom curve exp(-deltaY * 0.006) ≈ 1 + magnification
        let deltaY = -mag * 166.67

        let js = String(
            format: "window.__syncSpaceForwardPinch && window.__syncSpaceForwardPinch(%.4f, %.2f, %.2f);",
            deltaY,
            clientX,
            clientY
        )
        evaluateJavaScript(js, completionHandler: nil)
    }

    override func smartMagnify(with event: NSEvent) {
        // Prevent WebKit's built-in smart-zoom from scaling the canvas viewport.
    }
}

// MARK: - Minimal Pure-White Launch & Recovery Overlay

@MainActor
private final class LaunchOverlayView: NSView {
    private let stack = NSStackView()
    private let indicator = NSProgressIndicator()
    private let statusLabel = NSTextField(labelWithString: "正在连接 SyncSpace 画板…")
    private let detailLabel = NSTextField(wrappingLabelWithString: "")
    private let retryButton = NSButton(title: "重新连接", target: nil, action: nil)

    var onRetry: (() -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor.white.cgColor

        indicator.style = .spinning
        indicator.controlSize = .regular
        indicator.isIndeterminate = true
        indicator.startAnimation(nil)

        statusLabel.font = NSFont.systemFont(ofSize: 14, weight: .medium)
        statusLabel.textColor = NSColor(calibratedRed: 0.114, green: 0.114, blue: 0.122, alpha: 1.0)
        statusLabel.alignment = .center

        detailLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        detailLabel.textColor = NSColor(calibratedRed: 0.431, green: 0.431, blue: 0.451, alpha: 1.0)
        detailLabel.alignment = .center
        detailLabel.maximumNumberOfLines = 6
        detailLabel.isHidden = true

        retryButton.bezelStyle = .rounded
        retryButton.target = self
        retryButton.action = #selector(handleRetryClick)
        retryButton.isHidden = true
        retryButton.setAccessibilityLabel("重新连接 SyncSpace 服务")

        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.addArrangedSubview(indicator)
        stack.addArrangedSubview(statusLabel)
        stack.addArrangedSubview(detailLabel)
        stack.addArrangedSubview(retryButton)

        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            detailLabel.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func showLoading(message: String) {
        isHidden = false
        alphaValue = 1.0
        indicator.isHidden = false
        indicator.startAnimation(nil)
        statusLabel.stringValue = message
        detailLabel.isHidden = true
        retryButton.isHidden = true
    }

    func showError(title: String, detail: String) {
        isHidden = false
        alphaValue = 1.0
        indicator.stopAnimation(nil)
        indicator.isHidden = true
        statusLabel.stringValue = title
        detailLabel.stringValue = detail
        detailLabel.isHidden = false
        retryButton.isHidden = false
    }

    func fadeOut() {
        indicator.stopAnimation(nil)
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            alphaValue = 0
            isHidden = true
            return
        }
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.22
            ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
            animator().alphaValue = 0
        } completionHandler: { [weak self] in
            Task { @MainActor in
                guard let self, self.alphaValue < 0.05 else { return }
                self.isHidden = true
            }
        }
    }

    @objc private func handleRetryClick() {
        onRetry?()
    }
}

// MARK: - Main Application Delegate

@MainActor
private final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate {
    private static let windowAutosaveName = NSWindow.FrameAutosaveName("SyncSpaceMainWindow")
    private static let defaultWindowSize = NSSize(width: 1280, height: 820)

    private let config = AppConfig.resolve()
    private lazy var daemonManager = DaemonManager(config: config)

    private var statusItem: NSStatusItem?
    private var statusToggleItem: NSMenuItem?
    private var statusFloatingItem: NSMenuItem?
    private var viewFloatingItem: NSMenuItem?

    private var window: NSWindow!
    private var webView: BoardWebView!
    private var launchOverlay: LaunchOverlayView!

    private var isFloating = false
    private var hasLoadedBoard = false
    private var bootstrapTask: Task<Void, Never>?
    private var sigtermSource: DispatchSourceSignal?

    // MARK: Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        installTerminationSignalHandler()
        setupMainMenu()
        setupStatusBarItem()
        setupMainWindow()
        showWindowAndFocus()
        startBoardBootstrap()
    }

    private func installTerminationSignalHandler() {
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler {
            NSApp.terminate(nil)
        }
        source.resume()
        sigtermSource = source
    }

    func applicationWillTerminate(_ notification: Notification) {
        bootstrapTask?.cancel()
        daemonManager.stopIfManaged()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Stay alive quietly in the Menu Bar like Raycast / CleanShot
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindowAndFocus()
        return true
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        let toggle = NSMenuItem(title: "打开 / 隐藏画板", action: #selector(toggleWindow(_:)), keyEquivalent: "")
        toggle.target = self
        menu.addItem(toggle)

        let floating = NSMenuItem(title: "置顶悬浮模式", action: #selector(toggleFloatingMode(_:)), keyEquivalent: "")
        floating.target = self
        floating.state = isFloating ? .on : .off
        menu.addItem(floating)

        let reload = NSMenuItem(title: "重载画板", action: #selector(reloadBoard(_:)), keyEquivalent: "")
        reload.target = self
        menu.addItem(reload)
        return menu
    }

    // MARK: Standard macOS Menu Bar (including WKWebView Edit Menu!)

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // 1. App Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "SyncSpace")
        appMenu.addItem(withTitle: "关于 SyncSpace", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())

        let hideItem = NSMenuItem(title: "隐藏 SyncSpace", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(hideItem)

        let hideOthersItem = NSMenuItem(title: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthersItem.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthersItem)

        appMenu.addItem(withTitle: "显示全部", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())

        let quitItem = NSMenuItem(title: "退出 SyncSpace", action: #selector(quitApp(_:)), keyEquivalent: "q")
        quitItem.target = self
        appMenu.addItem(quitItem)
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // 2. File Menu
        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "文件")

        let closeItem = NSMenuItem(title: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileMenu.addItem(closeItem)

        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        // 3. Edit Menu — Wired to First Responder (target: nil) so Cmd+C/V/X/A/Z/Shift+Z & image paste work natively in WKWebView!
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")

        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")

        let redoItem = NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redoItem)

        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")

        let pastePlainItem = NSMenuItem(
            title: "粘贴并匹配样式",
            action: #selector(NSTextView.pasteAsPlainText(_:)),
            keyEquivalent: "v"
        )
        pastePlainItem.keyEquivalentModifierMask = [.command, .option, .shift]
        editMenu.addItem(pastePlainItem)

        editMenu.addItem(withTitle: "删除", action: #selector(NSText.delete(_:)), keyEquivalent: "")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // 4. View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")

        let floatingItem = NSMenuItem(title: "置顶悬浮模式", action: #selector(toggleFloatingMode(_:)), keyEquivalent: "p")
        floatingItem.keyEquivalentModifierMask = [.command, .shift]
        floatingItem.target = self
        floatingItem.state = .off
        viewFloatingItem = floatingItem
        viewMenu.addItem(floatingItem)

        let reloadViewItem = NSMenuItem(title: "重载画板", action: #selector(reloadBoard(_:)), keyEquivalent: "r")
        reloadViewItem.target = self
        viewMenu.addItem(reloadViewItem)

        viewMenu.addItem(.separator())

        let fullScreenItem = NSMenuItem(title: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreenItem.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullScreenItem)

        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // 5. Window Menu
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "窗口")

        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")

        let resetFrameItem = NSMenuItem(title: "居中并重置窗口大小", action: #selector(resetWindowFrame(_:)), keyEquivalent: "0")
        resetFrameItem.keyEquivalentModifierMask = [.command, .shift]
        resetFrameItem.target = self
        windowMenu.addItem(resetFrameItem)

        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "前置全部窗口", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")

        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    // MARK: macOS Menu Bar Status Item (Raycast / CleanShot Local Plugin Feel)

    private func setupStatusBarItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            button.image = makeStatusBarIcon()
            button.toolTip = "SyncSpace"
            button.setAccessibilityLabel("SyncSpace 菜单栏")
        }

        let menu = NSMenu()
        menu.delegate = self

        let toggleItem = NSMenuItem(title: "打开 / 隐藏画板", action: #selector(toggleWindow(_:)), keyEquivalent: "")
        toggleItem.target = self
        statusToggleItem = toggleItem
        menu.addItem(toggleItem)

        let floatingItem = NSMenuItem(title: "置顶悬浮模式", action: #selector(toggleFloatingMode(_:)), keyEquivalent: "")
        floatingItem.target = self
        floatingItem.state = .off
        statusFloatingItem = floatingItem
        menu.addItem(floatingItem)

        let reloadItem = NSMenuItem(title: "重载画板", action: #selector(reloadBoard(_:)), keyEquivalent: "")
        reloadItem.target = self
        menu.addItem(reloadItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "退出 SyncSpace", action: #selector(quitApp(_:)), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        item.menu = menu
        statusItem = item
    }

    private func makeStatusBarIcon() -> NSImage {
        let symbolConfig = NSImage.SymbolConfiguration(pointSize: 14, weight: .medium)
        if let symbol = NSImage(
            systemSymbolName: "sparkles.rectangle.stack",
            accessibilityDescription: "SyncSpace"
        )?.withSymbolConfiguration(symbolConfig) {
            symbol.isTemplate = true
            return symbol
        }

        // Crisp fallback template glyph (rounded spatial board + 4-point sparkle)
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
            let stroke = NSColor.black
            stroke.setStroke()
            stroke.setFill()

            let boardRect = NSRect(x: 2.2, y: 2.7, width: 13.6, height: 11.0)
            let boardPath = NSBezierPath(roundedRect: boardRect, xRadius: 2.8, yRadius: 2.8)
            boardPath.lineWidth = 1.4
            boardPath.stroke()

            let spark = NSBezierPath()
            let cx: CGFloat = 12.6
            let cy: CGFloat = 12.8
            let r: CGFloat = 3.2
            let i: CGFloat = 0.85
            spark.move(to: NSPoint(x: cx, y: cy + r))
            spark.curve(to: NSPoint(x: cx + r, y: cy), controlPoint1: NSPoint(x: cx + i, y: cy + i), controlPoint2: NSPoint(x: cx + i, y: cy + i))
            spark.curve(to: NSPoint(x: cx, y: cy - r), controlPoint1: NSPoint(x: cx + i, y: cy - i), controlPoint2: NSPoint(x: cx + i, y: cy - i))
            spark.curve(to: NSPoint(x: cx - r, y: cy), controlPoint1: NSPoint(x: cx - i, y: cy - i), controlPoint2: NSPoint(x: cx - i, y: cy - i))
            spark.curve(to: NSPoint(x: cx, y: cy + r), controlPoint1: NSPoint(x: cx - i, y: cy + i), controlPoint2: NSPoint(x: cx - i, y: cy + i))
            spark.close()
            spark.fill()
            return true
        }
        image.isTemplate = true
        return image
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        statusFloatingItem?.state = isFloating ? .on : .off
        viewFloatingItem?.state = isFloating ? .on : .off
    }

    // MARK: Sleek Native Apple Window & WKWebView

    private func setupMainWindow() {
        let initialRect = NSRect(origin: .zero, size: Self.defaultWindowSize)
        let win = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )

        win.title = "SyncSpace"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.titlebarSeparatorStyle = .none
        win.backgroundColor = .white
        win.isOpaque = true
        win.hasShadow = true
        win.isMovableByWindowBackground = false
        win.isReleasedWhenClosed = false
        win.appearance = NSAppearance(named: .aqua)
        win.minSize = NSSize(width: 760, height: 520)
        win.collectionBehavior = [.fullScreenPrimary]
        win.delegate = self

        // Center default 1280x820 first, then restore saved user frame if available
        win.center()
        _ = win.setFrameUsingName(Self.windowAutosaveName)
        win.setFrameAutosaveName(Self.windowAutosaveName)

        let rootView = NSView(frame: win.contentView?.bounds ?? initialRect)
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = NSColor.white.cgColor
        win.contentView = rootView

        // Configure WKWebView with smooth trackpad pinch forwarding and zero double-scaling
        let userContentController = WKUserContentController()
        let pinchBridge = WKUserScript(
            source: BoardWebView.pinchBridgeScriptSource,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContentController.addUserScript(pinchBridge)

        let webConfig = WKWebViewConfiguration()
        webConfig.userContentController = userContentController
        webConfig.websiteDataStore = .default()
        webConfig.preferences.javaScriptCanOpenWindowsAutomatically = true

        let wv = BoardWebView(frame: .zero, configuration: webConfig)
        wv.translatesAutoresizingMaskIntoConstraints = false
        wv.allowsMagnification = false
        wv.allowsBackForwardNavigationGestures = false
        wv.underPageBackgroundColor = .white
        wv.alphaValue = 0
        wv.navigationDelegate = self
        wv.uiDelegate = self
        if #available(macOS 13.3, *) {
            let env = ProcessInfo.processInfo.environment
            wv.isInspectable = (env["SYNCSPACE_DEBUG"] ?? env["CON_BOARD_DEBUG"]) == "1"
        }

        let overlay = LaunchOverlayView(frame: .zero)
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.onRetry = { [weak self] in
            self?.startBoardBootstrap()
        }

        rootView.addSubview(wv)
        rootView.addSubview(overlay)

        // Anchor WKWebView cleanly below the transparent titlebar (contentLayoutGuide) so:
        // 1. Traffic lights never overlap the web UI's top-left corner pill
        // 2. Top 28pt remains pure #FFFFFF with native macOS drag-to-move & double-click-to-zoom
        // 3. Fullscreen automatically expands to 100% of the display
        let topAnchor: NSLayoutYAxisAnchor
        if let contentGuide = win.contentLayoutGuide as? NSLayoutGuide {
            topAnchor = contentGuide.topAnchor
        } else {
            topAnchor = rootView.topAnchor
        }

        NSLayoutConstraint.activate([
            wv.topAnchor.constraint(equalTo: topAnchor),
            wv.leadingAnchor.constraint(equalTo: rootView.leadingAnchor),
            wv.trailingAnchor.constraint(equalTo: rootView.trailingAnchor),
            wv.bottomAnchor.constraint(equalTo: rootView.bottomAnchor),

            overlay.topAnchor.constraint(equalTo: topAnchor),
            overlay.leadingAnchor.constraint(equalTo: rootView.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: rootView.trailingAnchor),
            overlay.bottomAnchor.constraint(equalTo: rootView.bottomAnchor),
        ])

        self.window = win
        self.webView = wv
        self.launchOverlay = overlay
    }

    // MARK: Daemon Bootstrap & Pure-White Fade-In

    private func startBoardBootstrap() {
        bootstrapTask?.cancel()
        hasLoadedBoard = false
        webView.alphaValue = 0
        launchOverlay.showLoading(message: "正在启动 SyncSpace 本地画板…")

        bootstrapTask = Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await daemonManager.ensureRunning()
                guard !Task.isCancelled else { return }
                if case .spawnedManaged = result {
                    appLogger.info("Loading freshly spawned SyncSpace canvas")
                }
                let request = URLRequest(
                    url: config.baseURL,
                    cachePolicy: .reloadIgnoringLocalCacheData,
                    timeoutInterval: 10
                )
                webView.load(request)
            } catch {
                guard !Task.isCancelled else { return }
                appLogger.error("SyncSpace bootstrap failed: \(error.localizedDescription, privacy: .public)")
                launchOverlay.showError(
                    title: "无法连接到 SyncSpace 本地服务",
                    detail: error.localizedDescription
                )
            }
        }
    }

    private func revealWebViewSmoothly() {
        hasLoadedBoard = true
        launchOverlay.fadeOut()

        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            webView.alphaValue = 1.0
            return
        }

        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.26
            ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
            webView.animator().alphaValue = 1.0
        }
    }

    // MARK: Window & Menu Actions

    private func showWindowAndFocus() {
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        if #available(macOS 14.0, *) {
            NSApp.activate()
        } else {
            NSApp.activate(ignoringOtherApps: true)
        }
    }

    @objc private func toggleWindow(_ sender: Any?) {
        if window.isVisible && !window.isMiniaturized && NSApp.isActive {
            window.orderOut(nil)
        } else {
            showWindowAndFocus()
        }
    }

    @objc private func toggleFloatingMode(_ sender: Any?) {
        isFloating.toggle()
        window.level = isFloating ? .floating : .normal
        statusFloatingItem?.state = isFloating ? .on : .off
        viewFloatingItem?.state = isFloating ? .on : .off

        if isFloating && !window.isVisible {
            showWindowAndFocus()
        }
    }

    @objc private func reloadBoard(_ sender: Any?) {
        Task { [weak self] in
            guard let self else { return }
            if hasLoadedBoard, await daemonManager.isHealthy() {
                webView.reload()
            } else {
                startBoardBootstrap()
            }
        }
    }

    @objc private func resetWindowFrame(_ sender: Any?) {
        window.setContentSize(Self.defaultWindowSize)
        window.center()
    }

    @objc private func quitApp(_ sender: Any?) {
        NSApp.terminate(nil)
    }

    // MARK: NSWindowDelegate

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // Hide smoothly to Menu Bar instead of destroying the WebView / daemon session
        sender.orderOut(nil)
        return false
    }

    // MARK: WKNavigationDelegate

    private func isLocalBoardURL(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return true }
        if scheme == "about" || scheme == "data" || scheme == "blob" {
            return true
        }
        guard scheme == "http" || scheme == "https" else {
            return false
        }
        let host = url.host?.lowercased() ?? ""
        return host == "127.0.0.1" || host == "localhost" || host == "::1"
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        if isLocalBoardURL(url) {
            decisionHandler(.allow)
            return
        }

        let scheme = url.scheme?.lowercased() ?? ""
        let isExternalWeb = (scheme == "http" || scheme == "https")
        let isTopLevelOrLink = (navigationAction.targetFrame?.isMainFrame != false)
            || navigationAction.navigationType == .linkActivated

        if isExternalWeb && isTopLevelOrLink {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        revealWebViewSmoothly()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        handleNavigationFailure(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        handleNavigationFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        appLogger.warning("WebKit content process terminated; reloading SyncSpace")
        startBoardBootstrap()
    }

    private func handleNavigationFailure(_ error: any Error) {
        let nsError = error as NSError
        // Ignore benign cancellations (e.g. external links opened in browser or rapid reload)
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            return
        }
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 {
            return
        }
        launchOverlay.showError(
            title: "画板页面加载失败",
            detail: error.localizedDescription
        )
    }

    // MARK: WKUIDelegate (External Links, Native File Picker for Image Upload, JS Dialogs)

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            if response == .OK {
                completionHandler(panel.urls)
            } else {
                completionHandler(nil)
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "SyncSpace"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "SyncSpace"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "确认")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }
}

// MARK: - Entry Point

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.run()
}
