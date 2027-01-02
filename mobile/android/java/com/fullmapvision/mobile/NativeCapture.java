package com.fullmapvision.mobile;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One-tap, read-only terrain capture for the phone build. It follows the same
 * GameApp -> LevelData -> TileInfo[,] pointer chain as the desktop reader and
 * only opens /proc/<pid>/mem for reading through the user's existing su.
 * Object/marker containers are intentionally not read here.
 */
final class NativeCapture {
    private static final String TAG = "FullMapVision";
    static final String PACKAGE_NAME = "com.tencent.dontstarve";
    static final String DEVICE_ID = "mobile-native";
    static final String DEVICE_NAME = "手机本机";
    private static final long PAGE = 4096L;
    private static final long MAX_READ = 32L * 1024 * 1024;
    private static final int MAX_BATCH_RANGES = 512;
    private static final int MAX_BATCH_PAGES = 2048;
    private static final Pattern MAPS_LINE = Pattern.compile("^([0-9a-fA-F]+)-([0-9a-fA-F]+)\\s+\\S+\\s+([0-9a-fA-F]+)\\s+\\S+\\s+\\d+\\s+(.*)$");
    private static final Pattern PROBE_EXIT = Pattern.compile("PROBE_EXIT=(\\d+)");

    static final class CaptureError extends Exception {
        final String code;

        CaptureError(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static final class Probe {
        long app, data, level, info, bounds, count, width, height, world, room, complex;
        long levelType, worldMapId, isCave, personalSandboxId, master, curPlayModel, difficulty;
        String worldKey;
    }

    private static final class ObjectsResult {
        JSONArray entities = new JSONArray();
        JSONObject entityScope = new JSONObject();
        JSONObject coordinateSystem = new JSONObject();
    }

    private static final class PrefabRecord {
        long id, objectId, namePointer;
        float x, z;
        boolean hasScale;
        float scaleX, scaleY;
    }

    private NativeCapture() {}

    static JSONObject capture(Context context, CaptureProfile profile) throws CaptureError {
        int[] pids = findGamePids();
        CaptureError last = null;
        for (int pid : pids) {
            try {
                return capturePid(context, profile, pid);
            } catch (CaptureError error) {
                last = error;
            }
        }
        throw last != null ? last : new CaptureError("GAME_NOT_RUNNING", "未发现正在运行的游戏进程，请先启动游戏并进入世界。");
    }

    private static JSONObject capturePid(Context context, CaptureProfile profile, int pid) throws CaptureError {
        try {
            long t0 = SystemClock.elapsedRealtime(), t;
            long tPid = SystemClock.elapsedRealtime();
            RootShell.openSession();
            try {
                long base = findLibraryBase(pid, profile.libraryName, profile.expectedSegmentSize);
                t = SystemClock.elapsedRealtime(); long dBase = t - tPid;
                long statics = findStatics(pid, base, profile);
                t = SystemClock.elapsedRealtime(); long dStatics = t - tPid - dBase;
                Probe first = readProbe(context, pid, statics);
                long tProbeOne = SystemClock.elapsedRealtime() - t; t = SystemClock.elapsedRealtime();
                Terrain terrain = readTerrain(pid, first);
                long dTerrain = SystemClock.elapsedRealtime() - t; t = SystemClock.elapsedRealtime();
                ObjectsResult objects = captureObjects(pid, base, profile, first);
                long dObjects = SystemClock.elapsedRealtime() - t; t = SystemClock.elapsedRealtime();
                Probe second = readProbe(context, pid, statics);
                long dProbeTwo = SystemClock.elapsedRealtime() - t; t = SystemClock.elapsedRealtime();
                if (!second.worldKey.equals(first.worldKey)) {
                    throw new CaptureError("WORLD_CHANGED", "采集期间世界已切换，请重试。");
                }
                JSONObject map = buildMap(context, pid, first, terrain, objects);
                long dBuild = SystemClock.elapsedRealtime() - t;
                Log.i(TAG, "CAPTURE_TIMING total=" + (SystemClock.elapsedRealtime() - t0) + " pid=" + (tPid - t0)
                        + " base=" + dBase + " statics=" + dStatics + " probe1=" + tProbeOne + " terrain=" + dTerrain
                        + " objects=" + dObjects + " probe2=" + dProbeTwo + " build=" + dBuild);
                return map;
            } finally {
                RootShell.closeSession();
            }
        } catch (CaptureError error) {
            throw error;
        } catch (Exception error) {
            throw new CaptureError("CAPTURE_FAILED", "读取地图失败：" + (error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage()));
        }
    }

    private static final class Terrain {
        byte[] data;
        String roomId;
        String complexMapId;
    }

    private static RootShell.Result root(String command, long timeoutMs) throws CaptureError {
        RootShell.Result result;
        try {
            result = RootShell.exec(command, timeoutMs);
        } catch (IOException error) {
            throw new CaptureError("ROOT_UNAVAILABLE", "无法执行 su：" + (error.getMessage() == null ? error.toString() : error.getMessage()));
        }
        checkRootResult(result);
        return result;
    }

    private static void checkRootResult(RootShell.Result result) throws CaptureError {
        String error = result.stderr == null ? "" : result.stderr.toLowerCase(Locale.ROOT);
        if (result.exitCode != 0 && (error.contains("permission denied") || error.contains("not allowed") || error.contains("access denied") || error.contains("su: not found") || error.contains("incompatible"))) {
            throw new CaptureError("ROOT_REQUIRED", "未获得 Root 权限，请在 Root 管理器中允许本应用的 su 请求。");
        }
    }

    static int[] findGamePids() throws CaptureError {
        RootShell.Result result = root("pidof " + PACKAGE_NAME, 20000);
        String output = new String(result.stdout, StandardCharsets.UTF_8).trim();
        if (output.isEmpty()) throw new CaptureError("GAME_NOT_RUNNING", "未发现正在运行的游戏进程，请先启动游戏并进入世界。");
        LinkedHashSet<Integer> pids = new LinkedHashSet<>();
        for (String token : output.split("\\s+")) {
            if (!token.matches("\\d+")) continue;
            try {
                int pid = Integer.parseInt(token);
                if (pid > 0) pids.add(pid);
            } catch (NumberFormatException ignored) {
            }
        }
        if (pids.isEmpty()) throw new CaptureError("GAME_NOT_RUNNING", "游戏进程号无效。");
        int[] values = new int[pids.size()];
        int index = 0;
        for (int pid : pids) values[index++] = pid;
        return values;
    }

    private static long findLibraryBase(int pid, String libraryName, long expectedSegmentSize) throws CaptureError {
        RootShell.Result result = root("cat /proc/" + pid + "/maps", 20000);
        if (result.exitCode != 0 && result.stdout.length == 0) throw new CaptureError("GAME_NOT_RUNNING", "游戏进程已退出，请重新进入游戏。");
        String[] lines = new String(result.stdout, StandardCharsets.UTF_8).split("\\r?\\n");
        long best = -1, bestSize = -1;
        for (String line : lines) {
            Matcher matcher = MAPS_LINE.matcher(line);
            if (!matcher.matches()) continue;
            String path = matcher.group(4).trim();
            if (!path.equals(libraryName) && !path.endsWith("/" + libraryName)) continue;
            long start = Long.parseUnsignedLong(matcher.group(1), 16);
            long end = Long.parseUnsignedLong(matcher.group(2), 16);
            long offset = Long.parseUnsignedLong(matcher.group(3), 16);
            if (offset != 0) continue;
            long size = end - start;
            if (size <= 0) continue;
            if (best < 0 || Math.abs(size - expectedSegmentSize) < Math.abs(bestSize - expectedSegmentSize)) {
                best = start;
                bestSize = size;
            }
        }
        if (best < 0) throw new CaptureError("GAME_LIBRARY_NOT_READY", "等待游戏库加载，请先启动游戏。");
        return best;
    }

    private static long findStatics(int pid, long base, CaptureProfile profile) throws CaptureError {
        long[] candidates = {profile.gameAppRva, 0x7421248L, 0x6f38c90L, 0x7412228L, 0x71f9768L, 0x7415240L, 0x6f2cc90L, 0x7411ba8L, 0x7412ad8L};
        CaptureError first = null;
        int tried = 0;
        for (int at = 0; at < candidates.length; at++) {
            long rva = candidates[at];
            if (at > 0 && rva == profile.gameAppRva) continue;
            tried++;
            try {
                return findStaticsAt(pid, base, rva);
            } catch (CaptureError error) {
                if (first == null) first = error;
            }
        }
        // Issue #20: when every candidate fails, report how far the chain got.
        // Structural codes get the "not adapted" wording; any other code keeps
        // its own message so GAME_NOT_RUNNING & friends are not misreported.
        if (first != null) {
            String detail = first.getMessage() == null ? first.toString() : first.getMessage();
            if (first.code.equals("GAME_VERSION_UNSUPPORTED") || first.code.equals("MEMORY_READ_FAILED")
                    || first.code.equals("SHORT_MEMORY_READ") || first.code.equals("PROBE_FAILED")) {
                throw new CaptureError(first.code, "当前游戏版本的结构尚未适配（已试 " + tried + " 个 GameApp RVA，首个错误 " + first.code + "：" + detail + "）。可在“存档 → 采集结构设置”中更新 GameApp RVA。");
            }
            throw new CaptureError(first.code, detail + "（已试 " + tried + " 个 GameApp RVA）");
        }
        throw new CaptureError("GAME_VERSION_UNSUPPORTED", versionMessage());
    }

    private static long findStaticsAt(int pid, long base, long rva) throws CaptureError {
        long gotAddress = base + rva;
        if (Long.compareUnsigned(gotAddress, base) < 0) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "GameApp RVA 超出库地址范围。");
        long got, klass, namePointer, statics;
        String className;
        try {
            got = readLong(pid, gotAddress);
            if (got == 0) throw new CaptureError("WORLD_NOT_READY", "等待游戏初始化，请先进入目标世界。");
            klass = readLong(pid, got);
            if (klass == 0) throw new CaptureError("WORLD_NOT_READY", "等待游戏初始化，请先进入目标世界。");
            namePointer = readLong(pid, klass + 16L);
            className = readCString(pid, namePointer, 64);
            if (!"GameApp".equals(className)) throw new CaptureError("GAME_VERSION_UNSUPPORTED", versionMessage());
            statics = readLong(pid, klass + 184L);
        } catch (CaptureError error) {
            if ("MEMORY_READ_FAILED".equals(error.code) || "SHORT_MEMORY_READ".equals(error.code)) {
                throw new CaptureError("GAME_VERSION_UNSUPPORTED", versionMessage());
            }
            throw error;
        }
        if (statics == 0) throw new CaptureError("WORLD_NOT_READY", "等待游戏初始化，请先进入目标世界。");
        return statics;
    }

