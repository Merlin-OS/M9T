// M9T.app : la page M9T.html dans sa propre fenêtre macOS. Même rôle que windows/M9T.cs.
// Se compile avec mac/build.sh.
import AppKit
import CryptoKit
import Security
import WebKit

// Adresse interne, servie par le programme lui-même : rien n'est demandé au réseau.
// La changer ferait perdre les cartes et les mesures déjà rangées.
let page = "m9t://app/"

@main
enum Program {
    @MainActor static func main() {
        let app = NSApplication.shared
        let window = MainWindow()
        app.delegate = window
        app.setActivationPolicy(.regular)
        withExtendedLifetime(window) { app.run() }
    }
}

@MainActor
final class MainWindow: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKURLSchemeHandler {
    private var window: NSWindow!
    private var web: WKWebView!
    private var title: NSKeyValueObservation?
    private var ready = false
    private var saved = false
    private var waiting: [URL] = []
    private var found: [BoardFile] = []
    private var next: Release?

    // La page parle à la fenêtre comme sous Windows, où WebView2 fournit window.chrome.webview.
    private let bridge = """
    (() => {
      const ears = [];
      window.chrome = { webview: {
        mac: true,
        postMessage: (text) => window.webkit.messageHandlers.m9t.postMessage(text),
        addEventListener: (_, ear) => ears.push(ear),
      } };
      window.m9tRecoit = (data) => ears.forEach((ear) => ear({ data }));
    })();
    """

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: "m9t")
        config.mediaTypesRequiringUserActionForPlayback = [] // le bip du multimètre
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "m9t")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self

        let area = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let size = NSSize(width: min(1500, area.width * 0.9), height: min(940, area.height * 0.9))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "M9T"
        window.minSize = NSSize(width: 480, height: 360)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("M9T")
        title = web.observe(\.title) { [weak self] _, _ in
            MainActor.assumeIsolated {
                guard let self, let text = self.web.title, !text.isEmpty else { return }
                self.window.title = text
            }
        }
        web.load(URLRequest(url: URL(string: page)!))
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
    }

    // ------------------------------------------------------------ la page

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.absoluteString == page,
              let file = Bundle.main.url(forResource: "M9T", withExtension: "html"), let html = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        task.didReceive(URLResponse(url: url, mimeType: "text/html", expectedContentLength: html.count, textEncodingName: "utf-8"))
        task.didReceive(html)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    // La fenêtre ne montre que la page de M9T. Seuls ses propres exports peuvent en sortir.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        if action.shouldPerformDownload { return action.request.url?.scheme == "blob" ? .download : .cancel }
        return action.request.url?.absoluteString == page ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        webView.load(URLRequest(url: URL(string: page)!))
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
        // macOS vient de demander s'il faut remplacer ce fichier ; WebKit, lui, refuse d'écrire dessus.
        try? FileManager.default.removeItem(at: url)
        return url
    }

    // ----------------------------------------------------- les messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let ask = message.body as? String else { return }
        if ask == "sonde:pret" {
            ready = true
            sendFiles()
            #if ESSAI
            Trial.run(web)
            #endif
        } else if ask == "sonde:chercher" {
            sendFound()
        } else if ask == "sonde:maj" {
            look()
        } else if ask == "sonde:installer" {
            install()
        } else if ask.hasPrefix("sonde:lire:"), let n = Int(ask.dropFirst(11)) {
            sendOne(n)
        }
    }

    private func post(_ message: Any) {
        web.callAsyncJavaScript("window.m9tRecoit(message)", arguments: ["message": message], in: nil, in: .page, completionHandler: nil)
    }

    // Les fichiers déposés sur l'icône de M9T, ou ouverts « avec » M9T.
    func application(_ application: NSApplication, open urls: [URL]) {
        waiting += urls
        if ready { sendFiles() }
    }

    private func sendFiles() {
        guard !waiting.isEmpty else { return }
        let list = waiting
        waiting = []
        do {
            post(try list.map { ["name": $0.lastPathComponent.precomposedStringWithCanonicalMapping, "data": try Data(contentsOf: $0).base64EncodedString()] })
        } catch {
            let alert = NSAlert()
            alert.messageText = "Impossible de lire ce fichier."
            alert.informativeText = error.localizedDescription
            alert.beginSheetModal(for: window)
        }
    }

    // La page reçoit cette liste, puis demande les fichiers par leur rang : elle ne peut
    // donc lire aucun autre fichier du Mac.
    private func sendFound() {
        Task {
            let all = await Task.detached { BoardFiles.find() }.value
            found = all
            post(["found": all.enumerated().map { n, f in
                ["n": n, "name": f.url.lastPathComponent.precomposedStringWithCanonicalMapping, "folder": f.url.deletingLastPathComponent().path,
                 "size": f.size, "time": String(Int(f.time.timeIntervalSince1970 * 1000))] as [String: Any]
            }])
        }
    }

    private func sendOne(_ n: Int) {
        let file = found.indices.contains(n) ? found[n].url : nil
        Task {
            // Fichier déplacé ou protégé : la page passe au suivant.
            let data = await Task.detached { file.flatMap { try? Data(contentsOf: $0) }?.base64EncodedString() }.value
            post(["n": n, "data": data ?? NSNull()] as [String: Any])
        }
    }

    // ----------------------------------------------------- mise à jour

    // Seulement quand l'utilisateur appuie sur le bouton : M9T ne demande rien de lui-même.
    private func look() {
        Task {
            do {
                next = try await Updates.latest()
                post(["maj": next == nil ? "derniere" : "nouvelle", "version": next?.version ?? Updates.mine, "actuelle": Updates.mine])
            } catch {
                post(["maj": "erreur", "texte": Updates.say(error)])
            }
        }
    }

    private func install() {
        guard let release = next else { return }
        next = nil
        Task {
            do {
                try await Updates.install(release)
                try Updates.reopen()
                NSApp.terminate(nil)
            } catch {
                post(["maj": "erreur", "texte": Updates.say(error)])
            }
        }
    }

    // ------------------------------------------------------- fermeture

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // Avant de fermer, la page enregistre la dernière mesure tapée.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if saved { return .terminateNow }
        saved = true
        var answered = false
        let leave = {
            if answered { return }
            answered = true
            sender.reply(toApplicationShouldTerminate: true)
        }
        web.evaluateJavaScript("dispatchEvent(new Event('pagehide')); true") { _, _ in leave() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { leave() }
        return .terminateLater
    }

    // ----------------------------------------------------------- menus

    @objc private func askUpdate() { web.evaluateJavaScript("document.getElementById('update').click()", completionHandler: nil) }
    @objc private func askOpen() { web.evaluateJavaScript("document.getElementById('open').click()", completionHandler: nil) }

    // Sans le menu Édition, Cmd C et Cmd V ne marcheraient pas dans la page.
    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let entry = NSMenuItem()
            entry.submenu = NSMenu(title: title)
            items.forEach { entry.submenu?.addItem($0) }
            bar.addItem(entry)
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ keys: NSEvent.ModifierFlags = .command, to target: AnyObject? = nil) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = keys
            item.target = target
            return item
        }
        add("M9T", [
            item("À propos de M9T", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            item("Mise à jour…", #selector(askUpdate), to: self),
            .separator(),
            item("Masquer M9T", #selector(NSApplication.hide(_:)), "h"),
            item("Masquer les autres", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Quitter M9T", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add("Fichier", [
            item("Ouvrir…", #selector(askOpen), "o", to: self),
            item("Fermer", #selector(NSWindow.performClose(_:)), "w"),
        ])
        add("Édition", [
            item("Annuler", Selector(("undo:")), "z"),
            item("Rétablir", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Couper", #selector(NSText.cut(_:)), "x"),
            item("Copier", #selector(NSText.copy(_:)), "c"),
            item("Coller", #selector(NSText.paste(_:)), "v"),
            item("Tout sélectionner", #selector(NSText.selectAll(_:)), "a"),
        ])
        add("Fenêtre", [
            item("Placer dans le Dock", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Plein écran", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        return bar
    }
}

// ------------------------------------------------- les cartes déjà sur le Mac

struct BoardFile: Sendable {
    let url: URL
    let size: Int
    let time: Date
}

// Cherche les boardviews dans Téléchargements, Bureau et Documents, sans rien modifier.
// Mêmes règles que BoardFiles dans windows/M9T.cs.
enum BoardFiles {
    static let kinds: Set<String> = ["brd", "brd2", "bvr", "bdv", "pcb", "cad", "fz", "asc", "kicad_pcb", "ipc", "d356", "cae"]
    static let deep = 4, mostFolders = 3000, mostFiles = 500, biggest = 60 * 1024 * 1024

    // Numéro gravé sur une carte Apple, sinon le nom du fichier sans sa ponctuation.
    static func number(_ url: URL) -> String {
        let name = url.deletingPathExtension().lastPathComponent
        guard let place = name.range(of: #"(?<!\d)820[-_ ]?\d{4,5}(?!\d)"#, options: .regularExpression) else { return "" }
        return String(name[place].filter { $0.isNumber }.dropFirst(3))
    }

    static func name(_ url: URL) -> String {
        url.deletingPathExtension().lastPathComponent
            .replacingOccurrences(of: #"[_\-.\s]+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces).lowercased()
    }

    // Un PDF n'est signalé à la page que s'il porte le numéro ou le nom d'une carte trouvée :
    // les autres documents de l'utilisateur ne sont jamais ni lus, ni nommés.
    static func isPlan(_ pdf: BoardFile, _ boards: [BoardFile]) -> Bool {
        let (number_, name_) = (number(pdf.url), name(pdf.url) + " ")
        return boards.contains { board in
            let (n, t) = (number(board.url), name(board.url))
            return !number_.isEmpty && !n.isEmpty ? n == number_ : t.count >= 5 && name_.hasPrefix(t + " ")
        }
    }

    // Fichier resté sur iCloud : l'ouvrir le téléchargerait.
    static func isAway(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) != 0 || info.st_flags & 0x4000_0000 != 0
    }

    static func find() -> [BoardFile] {
        let places: [FileManager.SearchPathDirectory] = [.downloadsDirectory, .desktopDirectory, .documentDirectory]
        let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .isPackageKey, .fileSizeKey, .contentModificationDateKey]
        var todo = places.compactMap { FileManager.default.urls(for: $0, in: .userDomainMask).first }.map { ($0, 0) }
        var files: [BoardFile] = [], papers: [BoardFile] = []
        var done = 0
        while !todo.isEmpty, done < mostFolders, files.count < mostFiles {
            let (folder, level) = todo.removeFirst()
            done += 1
            // Dossier interdit ou retiré pendant la recherche : on passe.
            guard let items = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles]) else { continue }
            for url in items {
                guard let about = try? url.resourceValues(forKeys: Set(keys)), about.isSymbolicLink != true, about.isPackage != true else { continue }
                if about.isDirectory == true {
                    if level < deep, url.lastPathComponent != "node_modules" { todo.append((url, level + 1)) }
                    continue
                }
                let kind = url.pathExtension.lowercased(), size = about.fileSize ?? 0
                guard kind == "pdf" || kinds.contains(kind), size > 0, size <= biggest, !isAway(url) else { continue }
                let file = BoardFile(url: url, size: size, time: about.contentModificationDate ?? .distantPast)
                if kind == "pdf" { papers.append(file) } else { files.append(file) }
            }
        }
        return Array(files.sorted { $0.time > $1.time }.prefix(mostFiles)) + papers.filter { isPlan($0, files) }.prefix(mostFiles)
    }
}

// --------------------------------------------------------- les mises à jour

struct Release: Sendable {
    let version: String
    let file: URL
    let sha256: String
}

struct Refusal: Error {
    let text: String
    init(_ text: String) { self.text = text }
}

// Prend la dernière version publiée dans le dépôt GitHub de M9T, la vérifie, puis la met à la
// place de l'app. Même marche que Updates dans windows/M9T.cs.
enum Updates {
    #if ESSAI
    static let api = ProcessInfo.processInfo.environment["M9T_ESSAI_ADRESSE", default: "http://127.0.0.1:9"] + "/latest"
    static let files = ProcessInfo.processInfo.environment["M9T_ESSAI_ADRESSE", default: "http://127.0.0.1:9"] + "/"
    #else
    static let api = "https://api.github.com/repos/Merlin-OS/M9T/releases/latest"
    static let files = "https://github.com/Merlin-OS/M9T/releases/download/"
    #endif

    static var mine: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }

    static func say(_ error: Error) -> String {
        if let refusal = error as? Refusal { return refusal.text }
        if error is URLError { return "GitHub ne répond pas. Vérifie ta connexion à Internet, puis réessaie." }
        return "La mise à jour a échoué, ta version est intacte. " + error.localizedDescription
    }

    private static func get(_ url: URL) async throws -> Data {
        var ask = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        ask.setValue("M9T", forHTTPHeaderField: "User-Agent")
        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        let (data, answer) = try await session.data(for: ask)
        switch (answer as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200: return data
        case 403, 429: throw Refusal("GitHub refuse trop de demandes à la suite. Réessaie dans une heure.")
        case let code: throw Refusal("GitHub a répondu par une erreur (\(code)). Réessaie plus tard.")
        }
    }

    // Rien si la version en cours est la dernière.
    static func latest() async throws -> Release? {
        guard let answer = try JSONSerialization.jsonObject(with: await get(URL(string: api)!)) as? [String: Any],
              let tag = answer["tag_name"] as? String, tag.range(of: #"^v\d+(\.\d+){1,3}$"#, options: .regularExpression) != nil else {
            throw Refusal("GitHub a envoyé une réponse que M9T ne comprend pas.")
        }
        let version = String(tag.dropFirst())
        guard version.compare(mine, options: .numeric) == .orderedDescending else { return nil }
        let assets = answer["assets"] as? [[String: Any]] ?? []
        guard let asset = assets.first(where: { $0["name"] as? String == "M9T.dmg" }), let link = asset["browser_download_url"] as? String,
              link.hasPrefix(files), let file = URL(string: link), let digest = asset["digest"] as? String, digest.hasPrefix("sha256:") else {
            throw Refusal("La version \(version) est annoncée, mais son fichier pour Mac n’est pas encore là. Réessaie plus tard.")
        }
        return Release(version: version, file: file, sha256: String(digest.dropFirst(7)))
    }

    static func install(_ release: Release) async throws {
        let app = Bundle.main.bundleURL
        guard app.pathExtension == "app", !app.path.hasPrefix("/Volumes/"), !app.path.contains("/AppTranslocation/"),
              FileManager.default.isWritableFile(atPath: app.deletingLastPathComponent().path), FileManager.default.isWritableFile(atPath: app.path) else {
            throw Refusal("M9T ne peut pas se remplacer à cet endroit. Glisse-le dans Applications, ouvre-le de là, puis réessaie.")
        }
        let image = try await get(release.file)
        guard SHA256.hash(data: image).map({ String(format: "%02x", $0) }).joined() == release.sha256.lowercased() else {
            throw Refusal("Le fichier reçu n’est pas celui que GitHub annonce. Rien n’a été installé.")
        }
        try await Task.detached { try replace(app, with: image, release.version) }.value
    }

    private static func replace(_ app: URL, with image: Data, _ version: String) throws {
        let files = FileManager.default
        // Un dossier provisoire sur le même disque que l'app, pour que l'échange se fasse d'un coup.
        let work = try files.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: app, create: true)
        defer { try? files.removeItem(at: work) }
        let (dmg, mount, new) = (work.appendingPathComponent("M9T.dmg"), work.appendingPathComponent("image"), work.appendingPathComponent("M9T.app"))
        try image.write(to: dmg)
        try files.createDirectory(at: mount, withIntermediateDirectories: true)
        guard run("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path, dmg.path) else {
            throw Refusal("L’image disque reçue ne s’ouvre pas. Rien n’a été installé.")
        }
        defer { if !run("/usr/bin/hdiutil", "detach", mount.path) { _ = run("/usr/bin/hdiutil", "detach", "-force", mount.path) } }
        try files.copyItem(at: mount.appendingPathComponent("M9T.app"), to: new)

        let info = NSDictionary(contentsOf: new.appendingPathComponent("Contents/Info.plist"))
        var code: SecStaticCode?
        guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier, info?["CFBundleShortVersionString"] as? String == version,
              SecStaticCodeCreateWithPath(new as CFURL, [], &code) == errSecSuccess, let code,
              SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate), nil) == errSecSuccess else {
            throw Refusal("Le fichier reçu n’est pas la version annoncée. Rien n’a été installé.")
        }
        _ = try files.replaceItemAt(app, withItemAt: new)
    }

    // Attend la fin de ce programme, puis ouvre la version qui l'a remplacé.
    static func reopen() throws {
        let shell = Process()
        shell.executableURL = URL(fileURLWithPath: "/bin/sh")
        // Le chemin est un argument, jamais un morceau de la commande.
        shell.arguments = ["-c", "while /bin/kill -0 \"$1\" 2>/dev/null; do /bin/sleep 0.2; done; exec /usr/bin/open -n \"$2\"", "sh", String(getpid()), Bundle.main.bundlePath]
        try shell.run()
    }

    private static func run(_ tool: String, _ arguments: String...) -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        (process.standardInput, process.standardOutput, process.standardError) = (FileHandle.nullDevice, FileHandle.nullDevice, FileHandle.nullDevice)
        guard (try? process.run()) != nil else { return false }
        process.waitUntilExit()
        return process.terminationStatus == 0
    }
}

#if ESSAI
// Version d'essai seulement, jamais publiée : joue un script dans la page, écrit sa réponse,
// prend une image de la fenêtre, puis quitte comme l'utilisateur le ferait.
enum Trial {
    @MainActor static func run(_ web: WKWebView) {
        let env = ProcessInfo.processInfo.environment
        guard let path = env["M9T_ESSAI_SCRIPT"], let script = try? String(contentsOfFile: path, encoding: .utf8) else { return }
        Task {
            do {
                print(try await web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page) as? String ?? "(rien)")
                if let photo = env["M9T_ESSAI_PHOTO"], let tiff = try await web.takeSnapshot(configuration: nil).tiffRepresentation {
                    try NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: photo))
                }
            } catch {
                print("RATÉ : \(error)")
            }
            fflush(stdout)
            NSApp.terminate(nil)
        }
    }
}
#endif
