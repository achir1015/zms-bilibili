import Foundation
import Network

/// App 內的小型網頁伺服器（只聽 127.0.0.1）：提供 App 裡的 web 資料夾（和線上版同一份網頁），另外：
/// - GET  /__bili/req?u=網址&ref=…  由 App 代為連 B 站（網頁有跨網站限制不能直接連）；狀態在 X-Bili-Status、最後網址在 X-Bili-Url
/// - GET/POST /__bili/cookie         讀／設定 B 站 Cookie（存在 App 的 HTTPCookieStorage，不會給其他 App）
/// - POST /__bili/save?p=路徑        網頁產生的字幕、彈幕、封面 → 存到「檔案」App 的「我的 iPhone／資料助秘B站下載」
/// - POST /__bili/dl {id,urls,path}   背景下載影音合一 MP4；GET /__bili/dl?id= 查進度；POST /__bili/dlstop?id= 停止
/// - GET  /__bili/file?p=路徑        播放下載好的影片、封面（支援 Range）
/// - POST /__bili/del?p=、/__bili/open?p=（分享選單）
/// - POST /__save?name=檔名           匯出的備份、學習清單 → 分享選單
/// 用 http://127.0.0.1 固定埠號載入才算「安全來源」：IndexedDB（學習彙整、任務）每次開啟都還在。
final class LocalServer {
    static let shared = LocalServer()
    private(set) var port: UInt16 = 48711
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "zms.server", attributes: .concurrent)
    private let root = Bundle.main.url(forResource: "web", withExtension: nil)!
    var onSaved: ((URL) -> Void)?

    var url: URL { URL(string: "http://127.0.0.1:\(port)/index.html")! }

    /// 下載的檔案放在 App 的「文件」資料夾 → 「檔案」App 看得到
    static let files: URL = {
        let d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("資料助秘B站下載", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    static let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = .shared
        c.httpShouldSetCookies = true
        c.httpCookieAcceptPolicy = .always
        c.timeoutIntervalForRequest = 30
        c.httpAdditionalHeaders = ["User-Agent": ua, "Accept-Language": "zh-TW,zh;q=0.9"]
        return URLSession(configuration: c, delegate: CookieKeeper.shared, delegateQueue: nil)
    }()

    func start() {
        for p in [UInt16(48711), 48712, 48713, 0] {
            do {
                let params = NWParameters.tcp
                params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: p)!)
                params.allowLocalEndpointReuse = true
                let l = try NWListener(using: params)
                let ready = DispatchSemaphore(value: 0)
                var ok = false
                l.stateUpdateHandler = { st in
                    switch st {
                    case .ready: ok = true; ready.signal()
                    case .failed, .cancelled: ready.signal()
                    default: break
                    }
                }
                l.newConnectionHandler = { [weak self] c in self?.handle(c) }
                l.start(queue: queue)
                _ = ready.wait(timeout: .now() + 2)
                if ok { listener = l; port = l.port?.rawValue ?? p; return }
                l.cancel()
            } catch { continue }
        }
    }

    private func handle(_ c: NWConnection) {
        c.start(queue: queue)
        var buf = Data()
        var head: String?
        var bodyStart = 0
        var need = 0
        func read() {
            c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, done, err in
                guard let self else { return }
                if let data { buf.append(data) }
                if head == nil, let end = buf.range(of: Data("\r\n\r\n".utf8)) {
                    head = String(decoding: buf[..<end.lowerBound], as: UTF8.self)
                    bodyStart = end.upperBound
                    for l in head!.components(separatedBy: "\r\n") where l.lowercased().hasPrefix("content-length:") {
                        need = Int(l.dropFirst(15).trimmingCharacters(in: .whitespaces)) ?? 0
                    }
                }
                if let h = head, buf.count - bodyStart >= need {
                    self.respond(c, head: h, body: need > 0 ? buf.subdata(in: bodyStart..<(bodyStart + need)) : Data())
                } else if done || err != nil || (head == nil && buf.count > 1_000_000) {
                    c.cancel()
                } else { read() }
            }
        }
        read()
    }

    private static func query(_ q: String) -> [String: String] {
        var out: [String: String] = [:]
        for kv in q.split(separator: "&") {
            let p = kv.split(separator: "=", maxSplits: 1).map(String.init)
            let k = p[0].replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? p[0]
            let v = p.count > 1 ? (p[1].replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? p[1]) : ""
            out[k] = v
        }
        return out
    }

    /// 網頁給的相對路徑 → 「資料助秘B站下載」底下的檔案（去掉 .. 等不安全的部分）
    static func fileURL(_ rel: String) -> URL {
        var u = files
        for part in rel.replacingOccurrences(of: "\\", with: "/").split(separator: "/") where part != "." && part != ".." && !part.isEmpty {
            u.appendPathComponent(String(part).replacingOccurrences(of: ":", with: "_"))
        }
        return u
    }

    private func json(_ c: NWConnection, _ obj: Any, code: String = "200 OK") {
        let d = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
        send(c, "HTTP/1.1 \(code)\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: \(d.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", d)
    }
    private func text(_ c: NWConnection, _ s: String, code: String = "200 OK") {
        let d = Data(s.utf8)
        send(c, "HTTP/1.1 \(code)\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: \(d.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", d)
    }

    private func respond(_ c: NWConnection, head: String, body reqBody: Data) {
        let lines = head.components(separatedBy: "\r\n")
        let parts = (lines.first ?? "").split(separator: " ")
        let method = parts.first.map(String.init) ?? "GET"
        var path = parts.count > 1 ? String(parts[1]) : "/"
        var qs = ""
        if let q = path.firstIndex(of: "?") { qs = String(path[path.index(after: q)...]); path = String(path[..<q]) }
        path = path.removingPercentEncoding ?? path
        let q = Self.query(qs)
        var range: String?
        for l in lines.dropFirst() where l.lowercased().hasPrefix("range:") { range = l.dropFirst(6).trimmingCharacters(in: .whitespaces) }

        if path.hasPrefix("/__bili/") {
            bili(c, method: method, path: path, q: q, body: reqBody, range: range)
            return
        }

        if method == "POST" && path == "/__save" {
            var name = (q["name"] ?? "資料.txt").replacingOccurrences(of: "/", with: "_")
            if name.isEmpty { name = "資料.txt" }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("export", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let f = dir.appendingPathComponent(name)
            try? FileManager.default.removeItem(at: f)
            do {
                try reqBody.write(to: f)
                DispatchQueue.main.async { self.onSaved?(f) }
                json(c, ["ok": true])
            } catch { send(c, "HTTP/1.1 500 Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", nil) }
            return
        }

        if path.hasSuffix("/") { path += "index.html" }
        guard !path.contains("..") else { send(c, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", nil); return }
        serveFile(c, root.appendingPathComponent(String(path.dropFirst())), range: range)
    }

    // ================================================================ B 站
    private func bili(_ c: NWConnection, method: String, path: String, q: [String: String], body: Data, range: String?) {
        switch (method, path) {
        case ("GET", "/__bili/req"):
            guard let s = q["u"], let u = URL(string: s), u.scheme == "https" else { text(c, "只能連 https 網址"); return }
            var r = URLRequest(url: u)
            r.setValue(q["ref"].flatMap { $0.isEmpty ? nil : $0 } ?? "https://www.bilibili.com/", forHTTPHeaderField: "Referer")
            r.setValue("https://www.bilibili.com", forHTTPHeaderField: "Origin")
            Self.session.dataTask(with: r) { [weak self] data, resp, err in
                guard let self else { return }
                let h = resp as? HTTPURLResponse
                if let h { CookieKeeper.store(h) }
                let status = err != nil ? 0 : (h?.statusCode ?? 0)
                let d = err != nil ? Data((err!.localizedDescription).utf8) : (data ?? Data())
                let type = err != nil ? "text/plain; charset=utf-8" : (h?.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream")
                let final = (h?.url ?? u).absoluteString.replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
                self.send(c, "HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\nX-Bili-Status: \(status)\r\nX-Bili-Url: \(final)\r\nContent-Length: \(d.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", d)
            }.resume()

        case ("GET", "/__bili/cookie"):
            let cs = HTTPCookieStorage.shared.cookies(for: URL(string: "https://www.bilibili.com/")!) ?? []
            text(c, cs.map { "\($0.name)=\($0.value)" }.joined(separator: "; "))

        case ("POST", "/__bili/cookie"):
            Self.setCookies(String(decoding: body, as: UTF8.self))
            json(c, ["ok": true])

        case ("POST", "/__bili/save"):
            let f = Self.fileURL(q["p"] ?? "未命名")
            do {
                try FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
                try body.write(to: f, options: .atomic)
                json(c, ["path": Self.display(q["p"] ?? "")])
            } catch { text(c, error.localizedDescription, code: "500 Error") }

        case ("POST", "/__bili/dl"):
            guard let o = try? JSONSerialization.jsonObject(with: body) as? [String: Any], let id = o["id"] as? String,
                  let urls = o["urls"] as? [String], let rel = o["path"] as? String else { text(c, "參數不正確", code: "400 Bad Request"); return }
            Downloader.shared.start(id: id, urls: urls, dest: Self.fileURL(rel))
            json(c, ["ok": true])

        case ("GET", "/__bili/dl"):
            json(c, Downloader.shared.state(q["id"] ?? ""))

        case ("POST", "/__bili/dlstop"):
            Downloader.shared.stop(q["id"] ?? "")
            json(c, ["ok": true])

        case ("POST", "/__bili/del"):
            try? FileManager.default.removeItem(at: Self.fileURL(q["p"] ?? ""))
            json(c, ["ok": true])

        case ("POST", "/__bili/open"):
            let f = Self.fileURL(q["p"] ?? "")
            if FileManager.default.fileExists(atPath: f.path) {
                DispatchQueue.main.async { self.onSaved?(f) }
                json(c, ["ok": true])
            } else { text(c, "找不到這個檔案（可能已被刪除）", code: "404 Not Found") }

        case ("GET", "/__bili/file"):
            serveFile(c, Self.fileURL(q["p"] ?? ""), range: range)

        default:
            text(c, "not found", code: "404 Not Found")
        }
    }

    static func display(_ rel: String) -> String { "我的 iPhone／資料助秘B站下載/" + rel }

    /// 換掉 B 站 Cookie（空字串＝登出）
    static func setCookies(_ textValue: String) {
        let st = HTTPCookieStorage.shared
        for ck in st.cookies ?? [] where ck.domain.hasSuffix("bilibili.com") { st.deleteCookie(ck) }
        for part in textValue.split(separator: ";") {
            let kv = part.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            guard kv.count == 2, !kv[0].isEmpty else { continue }
            if let ck = HTTPCookie(properties: [.domain: ".bilibili.com", .path: "/", .name: kv[0], .value: kv[1], .secure: "TRUE",
                                                .expires: Date().addingTimeInterval(180 * 86400)]) { st.setCookie(ck) }
        }
    }

    private func serveFile(_ c: NWConnection, _ file: URL, range: String?) {
        guard let body = try? Data(contentsOf: file, options: .alwaysMapped) else {
            send(c, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", nil)
            return
        }
        let type = Self.mime(file.pathExtension.lowercased())
        let total = body.count
        if let range, range.hasPrefix("bytes="), total > 0 {
            let spec = range.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
            let se = spec.split(separator: "-", omittingEmptySubsequences: false).map { String($0).trimmingCharacters(in: .whitespaces) }
            var start = 0, end = total - 1
            if se.count == 2 {
                if se[0].isEmpty, let n = Int(se[1]) { start = max(0, total - n) }
                else { start = Int(se[0]) ?? 0; if let e = Int(se[1]) { end = min(e, total - 1) } }
            }
            if start > end || start >= total {
                send(c, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(total)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", nil)
                return
            }
            end = min(end, start + 8 * 1024 * 1024 - 1)        // 每次最多回 8 MB，播放器會自己再要下一段
            let h = "HTTP/1.1 206 Partial Content\r\nContent-Type: \(type)\r\nAccept-Ranges: bytes\r\nContent-Range: bytes \(start)-\(end)/\(total)\r\nContent-Length: \(end - start + 1)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
            send(c, h, body.subdata(in: start..<(end + 1)))
            return
        }
        let h = "HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\nAccept-Ranges: bytes\r\nContent-Length: \(total)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        send(c, h, body)
    }

    private func send(_ c: NWConnection, _ head: String, _ body: Data?) {
        var out = Data(head.utf8)
        if let body { out.append(body) }
        c.send(content: out, completion: .contentProcessed { _ in c.cancel() })
    }

    static func mime(_ ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "txt", "srt", "ass": return "text/plain; charset=utf-8"
        case "xml": return "text/xml; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "ico": return "image/x-icon"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "mp4", "m4v": return "video/mp4"
        case "mov": return "video/quicktime"
        case "webm": return "video/webm"
        case "ttf": return "font/ttf"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

/// 下載影音合一 MP4：一個網址失敗就換備用網址；網頁每秒查詢進度
final class Downloader: NSObject, URLSessionDownloadDelegate {
    static let shared = Downloader()
    final class Job { var urls: [String]; var idx = 0; var dest: URL; var state = "running"; var done: Int64 = 0; var total: Int64 = 0; var error = ""; var task: URLSessionDownloadTask?
        init(urls: [String], dest: URL) { self.urls = urls; self.dest = dest } }
    private var jobs: [String: Job] = [:]
    private var byTask: [Int: String] = [:]
    private let lock = NSLock()
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = .shared
        c.timeoutIntervalForRequest = 60
        c.httpAdditionalHeaders = ["User-Agent": LocalServer.ua, "Referer": "https://www.bilibili.com/", "Origin": "https://www.bilibili.com"]
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()

    func start(id: String, urls: [String], dest: URL) {
        let j = Job(urls: urls, dest: dest)
        lock.lock(); jobs[id] = j; lock.unlock()
        next(id, j)
    }
    private func next(_ id: String, _ j: Job) {
        guard j.idx < j.urls.count, let u = URL(string: j.urls[j.idx]) else {
            j.state = "failed"; if j.error.isEmpty { j.error = "沒有可以下載的網址" }; return
        }
        j.idx += 1
        let t = session.downloadTask(with: u)
        lock.lock(); byTask[t.taskIdentifier] = id; j.task = t; lock.unlock()
        t.resume()
    }
    func state(_ id: String) -> [String: Any] {
        lock.lock(); defer { lock.unlock() }
        guard let j = jobs[id] else { return ["state": "failed", "error": "下載已中斷，請重試"] }
        if j.state != "running" { jobs[id] = nil }
        return ["state": j.state, "done": j.done, "total": j.total, "error": j.error]
    }
    func stop(_ id: String) {
        lock.lock(); let j = jobs[id]; lock.unlock()
        j?.state = "stopped"
        j?.task?.cancel()
    }
    private func job(_ t: URLSessionTask) -> (String, Job)? {
        lock.lock(); defer { lock.unlock() }
        guard let id = byTask[t.taskIdentifier], let j = jobs[id] else { return nil }
        return (id, j)
    }

    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData w: Int64, totalBytesWritten done: Int64, totalBytesExpectedToWrite total: Int64) {
        guard let (_, j) = job(t) else { return }
        j.done = done
        if total > 0 { j.total = total }
    }
    func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo loc: URL) {
        guard let (_, j) = job(t) else { return }
        let code = (t.response as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { j.error = "B 站回應 HTTP \(code)"; return }
        do {
            let fm = FileManager.default
            try fm.createDirectory(at: j.dest.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? fm.removeItem(at: j.dest)
            try fm.moveItem(at: loc, to: j.dest)
            j.total = j.done
            j.state = "done"
        } catch { j.error = error.localizedDescription }
    }
    func urlSession(_ s: URLSession, task t: URLSessionTask, didCompleteWithError e: Error?) {
        guard let (id, j) = job(t) else { return }
        lock.lock(); byTask[t.taskIdentifier] = nil; lock.unlock()
        if j.state == "done" || j.state == "stopped" { return }
        if let e { j.error = e.localizedDescription }
        next(id, j)                                    // 失敗 → 換備用網址
    }
}

/// B 站的 buvid3 是在「轉址」那一次回應給的：每一次回應（含轉址）都自己把 Set-Cookie 存起來
final class CookieKeeper: NSObject, URLSessionTaskDelegate {
    static let shared = CookieKeeper()
    static func store(_ r: HTTPURLResponse) {
        guard let u = r.url, let host = u.host, host.hasSuffix("bilibili.com") || host.hasSuffix("b23.tv") else { return }
        var fields: [String: String] = [:]
        for (k, v) in r.allHeaderFields { if let k = k as? String, let v = v as? String { fields[k] = v } }
        let cks = HTTPCookie.cookies(withResponseHeaderFields: fields, for: u)
        for c in cks { HTTPCookieStorage.shared.setCookie(c) }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest req: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        Self.store(r)
        var n = req
        if let u = n.url, let host = u.host, host.hasSuffix("bilibili.com"), let cks = HTTPCookieStorage.shared.cookies(for: u), !cks.isEmpty {
            for (k, v) in HTTPCookie.requestHeaderFields(with: cks) { n.setValue(v, forHTTPHeaderField: k) }
        }
        completionHandler(n)
    }
}
