package com.fullmapvision.mobile;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.BindException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Serves the bundled PWA and its tiny JSON API on 127.0.0.1 only. The fixed
 * preferred port keeps the WebView origin stable so IndexedDB archives survive
 * app restarts.
 */
final class LocalServer {
    static final int DEFAULT_PORT = 47832;
    private static final String VERSION = "0.6.0";
    private final Context context;
    private final int preferredPort;
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private volatile boolean running;
    private int port = -1;
    private final AtomicBoolean captureBusy = new AtomicBoolean(false);

    LocalServer(Context context, int preferredPort) {
        this.context = context.getApplicationContext();
        this.preferredPort = preferredPort;
    }

    int start() throws IOException {
        for (int candidate = preferredPort; candidate < preferredPort + 10; candidate++) {
            ServerSocket socket = new ServerSocket();
            try {
                socket.setReuseAddress(true);
                socket.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), candidate), 50);
                serverSocket = socket;
                port = candidate;
                break;
            } catch (BindException ignored) {
                try { socket.close(); } catch (IOException ignoredClose) {}
            }
        }
        if (serverSocket == null) throw new IOException("无法绑定本地端口 " + preferredPort);
        running = true;
        pool = Executors.newCachedThreadPool(runnable -> {
            Thread thread = new Thread(runnable, "fullmap-local-http");
            thread.setDaemon(true);
            return thread;
        });
        Thread accept = new Thread(() -> {
            while (running) {
                try {
                    final Socket socket = serverSocket.accept();
                    pool.execute(() -> handle(socket));
                } catch (IOException error) {
                    if (!running) break;
                }
            }
        }, "fullmap-local-accept");
        accept.setDaemon(true);
        accept.start();
        return port;
    }

    int getPort() { return port; }
    String baseUrl() { return "http://127.0.0.1:" + port + "/"; }

    void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (IOException ignored) {}
        if (pool != null) pool.shutdownNow();
    }

    private void handle(Socket socket) {
        try (Socket connection = socket) {
            connection.setSoTimeout(15000);
            InputStream input = new BufferedInputStream(connection.getInputStream());
            ByteArrayOutputStream headerBytes = new ByteArrayOutputStream();
            int matched = 0;
            while (headerBytes.size() < 32768) {
                int value = input.read();
                if (value < 0) return;
                headerBytes.write(value);
                if ((matched == 0 && value == '\r') || (matched == 1 && value == '\n') || (matched == 2 && value == '\r') || (matched == 3 && value == '\n')) {
                    matched++;
                    if (matched == 4) break;
                } else {
                    matched = value == '\r' ? 1 : 0;
                }
            }
            String headerText = new String(headerBytes.toByteArray(), StandardCharsets.ISO_8859_1);
            String[] lines = headerText.split("\r\n");
            if (lines.length == 0) return;
            String[] requestLine = lines[0].split(" ");
            if (requestLine.length < 2) return;
            String method = requestLine[0].toUpperCase(Locale.ROOT);
            String target = requestLine[1];
            int contentLength = 0;
            for (int index = 1; index < lines.length; index++) {
                int colon = lines[index].indexOf(':');
                if (colon < 0) continue;
                if (lines[index].substring(0, colon).trim().equalsIgnoreCase("Content-Length")) {
                    try { contentLength = Integer.parseInt(lines[index].substring(colon + 1).trim()); } catch (NumberFormatException ignored) { contentLength = 0; }
                }
            }
            if (contentLength > 0) {
                if (contentLength > 65536) return;
                byte[] body = new byte[contentLength];
                int read = 0;
                while (read < contentLength) {
                    int count = input.read(body, read, contentLength - read);
                    if (count < 0) break;
                    read += count;
                }
            }
            int queryAt = target.indexOf('?');
            if (queryAt >= 0) target = target.substring(0, queryAt);
            String path;
            try { path = URLDecoder.decode(target, "UTF-8"); }
            catch (IllegalArgumentException error) { sendJson(connection, 400, errorJson("INVALID_REQUEST", "请求路径无效。")); return; }
            if (path.equals("/api/mobile/status")) {
                if (!method.equals("GET")) { sendJson(connection, 405, errorJson("METHOD_NOT_ALLOWED", "状态接口仅供读取。")); return; }
                status(connection);
                return;
            }
            if (path.equals("/api/mobile/capture")) {
                if (!method.equals("POST")) { sendJson(connection, 405, errorJson("METHOD_NOT_ALLOWED", "请使用屏幕上的读取按钮开始采集。")); return; }
                capture(connection);
                return;
            }
            if (path.startsWith("/api/")) { sendJson(connection, 404, errorJson("NOT_FOUND", "接口不存在。")); return; }
            if (!method.equals("GET") && !method.equals("HEAD")) { sendJson(connection, 405, errorJson("METHOD_NOT_ALLOWED", "不支持该请求方式。")); return; }
            serveAsset(connection, path, method.equals("HEAD"));
        } catch (Exception ignored) {}
    }

    private void status(Socket socket) throws IOException {
        try {
            CaptureProfile profile = CaptureProfile.load(context);
            JSONObject capture = new JSONObject();
            capture.put("supported", true);
            capture.put("reason", JSONObject.NULL);
            capture.put("rootDetected", RootShell.hasSu());
            String rootManager = RootShell.rootManager(context);
            capture.put("rootManager", rootManager == null ? JSONObject.NULL : rootManager);
            capture.put("mode", "terrain-and-world-prefab-markers");
            capture.put("profile", profile.statusJson());
            JSONObject status = new JSONObject();
            status.put("app", "fullmapvision-mobile");
            status.put("version", VERSION);
            status.put("distReady", true);
            status.put("capture", capture);
            sendJson(socket, 200, status);
        } catch (Exception error) {
            sendJson(socket, 500, errorJson("STATUS_FAILED", "读取采集状态失败：" + error.getMessage()));
        }
    }

    private void capture(Socket socket) throws IOException {
        if (!captureBusy.compareAndSet(false, true)) { sendJson(socket, 409, errorJson("CAPTURE_BUSY", "正在读取当前地图，请等待本次读取完成。")); return; }
        try {
            CaptureProfile profile = CaptureProfile.load(context);
            JSONObject map = NativeCapture.capture(context, profile);
            JSONObject probe = new JSONObject();
            probe.put("width", map.getInt("width"));
            probe.put("height", map.getInt("height"));
            probe.put("levelType", map.getJSONObject("source").getInt("levelType"));
            JSONObject response = new JSONObject();
            response.put("map", map);
            response.put("probe", probe);
            sendJson(socket, 200, response);
        } catch (NativeCapture.CaptureError error) {
            sendJson(socket, statusFor(error.code), errorJson(error.code, error.getMessage()));
        } catch (Exception error) {
            sendJson(socket, 500, errorJson("CAPTURE_FAILED", "读取地图失败：" + (error.getMessage() == null ? error.toString() : error.getMessage())));
        } finally {
            captureBusy.set(false);
        }
    }

    private void serveAsset(Socket socket, String path, boolean headOnly) throws IOException {
        if (path == null || path.contains("\0") || path.contains("\\")) { sendJson(socket, 404, errorJson("NOT_FOUND", "文件不存在。")); return; }
        if (path.equals("/")) path = "/index.html";
        if (path.startsWith("/")) path = path.substring(1);
        for (String part : path.split("/")) if (part.equals("..") || part.equals(".")) { sendJson(socket, 404, errorJson("NOT_FOUND", "文件不存在。")); return; }
        byte[] body;
        try { body = AssetUtil.readBytes(context, "www/" + path); }
        catch (IOException error) {
            android.util.Log.w("FullmapVision", "asset not found: www/" + path);
            sendJson(socket, 404, errorJson("NOT_FOUND", "文件不存在。")); return;
        }
        String type = contentType(path);
        StringBuilder header = new StringBuilder();
        header.append("HTTP/1.1 200 OK\r\n");
        header.append("Content-Type: ").append(type).append("\r\n");
        header.append("Content-Length: ").append(body.length).append("\r\n");
        header.append("Cache-Control: ").append(path.endsWith(".html") || path.endsWith(".js") || path.endsWith(".css") ? "no-cache" : "public, max-age=3600").append("\r\n");
        header.append("X-Content-Type-Options: nosniff\r\n");
        header.append("Connection: close\r\n\r\n");
        OutputStream output = socket.getOutputStream();
        output.write(header.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) output.write(body);
        output.flush();
    }

    private static String contentType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static JSONObject errorJson(String code, String message) throws IOException {
        try {
            JSONObject error = new JSONObject();
            error.put("error", code == null ? "READ_FAILED" : code);
            error.put("message", message == null ? "操作失败。" : message);
            return error;
        } catch (Exception impossible) {
            throw new IOException(impossible);
        }
    }

    private void sendJson(Socket socket, int status, JSONObject value) throws IOException {
        byte[] body = value.toString().getBytes(StandardCharsets.UTF_8);
        String reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 405 ? "Method Not Allowed" : status == 409 ? "Conflict" : status == 413 ? "Payload Too Large" : "Internal Server Error";
        StringBuilder header = new StringBuilder();
        header.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        header.append("Content-Type: application/json; charset=utf-8\r\n");
        header.append("Content-Length: ").append(body.length).append("\r\n");
        header.append("Cache-Control: no-store\r\n");
        header.append("X-Content-Type-Options: nosniff\r\n");
        header.append("Connection: close\r\n\r\n");
        OutputStream output = socket.getOutputStream();
        output.write(header.toString().getBytes(StandardCharsets.ISO_8859_1));
        output.write(body);
        output.flush();
    }

    private static int statusFor(String code) {
        if ("ROOT_REQUIRED".equals(code) || "ROOT_UNAVAILABLE".equals(code) || "CAPTURE_UNSUPPORTED".equals(code)) return 403;
        if ("GAME_NOT_RUNNING".equals(code) || "WORLD_NOT_READY".equals(code) || "CAPTURE_BUSY".equals(code) || "GAME_VERSION_UNSUPPORTED".equals(code) || "WORLD_CHANGED".equals(code)) return 409;
        if ("MAP_TOO_LARGE".equals(code)) return 413;
        return 500;
    }
}