    private static String versionMessage() {
        return "当前游戏版本的结构尚未适配。可在“存档 → 采集结构设置”中更新 GameApp RVA。";
    }

    private static byte[] readMemory(int pid, long address, int length) throws CaptureError {
        if (length <= 0) return new byte[0];
        long pageIndex = address / PAGE;
        int offset = (int) (address % PAGE);
        long pages = ((long) offset + length + PAGE - 1) / PAGE;
        long expected = pages * PAGE;
        if (expected > MAX_READ) throw new CaptureError("MAP_TOO_LARGE", "地图数据超过手机一键读取的大小上限。");
        RootShell.Result result;
        try {
            result = RootShell.readPages(pid, new long[]{pageIndex}, new long[]{pages}, 30000);
        } catch (IOException error) {
            throw new CaptureError("ROOT_UNAVAILABLE", "无法执行 su：" + (error.getMessage() == null ? error.toString() : error.getMessage()));
        }
        checkRootResult(result);
        if (result.stdout.length != expected) {
            String error = result.stderr == null ? "" : result.stderr.trim();
            if (error.toLowerCase(Locale.ROOT).contains("permission denied")) throw new CaptureError("ROOT_REQUIRED", "未获得 Root 权限或进程内存不可读。");
            throw new CaptureError("SHORT_MEMORY_READ", "游戏内存读取不完整（" + result.stdout.length + " / " + expected + "），请确认游戏仍停留在目标世界。");
        }
        return java.util.Arrays.copyOfRange(result.stdout, offset, offset + length);
    }

    private static long readLong(int pid, long address) throws CaptureError {
        return readLong(readMemory(pid, address, 8), 0);
    }

