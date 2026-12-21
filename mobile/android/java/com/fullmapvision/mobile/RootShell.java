package com.fullmapvision.mobile;

import android.content.Context;
import android.util.Log;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

final class RootShell {
    private static final String TAG = "FullMapVision";
    static final class Result {
        final int exitCode;
        final byte[] stdout;
        final String stderr;

        Result(int exitCode, byte[] stdout, String stderr) {
            this.exitCode = exitCode;
            this.stdout = stdout;
            this.stderr = stderr;
        }
    }

    private static final String[] CANDIDATES = {
            "su", "/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su",
            "/debug_ramdisk/su", "/data/adb/ksu/bin/su", "/data/adb/magisk/su",
            "/data/adb/apd/su", "/data/adb/ap/bin/su"
    };
    static final String[] KERNELSU_PACKAGES = {"me.weishu.kernelsu", "com.rifsxd.ksunext"};
    private static final String[] MAGISK_PACKAGES = {"com.topjohnwu.magisk"};
    private static final String[] APATCH_PACKAGES = {"me.bmax.apatch"};

    static String managerPackage(Context context) {
        for (String packageName : KERNELSU_PACKAGES) {
            try {
                context.getPackageManager().getPackageInfo(packageName, 0);
                return packageName;
            } catch (Exception ignored) {
            }
        }
        for (String packageName : MAGISK_PACKAGES) {
            try {
                context.getPackageManager().getPackageInfo(packageName, 0);
                return packageName;
            } catch (Exception ignored) {
            }
        }
        for (String packageName : APATCH_PACKAGES) {
            try {
                context.getPackageManager().getPackageInfo(packageName, 0);
                return packageName;
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    // A capture performs hundreds of small pointer/object reads. Starting a new
    // su process for every dd call dominated capture time, so once a working su
    // command is known we keep one read-only shell alive for the whole capture.
    private static final long SESSION_START_TIMEOUT_MS = 8000L;
    private static final long SESSION_MAX_BYTES = 2L * 1024L * 1024L;
    private static final String SESSION_READY = "__FMV_SESSION_READY__";
    private static final String SESSION_END = "__FMV_SESSION_END__";
    private static final String SESSION_EOF = "\u0000FMV_SESSION_EOF";

    private static volatile String lastWorkingCandidate;
    private static final ThreadLocal<Session> SESSION = new ThreadLocal<>();

    private RootShell() {}

    static boolean hasSu() {
        for (String path : CANDIDATES) {
            if (path.equals("su")) continue;
            if (new File(path).exists()) return true;
        }
        try {
            Process process = new ProcessBuilder("sh", "-c", "command -v su").redirectErrorStream(true).start();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            copy(process.getInputStream(), output);
            boolean finished = process.waitFor(5, TimeUnit.SECONDS);
            if (!finished) process.destroyForcibly();
            return finished && process.exitValue() == 0 && !new String(output.toByteArray(), StandardCharsets.UTF_8).trim().isEmpty();
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * MuMu's Android 15 image uses KernelSU instead of a system su binary.
     * KernelSU does not show a per-request dialog: the user must enable the app
     * in KernelSU -> Superuser. Report that manager explicitly so the UI can
     * show the right instructions and open it directly.
     */
    static String rootManager(Context context) {
        String packageName = managerPackage(context);
        if (packageName != null) {
            for (String name : KERNELSU_PACKAGES) if (name.equals(packageName)) return "kernelsu";
            for (String name : MAGISK_PACKAGES) if (name.equals(packageName)) return "magisk";
            for (String name : APATCH_PACKAGES) if (name.equals(packageName)) return "apatch";
        }
        if (new File("/system/xbin/dusk").exists() || new File("/system/bin/dusk").exists()) return "kernelsu";
        return hasSu() ? "su" : null;
    }

    static Result exec(String command, long timeoutMs) throws IOException {
        requireReadOnly(command);
        Session session = SESSION.get();
        if (session != null) {
            try {
                return session.execText(command, timeoutMs);
            } catch (IOException error) {
                closeCurrentSession();
            }
        }
        return execute(command, timeoutMs);
    }

    /**
     * Batched read-only /proc/<pid>/mem access for object capture. Every line
     * is constructed here from numeric values; no calibration or writing is
     * possible through this interface.
     */
    static Result execReadPages(int pid, long[] pageStarts, long[] pageCounts, long timeoutMs) throws IOException {
        validatePageRanges(pid, pageStarts, pageCounts);
        return execute(buildReadPagesScript(pid, pageStarts, pageCounts), timeoutMs);
    }

    /**
     * Same read-only page access as execReadPages, using the capture's persistent
     * root session when one is active. Any session problem is handled by closing
     * that session and falling back to the original one-command su path.
     */
    static Result readPages(int pid, long[] pageStarts, long[] pageCounts, long timeoutMs) throws IOException {
        validatePageRanges(pid, pageStarts, pageCounts);
        long totalBytes = 0L;
        for (long count : pageCounts) totalBytes += count * 4096L;
        Session session = SESSION.get();
        if (session != null && totalBytes > 0L && totalBytes <= SESSION_MAX_BYTES) {
            try {
                byte[] decoded = session.readPages(pid, pageStarts, pageCounts, timeoutMs, totalBytes);
                if (decoded.length == totalBytes) return new Result(0, decoded, "");
            } catch (IOException ignored) {
                // Re-run this read through the established one-shot path below.
            }
            closeCurrentSession();
        }
        return execReadPages(pid, pageStarts, pageCounts, timeoutMs);
    }

    /**
     * Open the speed-up session after a normal root command has already proved
     * that a particular su executable works. Failure is non-fatal: the capture
     * continues with one-command reads.
     */
    static void openSession() {
        if (SESSION.get() != null) return;
        String candidate = lastWorkingCandidate;
        if (candidate == null) return;
        try {
            SESSION.set(new Session(candidate));
            Log.i(TAG, "Root read session ready");
        } catch (IOException | RuntimeException error) {
            Log.w(TAG, "Root read session unavailable; continuing with one-shot su", error);
            SESSION.remove();
        }
    }

    static void closeSession() {
        closeCurrentSession();
    }

    private static void closeCurrentSession() {
        Session session = SESSION.get();
        SESSION.remove();
        if (session != null) session.close();
    }

    private static void validatePageRanges(int pid, long[] pageStarts, long[] pageCounts) throws IOException {
        if (pid <= 0) throw new IOException("无效的游戏进程");
        if (pageStarts == null || pageCounts == null || pageStarts.length == 0 || pageStarts.length != pageCounts.length) throw new IOException("无效的内存读取范围");
        for (int index = 0; index < pageStarts.length; index++) {
            if (pageStarts[index] < 0 || pageCounts[index] <= 0) throw new IOException("无效的内存读取范围");
        }
    }

    private static String buildReadPagesScript(int pid, long[] pageStarts, long[] pageCounts) {
        StringBuilder command = new StringBuilder("set -e\n");
        for (int index = 0; index < pageStarts.length; index++) {
            command.append("dd if=/proc/").append(pid).append("/mem bs=4096 skip=").append(pageStarts[index]).append(" count=").append(pageCounts[index]).append(" status=none\n");
        }
        return command.toString();
    }

    private static Result execute(String command, long timeoutMs) throws IOException {
        IOException last = null;
        for (String candidate : CANDIDATES) {
            Process process;
            try {
                process = new ProcessBuilder(candidate, "-c", command).redirectErrorStream(false).start();
            } catch (IOException error) {
                last = error;
                continue;
            }
            final ByteArrayOutputStream stdout = new ByteArrayOutputStream();
            final ByteArrayOutputStream stderr = new ByteArrayOutputStream();
            Thread outThread = new Thread(() -> {
                try { copy(process.getInputStream(), stdout); } catch (IOException ignored) {}
            }, "root-stdout");
            Thread errThread = new Thread(() -> {
                try { copy(process.getErrorStream(), stderr); } catch (IOException ignored) {}
            }, "root-stderr");
            outThread.setDaemon(true);
            errThread.setDaemon(true);
            outThread.start();
            errThread.start();
            try {
                if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                    process.destroyForcibly();
                    throw new IOException("Root 命令超时");
                }
                outThread.join(2000);
                errThread.join(2000);
                lastWorkingCandidate = candidate;
                return new Result(process.exitValue(), stdout.toByteArray(), new String(stderr.toByteArray(), StandardCharsets.UTF_8));
            } catch (InterruptedException error) {
                process.destroyForcibly();
                Thread.currentThread().interrupt();
                throw new IOException("Root 命令被中断", error);
            }
        }
        throw new IOException("未找到可用的 su，请确认手机已 Root 并在 Root 管理器中授权本应用。" + (last == null || last.getMessage() == null ? "" : "（" + last.getMessage() + "）"));
    }

    /**
     * Only the read-only command families used by NativeCapture may cross the
     * su boundary. No output redirection or dd of= is allowed; the packaged
     * probe script is the only shell program and it only reads /proc.
     */
    private static void requireReadOnly(String command) throws IOException {
        if (command == null || command.indexOf('\0') >= 0) throw new IOException("只读层：无效命令");
        if (command.contains(">") || command.matches("(?s).*\\bof\\s*=.*")) throw new IOException("只读层拒绝可能写入的命令");
        boolean allowed = command.matches("^pidof [A-Za-z0-9_.-]+$")
                || command.matches("^cat /proc/\\d+/maps$")
                || command.matches("^dd if=/proc/\\d+/mem bs=4096 skip=\\d+ count=\\d+ status=none$")
                || command.matches("(?s)^set -e\\r?\\ntrap .*");
        if (!allowed) throw new IOException("只读层拒绝未登记的命令");
    }

    private static void copy(InputStream input, ByteArrayOutputStream output) throws IOException {
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) > 0) output.write(buffer, 0, count);
    }

    /**
     * A single root shell used only to execute validated dd reads. Data comes
     * back as base64 lines so shell errors and binary output can be separated
     * without ever exposing a generic command interface.
     */
    private static final class Session {
        private final Process process;
        private final BufferedWriter input;
        private final BlockingQueue<String> lines = new LinkedBlockingQueue<>();
        private volatile boolean closed;

        Session(String candidate) throws IOException {
            Process started = new ProcessBuilder(candidate, "-c", "sh").redirectErrorStream(false).start();
            this.process = started;
            this.input = new BufferedWriter(new OutputStreamWriter(started.getOutputStream(), StandardCharsets.UTF_8));
            Thread outThread = new Thread(() -> {
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) lines.offer(line);
                } catch (IOException ignored) {
                } finally {
                    lines.offer(SESSION_EOF);
                }
            }, "root-session-stdout");
            Thread errThread = new Thread(() -> {
                byte[] buffer = new byte[4096];
                try (InputStream error = started.getErrorStream()) {
                    while (error.read(buffer) >= 0) { /* drain */ }
                } catch (IOException ignored) {
                }
            }, "root-session-stderr");
            outThread.setDaemon(true);
            errThread.setDaemon(true);
            outThread.start();
            errThread.start();
            try {
                send("echo '" + SESSION_READY + "'\n");
                if (!awaitMarker(SESSION_READY, SESSION_START_TIMEOUT_MS)) throw new IOException("Root 会话未就绪");
            } catch (IOException error) {
                close();
                throw error;
            }
        }

        private synchronized void send(String command) throws IOException {
            input.write(command);
            input.flush();
        }

        private boolean awaitMarker(String marker, long timeoutMs) throws IOException {
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            while (true) {
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0L) return false;
                String line;
                try {
                    line = lines.poll(remaining, TimeUnit.NANOSECONDS);
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Root 会话被中断", error);
                }
                if (line == null) return false;
                if (SESSION_EOF.equals(line)) throw new IOException("Root 会话已退出");
                if (marker.equals(line)) return true;
            }
        }

