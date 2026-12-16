package com.fullmapvision.mobile;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

final class RootShell {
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

    static Result exec(String command, long timeoutMs) throws IOException {
        requireReadOnly(command);
        return execute(command, timeoutMs);
    }

    /**
     * Batched read-only /proc/<pid>/mem access for object capture. Every line
     * is constructed here from numeric values; no calibration or writing is
     * possible through this interface.
     */
    static Result execReadPages(int pid, long[] pageStarts, long[] pageCounts, long timeoutMs) throws IOException {
        if (pid <= 0) throw new IOException("无效的游戏进程");
        if (pageStarts == null || pageCounts == null || pageStarts.length == 0 || pageStarts.length != pageCounts.length) throw new IOException("无效的内存读取范围");
        StringBuilder command = new StringBuilder("set -e\n");
        for (int index = 0; index < pageStarts.length; index++) {
            if (pageStarts[index] < 0 || pageCounts[index] <= 0) throw new IOException("无效的内存读取范围");
            command.append("dd if=/proc/").append(pid).append("/mem bs=4096 skip=").append(pageStarts[index]).append(" count=").append(pageCounts[index]).append(" status=none\n");
        }
        return execute(command.toString(), timeoutMs);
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
}