    private static long readLong(byte[] buffer, int offset) {
        // Android 15+/KernelSU game pointers can carry a top-byte tag (MTE/TBI);
        // masking it keeps every 64-bit pointer read a usable address (issue #18).
        return ByteBuffer.wrap(buffer, offset, 8).order(ByteOrder.LITTLE_ENDIAN).getLong() & 0x00FFFFFFFFFFFFFFL;
    }

    private static int readInt(byte[] buffer, int offset) {
        return ByteBuffer.wrap(buffer, offset, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
    }

    private static String readCString(int pid, long address, int maxLength) throws CaptureError {
        if (address == 0) throw new CaptureError("WORLD_NOT_READY", "游戏对象尚未就绪。");
        byte[] bytes = readMemory(pid, address, maxLength);
        int end = 0;
        while (end < bytes.length && bytes[end] != 0) end++;
        if (end == bytes.length) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "游戏类名读取失败，结构可能已变化。");
        return new String(bytes, 0, end, StandardCharsets.UTF_8);
    }

    private static int readU16(byte[] buffer, int offset) {
        return (buffer[offset] & 0xff) | ((buffer[offset + 1] & 0xff) << 8);
    }

    private static float readFloat(byte[] buffer, int offset) {
        return Float.intBitsToFloat(readInt(buffer, offset));
    }

    private static String classNameOfObject(int pid, long object) throws CaptureError {
        if (object == 0) return "";
        long klass = readLong(pid, object);
        if (klass == 0) return "";
        long namePointer = readLong(pid, klass + 16L);
        if (namePointer == 0) return "";
        return readCString(pid, namePointer, 128);
    }

    /**
     * Batch reads scattered game-memory ranges. Each batch is one read-only
     * root command containing only dd reads of page ranges; failures are
     * narrowed by binary splitting so one stale object does not abort the map.
     */
    private static byte[][] readManySafe(int pid, long[] addresses, int[] lengths, boolean allowMissing, long timeoutMs) throws CaptureError {
        if (addresses == null || lengths == null || addresses.length != lengths.length) throw new CaptureError("CAPTURE_FAILED", "物件读取参数无效。");
        return readManyRange(pid, addresses, lengths, 0, addresses.length, allowMissing, timeoutMs);
    }

    private static byte[][] readManyRange(int pid, long[] addresses, int[] lengths, int from, int to, boolean allowMissing, long timeoutMs) throws CaptureError {
        int count = to - from;
        if (count <= 0) return new byte[0][];
        if (count > MAX_BATCH_RANGES) {
            int mid = from + count / 2;
            return combineReads(
                    readManyRange(pid, addresses, lengths, from, mid, allowMissing, timeoutMs),
                    readManyRange(pid, addresses, lengths, mid, to, allowMissing, timeoutMs));
        }
        try {
            return readManyOnce(pid, addresses, lengths, from, to, timeoutMs);
        } catch (CaptureError error) {
            if ("ROOT_REQUIRED".equals(error.code) || "ROOT_UNAVAILABLE".equals(error.code)) throw error;
            if (count <= 1) {
                if (allowMissing) return new byte[][]{null};
                throw error;
            }
            int mid = from + count / 2;
            return combineReads(
                    readManyRange(pid, addresses, lengths, from, mid, allowMissing, timeoutMs),
                    readManyRange(pid, addresses, lengths, mid, to, allowMissing, timeoutMs));
        }
    }

    private static byte[][] combineReads(byte[][] left, byte[][] right) {
        byte[][] result = new byte[left.length + right.length][];
        System.arraycopy(left, 0, result, 0, left.length);
        System.arraycopy(right, 0, result, left.length, right.length);
        return result;
    }

    private static byte[][] readManyOnce(int pid, long[] addresses, int[] lengths, int from, int to, long timeoutMs) throws CaptureError {
        TreeSet<Long> pageSet = new TreeSet<>();
        for (int index = from; index < to; index++) {
            long address = addresses[index];
            int length = lengths[index];
            if (address <= 0 || length <= 0 || address > Long.MAX_VALUE - length) throw new CaptureError("SHORT_MEMORY_READ", "物件内存范围无效。");
            long firstPage = address / PAGE;
            long lastPage = (address + length - 1L) / PAGE;
            if (lastPage - firstPage + 1 > MAX_BATCH_PAGES) throw new CaptureError("SHORT_MEMORY_READ", "单次物件读取范围过大。");
            for (long page = firstPage; page <= lastPage; page++) pageSet.add(page);
            if (pageSet.size() > MAX_BATCH_PAGES) throw new CaptureError("SHORT_MEMORY_READ", "单批物件读取页数过多。");
        }
        if (pageSet.isEmpty()) return new byte[to - from][];
        long[] spanStarts = new long[pageSet.size()];
        long[] spanCounts = new long[pageSet.size()];
        long[] spanOutputs = new long[pageSet.size()];
        int spanCount = 0;
        long previousPage = -2L, totalPages = 0;
        for (long page : pageSet) {
            if (spanCount > 0 && page == previousPage + 1) {
                spanCounts[spanCount - 1]++;
            } else {
                spanStarts[spanCount] = page;
                spanCounts[spanCount] = 1;
                spanOutputs[spanCount] = totalPages * PAGE;
                spanCount++;
            }
            previousPage = page;
            totalPages++;
        }
        if (spanCount == 0) return new byte[to - from][];
        spanStarts = java.util.Arrays.copyOf(spanStarts, spanCount);
        spanCounts = java.util.Arrays.copyOf(spanCounts, spanCount);
        spanOutputs = java.util.Arrays.copyOf(spanOutputs, spanCount);
        long expectedLong = totalPages * PAGE;
        if (expectedLong > MAX_BATCH_PAGES * PAGE || expectedLong > Integer.MAX_VALUE) throw new CaptureError("SHORT_MEMORY_READ", "单批物件读取数据过大。");
        int expected = (int) expectedLong;
        RootShell.Result result;
        try {
            result = RootShell.readPages(pid, spanStarts, spanCounts, timeoutMs);
        } catch (IOException error) {
            throw new CaptureError("ROOT_UNAVAILABLE", "无法执行 su：" + (error.getMessage() == null ? error.toString() : error.getMessage()));
        }
        checkRootResult(result);
        if (result.stdout.length != expected) throw new CaptureError("SHORT_MEMORY_READ", "物件内存读取不完整（" + result.stdout.length + " / " + expected + "）。");
        byte[][] output = new byte[to - from][];
        for (int index = from; index < to; index++) {
            int length = lengths[index];
            byte[] bytes = new byte[length];
            long current = addresses[index];
            int written = 0;
            while (written < length) {
                long page = current / PAGE;
                int within = (int) (current % PAGE);
                int span = findSpan(spanStarts, spanCounts, page);
                int take = Math.min(length - written, (int) PAGE - within);
                long offset = spanOutputs[span] + (page - spanStarts[span]) * PAGE + within;
                System.arraycopy(result.stdout, (int) offset, bytes, written, take);
                written += take;
                current += take;
            }
            output[index - from] = bytes;
        }
        return output;
    }