        private synchronized byte[] readPages(int pid, long[] pageStarts, long[] pageCounts, long timeoutMs, long expectedBytes) throws IOException {
            if (closed) throw new IOException("Root 会话已关闭");
            StringBuilder command = new StringBuilder("(\nset -e\n");
            for (int index = 0; index < pageStarts.length; index++) {
                command.append("dd if=/proc/").append(pid).append("/mem bs=4096 skip=").append(pageStarts[index]).append(" count=").append(pageCounts[index]).append(" status=none\n");
            }
            command.append(") | base64\necho '").append(SESSION_END).append("'\n");
            send(command.toString());

            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            long limitLong = expectedBytes + expectedBytes / 2L + 8192L;
            int limit = (int) Math.min(Integer.MAX_VALUE - 16L, limitLong);
            StringBuilder encoded = new StringBuilder((int) Math.min(Integer.MAX_VALUE - 16L, expectedBytes * 4L / 3L + 4096L));
            while (true) {
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0L) throw new IOException("Root 会话读取超时");
                String line;
                try {
                    line = lines.poll(remaining, TimeUnit.NANOSECONDS);
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Root 会话被中断", error);
                }
                if (line == null) throw new IOException("Root 会话读取超时");
                if (SESSION_EOF.equals(line)) throw new IOException("Root 会话已退出");
                if (SESSION_END.equals(line)) break;
                if (encoded.length() + line.length() > limit) throw new IOException("Root 会话返回了过多数据");
                encoded.append(line);
            }
            try {
                return Base64.getDecoder().decode(encoded.toString());
            } catch (IllegalArgumentException error) {
                throw new IOException("Root 会话返回无效数据", error);
            }
        }

        /**
         * Runs one already-whitelisted read-only command in the warm shell and
         * returns its standard output plus the subshell exit code. The probe
         * script and /proc maps no longer need a fresh su process each time.
         */
        private synchronized Result execText(String command, long timeoutMs) throws IOException {
            if (closed) throw new IOException("Root 会话已关闭");
            String marker = "__FMV_TEXT_DONE_" + System.nanoTime() + "__";
            send("(\n" + command + "\n)\necho '" + marker + "='$?\n");
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            StringBuilder output = new StringBuilder();
            while (true) {
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0L) throw new IOException("Root 会话命令超时");
                String line;
                try {
                    line = lines.poll(remaining, TimeUnit.NANOSECONDS);
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Root 会话被中断", error);
                }
                if (line == null) throw new IOException("Root 会话命令超时");
                if (SESSION_EOF.equals(line)) throw new IOException("Root 会话已退出");
                if (line.startsWith(marker + "=")) {
                    int exitCode;
                    try {
                        exitCode = Integer.parseInt(line.substring(marker.length() + 1));
                    } catch (NumberFormatException error) {
                        exitCode = 1;
                    }
                    return new Result(exitCode, output.toString().getBytes(StandardCharsets.UTF_8), "");
                }
                output.append(line).append('\n');
            }
        }

        private void close() {
            if (closed) return;
            closed = true;
            try {
                input.write("exit\n");
                input.flush();
            } catch (IOException ignored) {
            }
            try {
                if (!process.waitFor(250, TimeUnit.MILLISECONDS)) {
                    process.destroy();
                    if (!process.waitFor(750, TimeUnit.MILLISECONDS)) process.destroyForcibly();
                }
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                process.destroy();
            }
            try {
                input.close();
            } catch (IOException ignored) {
            }
        }
    }
}