    private static int findSpan(long[] starts, long[] counts, long page) throws CaptureError {
        int low = 0, high = starts.length - 1;
        while (low <= high) {
            int middle = (low + high) >>> 1;
            long start = starts[middle], end = start + counts[middle];
            if (page < start) high = middle - 1;
            else if (page >= end) low = middle + 1;
            else return middle;
        }
        throw new CaptureError("SHORT_MEMORY_READ", "物件内存分页映射失败。");
    }

    private static Probe readProbe(Context context, int pid, long statics) throws CaptureError {
        String template;
        try { template = AssetUtil.readText(context, "probe.sh"); }
        catch (IOException error) { throw new CaptureError("CAPTURE_FAILED", "缺少探测脚本：" + error.getMessage()); }
        String script = template.replace("__PID__", String.valueOf(pid)).replace("__STATICS__", Long.toUnsignedString(statics + 48L));
        RootShell.Result result = root(script, 60000);
        String text = new String(result.stdout, StandardCharsets.UTF_8);
        Matcher exitMatcher = PROBE_EXIT.matcher(text);
        int exitCode = result.exitCode;
        if (exitMatcher.find()) exitCode = Integer.parseInt(exitMatcher.group(1));
        String cleaned = text.replaceAll("PROBE_EXIT=\\d+", "").trim();
        if (exitCode == 43) throw new CaptureError("GAME_NOT_RUNNING", "游戏进程已退出。");
        if (exitCode == 42) throw new CaptureError("WORLD_NOT_READY", "等待游戏进入世界并完成地图加载。");
        if (exitCode != 0) {
            String detail = result.stderr == null ? "" : result.stderr.trim();
            throw new CaptureError("PROBE_FAILED", "只读探测失败" + (detail.isEmpty() ? "（退出码 " + exitCode + "）" : "：" + detail));
        }
        String[] parts = cleaned.split("\\s+");
        if (parts.length != 18) throw new CaptureError("PROBE_FAILED", "地图指针尚未稳定，请稍后重试。");
        for (String part : parts) if (!part.matches("\\d+")) throw new CaptureError("PROBE_FAILED", "地图指针尚未稳定，请稍后重试。");
        Probe probe = new Probe();
        probe.app = Long.parseUnsignedLong(parts[0]);
        probe.data = Long.parseUnsignedLong(parts[1]);
        probe.level = Long.parseUnsignedLong(parts[2]);
        probe.info = Long.parseUnsignedLong(parts[3]);
        probe.bounds = Long.parseUnsignedLong(parts[4]);
        probe.count = Long.parseUnsignedLong(parts[5]);
        probe.width = Long.parseUnsignedLong(parts[6]);
        probe.height = Long.parseUnsignedLong(parts[7]);
        probe.world = Long.parseUnsignedLong(parts[8]);
        probe.room = Long.parseUnsignedLong(parts[9]);
        probe.complex = Long.parseUnsignedLong(parts[10]);
        probe.levelType = Long.parseUnsignedLong(parts[11]);
        probe.worldMapId = Long.parseUnsignedLong(parts[12]);
        probe.isCave = Long.parseUnsignedLong(parts[13]);
        probe.personalSandboxId = Long.parseUnsignedLong(parts[14]);
        probe.master = Long.parseUnsignedLong(parts[15]);
        probe.curPlayModel = Long.parseUnsignedLong(parts[16]);
        probe.difficulty = Long.parseUnsignedLong(parts[17]);
        if (probe.width < 1 || probe.height < 1 || probe.width > 8192 || probe.height > 8192 || probe.count < 1 || probe.count > 4000000 || probe.count != probe.width * probe.height) {
            throw new CaptureError("WORLD_NOT_READY", "等待游戏进入世界并完成地图加载。");
        }
        probe.worldKey = sha256(DEVICE_ID + ":" + pid + ":" + Long.toUnsignedString(probe.level) + ":" + Long.toUnsignedString(probe.info) + ":" + Long.toUnsignedString(probe.world) + ":" + Long.toUnsignedString(probe.room) + ":" + Long.toUnsignedString(probe.complex) + ":" + probe.isCave, true);
        return probe;
    }

    private static Terrain readTerrain(int pid, Probe probe) throws CaptureError {
        byte[] header = readMemory(pid, probe.info, 32);
        long headerCount = readLong(header, 24);
        if (headerCount != probe.count) throw new CaptureError("CAPTURE_FAILED", "二维数组元素总数与边界不一致。");
        long arrayClass = readLong(header, 0);
        if (arrayClass == 0) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "地图数组类型不匹配。");
        String arrayName = readCString(pid, readLong(pid, arrayClass + 16L), 64);
        if (!"TileInfo[,]".equals(arrayName)) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "地图数组类型不匹配，结构可能已变化。");
        byte[] bounds = readMemory(pid, probe.bounds, 32);
        if (readLong(bounds, 0) != probe.width || readLong(bounds, 16) != probe.height) throw new CaptureError("CAPTURE_FAILED", "二维数组边界与地图尺寸不一致。");
        int roomLength = 0, complexLength = 0;
        if (probe.room != 0) roomLength = readInt(readMemory(pid, probe.room, 24), 16);
        if (probe.complex != 0) complexLength = readInt(readMemory(pid, probe.complex, 24), 16);
        if (roomLength < 0 || roomLength > 512 || complexLength < 0 || complexLength > 512) throw new CaptureError("WORLD_NOT_READY", "世界标识尚未稳定，请稍后重试。");
        String roomId = "", complexId = "";
        if (roomLength > 0) roomId = new String(readMemory(pid, probe.room + 20L, roomLength * 2), StandardCharsets.UTF_16LE);
        if (complexLength > 0) complexId = new String(readMemory(pid, probe.complex + 20L, complexLength * 2), StandardCharsets.UTF_16LE);
        long bytes = probe.count * 32L;
        if (bytes > MAX_READ) throw new CaptureError("MAP_TOO_LARGE", "地图数据超过手机一键读取的大小上限。");
        Terrain terrain = new Terrain();
        terrain.data = readMemory(pid, probe.info + 32L, (int) bytes);
        terrain.roomId = roomId;
        terrain.complexMapId = complexId;
        return terrain;
    }

    private static ObjectsResult captureObjects(int pid, long base, CaptureProfile profile, Probe probe) throws Exception {
        ObjectsResult result = new ObjectsResult();
        long t = SystemClock.elapsedRealtime();
        result.coordinateSystem = readCoordinateSystem(pid, probe);
        long dCoordinate = SystemClock.elapsedRealtime() - t; t = SystemClock.elapsedRealtime();
        captureWorldPrefabs(pid, base, profile, result);
        Log.i(TAG, "OBJECTS_TIMING coordinate=" + dCoordinate + " prefabs=" + (SystemClock.elapsedRealtime() - t));
        return result;
    }

    private static JSONObject readCoordinateSystem(int pid, Probe probe) throws Exception {
        long levelManager = readLong(pid, probe.app + 192L);
        long world = readLong(pid, levelManager + 104L);
        String worldClass = classNameOfObject(pid, world);
        long managerOffset;
        if ("HomeWorldMap".equals(worldClass)) managerOffset = 40L;
        else if ("SandBoxWorldMap".equals(worldClass) || "DefaultWorldMap".equals(worldClass)) managerOffset = 16L;
        else throw new CaptureError("GAME_VERSION_UNSUPPORTED", "不支持的 WorldMap 类型：" + (worldClass.isEmpty() ? "未知" : worldClass));
        long manager = readLong(pid, world + managerOffset);
        if (!"WorldMapManager".equals(classNameOfObject(pid, manager))) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "WorldMapManager 类型不匹配。");
        long generator = readLong(pid, manager + 24L);
        if (!"WorldMapGenerator".equals(classNameOfObject(pid, generator))) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "WorldMapGenerator 类型不匹配。");
        byte[] values = readMemory(pid, generator + 16L, 16);
        int width = readInt(values, 0), height = readInt(values, 4), offsetX = readInt(values, 8), offsetY = readInt(values, 12);
        if (width < 1 || height < 1 || width != probe.width || height != probe.height || Math.abs((long) offsetX) > 4096 || Math.abs((long) offsetY) > 4096) {
            throw new CaptureError("CAPTURE_FAILED", "世界坐标生成器与地形尺寸不一致。");
        }
        JSONObject coordinate = new JSONObject();
        coordinate.put("tileSize", 4);
        coordinate.put("originX", -offsetX * 4);
        coordinate.put("originZ", -offsetY * 4);
        coordinate.put("rowOrder", "y*width+x");
        coordinate.put("northDirection", "positive-z");
        coordinate.put("confidence", "native-conversion-validated");
        coordinate.put("note", "坐标使用游戏原生 TileToWorld 公式和当前世界原点；显示朝向仍可与游戏内对照。");
        coordinate.put("width", width);
        coordinate.put("height", height);
        coordinate.put("offsetX", offsetX);
        coordinate.put("offsetY", offsetY);
        coordinate.put("evidence", "WorldMapGenerator.TileToWorld (tile - Offset) * 4; generator fields match terrain dimensions");
        return coordinate;
    }

    private static void captureWorldPrefabs(int pid, long base, CaptureProfile profile, ObjectsResult objects) throws Exception {
        long tw = SystemClock.elapsedRealtime(); long tm;
        long[] rvas = {profile.worldPrefabManagerRva, 0x73b2108L, 0x6f3e2f8L, 0x73a30e8L, 0x71fedd0L, 0x73a6100L, 0x6f322f8L, 0x73a2aa0L, 0x73a39d0L};
        long manager = 0;
        boolean typeMatched = false;
        CaptureError firstError = null;
        for (int index = 0; index < rvas.length; index++) {
            long rva = rvas[index];
            if (index > 0 && rva == profile.worldPrefabManagerRva) continue;
            try {
                long got = readLong(pid, base + rva);
                if (got == 0) continue;
                long klass = readLong(pid, got);
                if (klass == 0) continue;
                String typeName = readCString(pid, readLong(pid, klass + 16L), 128);
                if (!"WorldPrefabManager".equals(typeName)) continue;
                typeMatched = true;
                long statics = readLong(pid, klass + 184L);
                if (statics == 0) continue;
                long candidate = readLong(pid, statics);
                if (candidate == 0) continue;
                if (!"WorldPrefabManager".equals(classNameOfObject(pid, candidate))) continue;
                manager = candidate;
                break;
            } catch (CaptureError error) {
                if (firstError == null) firstError = error;
            }
        }
        if (manager == 0) {
            if (typeMatched) throw new CaptureError("WORLD_NOT_READY", "等待游戏物件缓存初始化，请稍后重试。");
            if (firstError != null) throw firstError;
            throw new CaptureError("GAME_VERSION_UNSUPPORTED", "当前游戏版本的物件结构尚未适配，请在采集结构设置中更新 WorldPrefabManager RVA。");
        }
        tm = SystemClock.elapsedRealtime(); long dManager = tm - tw;
        long list = readLong(pid, manager + 16L);
        if (list == 0) throw new CaptureError("WORLD_NOT_READY", "等待游戏物件列表加载，请稍后重试。");
        if (!"List`1".equals(classNameOfObject(pid, list))) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "物件列表类型不匹配。");
        byte[] listHeader = readMemory(pid, list, 32);
        long items = readLong(listHeader, 16);
        int count = readInt(listHeader, 24);
        if (count < 0 || count > 50000) throw new CaptureError("CAPTURE_FAILED", "物件数量超出支持范围。");
        String capturedAt = Instant.now().toString();
        JSONArray entities = new JSONArray();
        JSONObject skipped = new JSONObject();
        JSONArray containerStats = new JSONArray();
        int[] skippedCounts = new int[5];
        int accepted = 0;
        if (count > 0) {
            if (items == 0) throw new CaptureError("WORLD_NOT_READY", "物件数组尚未初始化，请稍后重试。");
            byte[] itemHeader = readMemory(pid, items, 32);
            long capacity = readLong(itemHeader, 24);
            if (capacity < count) throw new CaptureError("CAPTURE_FAILED", "物件数组容量与数量不一致。");
            byte[] pointers = readMemory(pid, items + 32L, count * 8);
            long firstPointer = readLong(pointers, 0);
            if (firstPointer == 0) throw new CaptureError("WORLD_NOT_READY", "物件记录尚未加载。");
            long recordClass = readLong(pid, firstPointer);
            if (!"PrefabInfo".equals(classNameOfObject(pid, firstPointer))) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "物件元素类型不匹配。");
            byte[] classHeader = readMemory(pid, recordClass, 304);
            int fieldCount = readU16(classHeader, 284);
            if (fieldCount != 14) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "物件字段数量与当前版本不一致（" + fieldCount + "）。");
            byte[] fieldTable = readMemory(pid, readLong(classHeader, 128), fieldCount * 32);
            Map<String, Integer> fields = new HashMap<>();
            long[] fieldNameAddresses = new long[fieldCount];
            int[] fieldNameSizes = new int[fieldCount];
            for (int index = 0; index < fieldCount; index++) {
                fieldNameAddresses[index] = readLong(fieldTable, index * 32);
                fieldNameSizes[index] = 128;
            }
            byte[][] fieldNameBytes = readManySafe(pid, fieldNameAddresses, fieldNameSizes, false, 30000L);
            long dFields = SystemClock.elapsedRealtime() - tm;
            for (int index = 0; index < fieldCount; index++) {
                byte[] raw = fieldNameBytes[index];
                int end = 0;
                while (end < raw.length && raw[end] != 0) end++;
                String fieldName = new String(raw, 0, end, StandardCharsets.UTF_8);
                fields.put(fieldName, readInt(fieldTable, index * 32 + 24));
            }
            int idOffset = requireField(fields, "ID", 16), objectIdOffset = requireField(fields, "ObjID", 20);
            int xOffset = requireField(fields, "X", 24), zOffset = requireField(fields, "Z", 28);
            int prefabOffset = requireField(fields, "Prefab", 40), recycleOffset = requireField(fields, "recycle", 92);
            int scaleOffset = fields.getOrDefault("scale", -1);
            if (scaleOffset < 0 || scaleOffset + 8 > 96) scaleOffset = -1;
            ArrayList<PrefabRecord> records = new ArrayList<>();
            long[] recordAddresses = new long[count];
            int[] recordLengths = new int[count];
            int pointerEntries = 0;
            for (int index = 0; index < count; index++) {
                long pointer = readLong(pointers, index * 8);
                if (pointer == 0) { skippedCounts[0]++; continue; }
                recordAddresses[pointerEntries] = pointer;
                recordLengths[pointerEntries] = 96;
                pointerEntries++;
            }
            byte[][] recordBytes = readManySafe(pid, java.util.Arrays.copyOf(recordAddresses, pointerEntries), java.util.Arrays.copyOf(recordLengths, pointerEntries), true, 90000L);
            long dRecords = SystemClock.elapsedRealtime() - tm;
            for (int at = 0; at < pointerEntries; at++) {
                byte[] record = recordBytes[at];
                if (record == null) { skippedCounts[0]++; continue; }
                if (readLong(record, 0) != recordClass) { skippedCounts[2]++; continue; }
                if ((record[recycleOffset] & 0xff) != 0) { skippedCounts[1]++; continue; }
                float x = readFloat(record, xOffset), z = readFloat(record, zOffset);
                if (!Float.isFinite(x) || !Float.isFinite(z) || Math.abs(x) > 100000 || Math.abs(z) > 100000) { skippedCounts[3]++; continue; }
                long namePointer = readLong(record, prefabOffset);
                if (namePointer == 0) { skippedCounts[4]++; continue; }
                PrefabRecord parsed = new PrefabRecord();
                parsed.id = Integer.toUnsignedLong(readInt(record, idOffset));
                parsed.objectId = Integer.toUnsignedLong(readInt(record, objectIdOffset));
                parsed.x = x;
                parsed.z = z;
                parsed.namePointer = namePointer;
                if (scaleOffset >= 0) {
                    parsed.hasScale = true;
                    parsed.scaleX = readFloat(record, scaleOffset);
                    parsed.scaleY = readFloat(record, scaleOffset + 4);
                }
                records.add(parsed);
            }
            LinkedHashSet<Long> namePointers = new LinkedHashSet<>();
            for (PrefabRecord record : records) namePointers.add(record.namePointer);
            long[] pointerArray = new long[namePointers.size()];
            int pointerCount = 0;
            for (Long pointer : namePointers) pointerArray[pointerCount++] = pointer;
            // Prefab names are almost always shorter than 80 UTF-16 characters.
            // Read the length and characters together; only unusual/long names
            // fall back to the exact length pass. This removes a whole round of
            // 100+ scattered range reads from every capture.
            long[] nameAddresses = new long[pointerCount];
            int[] nameSizes = new int[pointerCount];
            for (int index = 0; index < pointerCount; index++) {
                nameAddresses[index] = pointerArray[index] + 16L;
                nameSizes[index] = 4 + 80 * 2;
            }
            byte[][] rawNames = readManySafe(pid, nameAddresses, nameSizes, true, 90000L);
            Map<Long, String> names = new HashMap<>();
            ArrayList<Long> unresolvedNames = new ArrayList<>();
            for (int index = 0; index < pointerCount; index++) {
                byte[] raw = rawNames[index];
                if (raw == null) { unresolvedNames.add(pointerArray[index]); continue; }
                int characters = readInt(raw, 0);
                if (characters > 0 && characters <= 80 && raw.length >= 4 + characters * 2) {
                    names.put(pointerArray[index], new String(raw, 4, characters * 2, StandardCharsets.UTF_16LE));
                } else if (characters > 80 && characters <= 160) {
                    unresolvedNames.add(pointerArray[index]);
                }
            }
            if (!unresolvedNames.isEmpty()) {
                long[] lengthAddresses = new long[unresolvedNames.size()];
                int[] lengthSizes = new int[unresolvedNames.size()];
                for (int index = 0; index < unresolvedNames.size(); index++) { lengthAddresses[index] = unresolvedNames.get(index) + 16L; lengthSizes[index] = 4; }
                byte[][] lengthBytes = readManySafe(pid, lengthAddresses, lengthSizes, true, 90000L);
                ArrayList<Integer> validIndexes = new ArrayList<>();
                for (int index = 0; index < lengthBytes.length; index++) {
                    byte[] length = lengthBytes[index];
                    if (length == null) continue;
                    int characters = readInt(length, 0);
                    if (characters > 0 && characters <= 160) validIndexes.add(index);
                }
                long[] bodyAddresses = new long[validIndexes.size()];
                int[] bodySizes = new int[validIndexes.size()];
                for (int at = 0; at < validIndexes.size(); at++) {
                    int index = validIndexes.get(at);
                    bodyAddresses[at] = unresolvedNames.get(index) + 20L;
                    bodySizes[at] = readInt(lengthBytes[index], 0) * 2;
                }
                byte[][] bodyBytes = readManySafe(pid, bodyAddresses, bodySizes, true, 90000L);
                for (int at = 0; at < bodyBytes.length; at++) {
                    if (bodyBytes[at] != null) names.put(unresolvedNames.get(validIndexes.get(at)), new String(bodyBytes[at], StandardCharsets.UTF_16LE));
                }
            }
            long dNames = SystemClock.elapsedRealtime() - tm;
            for (PrefabRecord record : records) {
                String prefab = names.get(record.namePointer);
                if (prefab == null || !prefab.matches("[A-Za-z0-9_./-]{1,160}")) { skippedCounts[4]++; continue; }
                JSONObject entity = new JSONObject();
                entity.put("id", "world-prefab-" + record.id + "-" + record.objectId + "-" + prefab + "-" + Math.round(record.x * 100f) + "-" + Math.round(record.z * 100f));
                entity.put("name", prefab);
                entity.put("label", prefab);
                entity.put("type", prefab);
                entity.put("typeLabel", prefab);
                entity.put("prefab", prefab);
                entity.put("iconName", prefab);
                entity.put("x", record.x);
                entity.put("z", record.z);
                String special = specialKind(prefab);
                if (special != null) entity.put("specialKind", special);
                entity.put("source", "world-prefab-cache");
                entity.put("positionConfidence", "native-PrefabInfo-float-fields");
                if ("toadstool_cap".equals(prefab) && record.hasScale) {
                    String state = toadstoolState(record.scaleX, record.scaleY);
                    entity.put("toadstoolState", state);
                    entity.put("toadstoolScale", new JSONArray().put(record.scaleX).put(record.scaleY));
                    entity.put("toadstoolStateAt", capturedAt);
                    if ("empty".equals(state)) entity.put("iconName", "toadstool_hole");
                }
                entities.put(entity);
                accepted++;
            }
            Log.i(TAG, "PREFAB_TIMING manager=" + dManager + " fields=" + dFields + " records=" + dRecords + " names=" + dNames + " total=" + (SystemClock.elapsedRealtime() - tw));
        }
        JSONObject container = new JSONObject();
        container.put("name", "WorldPrefabManager.data");
        container.put("count", count);
        container.put("accepted", accepted);
        containerStats.put(container);
        skipped.put("unreadable", skippedCounts[0]);
        skipped.put("recycled", skippedCounts[1]);
        skipped.put("wrongClass", skippedCounts[2]);
        skipped.put("invalidPosition", skippedCounts[3]);
        skipped.put("missingName", skippedCounts[4]);
        long listAgain = readLong(pid, manager + 16L);
        byte[] listHeaderAgain = readMemory(pid, list, 32);
        if (listAgain != list || readLong(listHeaderAgain, 16) != items || readInt(listHeaderAgain, 24) != count) {
            throw new CaptureError("WORLD_CHANGED", "采集期间物件列表发生变化，请重试。");
        }
        JSONObject scope = new JSONObject();
        scope.put("kind", "world-prefab-cache");
        scope.put("complete", false);
        scope.put("note", "手机一键读取的物件标记来自当前地图层的全局预制体缓存；不包含仅存在于已加载场景的动态物件。");
        scope.put("capturedAt", capturedAt);
        scope.put("containerStats", containerStats);
        scope.put("diagnostics", new JSONArray());
        scope.put("skipped", skipped);
        objects.entities = entities;
        objects.entityScope = scope;
    }

    private static int requireField(Map<String, Integer> fields, String name, int expected) throws CaptureError {
        Integer value = fields.get(name);
        if (value == null || value != expected) throw new CaptureError("GAME_VERSION_UNSUPPORTED", "物件的 " + name + " 字段偏移与当前版本不一致。");
        return value;
    }

    private static String specialKind(String prefab) {
        if (prefab.matches(".*sculpture_(?:rook|knight|bishop)(?:nose|head|body).*")) return "suspicious-marble";
        if (prefab.matches(".*(?:portal|wormhole|teleportato|telebase|cave_entrance|cave_exit).*")) return "teleport";
        if (prefab.matches(".*(?:resurrection|chester_eyebone|pigking|antlion|dragonfly).*")) return "landmark";
        return null;
    }

    private static JSONObject buildMap(Context context, int pid, Probe probe, Terrain terrain, ObjectsResult objects) throws Exception {
        int width = (int) probe.width, height = (int) probe.height, count = (int) probe.count;
        int levelType = (int) probe.levelType;
        boolean inCave = probe.isCave == 1;
        String layer = levelType == 3 ? "home" : inCave ? "underground" : "surface";
        String capturedAt = Instant.now().toString();
        String roomId = terrain.roomId, complexId = terrain.complexMapId;
        if (roomId.isEmpty()) throw new CaptureError("WORLD_NOT_READY", "世界标识尚未稳定，请稍后重试。");

        ByteBuffer data = ByteBuffer.wrap(terrain.data).order(ByteOrder.LITTLE_ENDIAN);
        int[] tiles = new int[count];
        JSONArray roadCells = new JSONArray(), previewCells = new JSONArray();
        Set<Integer> codes = new LinkedHashSet<>();
        int invalidFlags = 0;
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int source = (x * height + y) * 32;
                int value = data.getInt(source);
                int road = data.get(source + 24) & 0xff;
                int preview = data.get(source + 25) & 0xff;
                if (road > 1 || preview > 1) invalidFlags++;
                int index = y * width + x;
                tiles[index] = value;
                codes.add(value);
                if (road == 1) roadCells.put(index);
                if (preview == 1) previewCells.put(index);
            }
        }
        if (invalidFlags > 0) throw new CaptureError("CAPTURE_FAILED", "地形数据字段校验失败，读取内容与布局不一致。");

        Map<Integer, String> groundNames = new HashMap<>();
        JSONArray definitions = new JSONArray(AssetUtil.readText(context, "ground-definitions.json"));
        for (int index = 0; index < definitions.length(); index++) {
            JSONObject item = definitions.getJSONObject(index);
            groundNames.put(item.getInt("value"), item.getString("name"));
        }
        JSONObject palette = new JSONObject();
        int knownGround = 0;
        for (int code : codes) {
            String name = groundNames.get(code);
            if (name != null) knownGround++;
            JSONObject entry = new JSONObject();
            if (name != null) entry.put("name", name);
            entry.put("color", groundColor(name));
            palette.put(String.valueOf(code), entry);
        }
        JSONArray tilesJson = new JSONArray();
        for (int tile : tiles) tilesJson.put(tile);

        String identity = DEVICE_ID + "\n" + roomId + "\n" + levelType + "\n" + probe.worldMapId + (inCave ? "\nunderground" : "");
        String id = sha256(identity, true);
        String layerSuffix = "underground".equals(layer) ? " · 地下" : "surface".equals(layer) ? " · 地表" : "";
        String displayName = (levelType == 3 ? "家园" : levelType == 1 ? "沙盒世界" : "世界") + layerSuffix + " · " + (complexId.isEmpty() ? roomId : complexId);
        String terrainSha256 = sha256(terrain.data);

        JSONObject source = new JSONObject();
        source.put("kind", "runtime-snapshot");
        source.put("type", "runtime-snapshot");
        source.put("deviceId", DEVICE_ID);
        source.put("deviceName", DEVICE_NAME);
        source.put("roomId", roomId);
        source.put("complexMapId", complexId);
        source.put("worldMapId", probe.worldMapId);
        source.put("levelType", levelType);
        source.put("difficulty", probe.difficulty);
        source.put("curPlayModel", probe.curPlayModel);
        source.put("inDSTCave", inCave);
        source.put("personalSandboxId", probe.personalSandboxId);
        source.put("capturedAt", capturedAt);
        source.put("readOnly", true);
        source.put("terrainSha256", terrainSha256);
        if (probe.curPlayModel == 1 && probe.personalSandboxId > 0 && probe.master > 0) {
            String archiveKey = sha256(DEVICE_ID + ":" + probe.master + ":" + probe.personalSandboxId, true);
            source.put("archiveGroupId", sha256(DEVICE_ID + "\n" + archiveKey, true));
        }

        JSONObject coordinateSystem = objects.coordinateSystem;

        JSONObject formatConfidence = new JSONObject();
        formatConfidence.put("terrain", "native-layout-validated");
        formatConfidence.put("elementSize", 32);
        formatConfidence.put("gridOrientation", "inferred-xy");
        formatConfidence.put("dimensionOrder", "xy");
        formatConfidence.put("tileMeaning", "compiled-GROUND-enum");
        formatConfidence.put("entityPositions", "native-world-prefab-fields");
        formatConfidence.put("note", "地形来自手机游戏进程当前已加载的二维数组；物件标记来自当前层全局预制体缓存。");

        JSONObject stats = new JSONObject();
        stats.put("tileTypes", codes.size());
        stats.put("roadTiles", roadCells.length());
        stats.put("previewTiles", previewCells.length());
        stats.put("knownGroundTiles", knownGround);
        stats.put("worldPrefabEntities", objects.entities.length());
        stats.put("entityCount", objects.entities.length());

        JSONArray limitations = new JSONArray();
        limitations.put("地形取自手机游戏进程当时已加载的内存数据。");
        limitations.put("物件标记来自当前层的全局预制体缓存，不包含仅存在于已加载场景的动态物件。");
        limitations.put("快照不包含采集后的服务器变化。");

        JSONObject map = new JSONObject();
        map.put("kind", "snapshot");
        map.put("id", id);
        map.put("name", displayName);
        map.put("label", displayName);
        map.put("capturedAt", capturedAt);
        map.put("width", width);
        map.put("height", height);
        map.put("layer", layer);
        map.put("tiles", tilesJson);
        map.put("palette", palette);
        map.put("entities", objects.entities);
        map.put("entityCount", objects.entities.length());
        map.put("routes", new JSONArray());
        map.put("roadCells", roadCells);
        map.put("previewCells", previewCells);
        map.put("source", source);
        map.put("coordinateSystem", coordinateSystem);
        map.put("formatConfidence", formatConfidence);
        map.put("stats", stats);
        map.put("limitations", limitations);
        map.put("entityScope", objects.entityScope);
        return map;
    }

    private static String groundColor(String name) {
        if (name == null) return "#89967b";
        if ("IMPASSABLE".equals(name)) return "#172b31";
        if (name.contains("OCEAN") || name.contains("BRINE")) return name.contains("SHORE") ? "#467b89" : name.contains("ICE") ? "#a4c5ce" : "#315e73";
        if (name.matches(".*(FOREST|DECIDUOUS|BAMBOO).*")) return "#47674a";
        if (name.matches(".*(MARSH|MUD|FUNGUS|CAVE).*")) return "#77716b";
        if (name.matches(".*(SAVANNA|GRASS|LAWN).*")) return "#8c9a62";
        if (name.matches(".*(DESERT|BEACH|SAND).*")) return "#c5b47e";
        if (name.matches(".*(ICE|SNOW).*")) return "#c0d2d3";
        if (name.matches(".*(ROCK|STONE|PEBBLE).*")) return "#94998f";
        if (name.matches(".*(ROAD|PATH).*")) return "#c7af84";
        if (name.matches(".*(WOOD|CARPET|BRICK|FLOOR|CHECKER|TILE).*")) return "#a59170";
        return "#89967b";
    }

    private static String sha256(String text, boolean truncate) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return hex(digest.digest(text.getBytes(StandardCharsets.UTF_8)), truncate);
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }

    private static String toadstoolState(float x, float y) {
        if (!Float.isFinite(x) || !Float.isFinite(y)) return "unknown";
        if (Math.abs(x) < 1e-6f && Math.abs(y) < 1e-6f) return "empty";
        if (Math.abs(x - 1f) < 1e-6f && Math.abs(y - 1f) < 1e-6f) return "present";
        return "unknown";
    }

    private static String sha256(byte[] data) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return hex(digest.digest(data), false);
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }

    private static String hex(byte[] bytes, boolean truncate) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        String result = builder.toString();
        return truncate ? result.substring(0, 24) : result;
    }
}
