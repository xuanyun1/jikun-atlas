package com.fullmapvision.mobile;

import android.util.Log;

import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runtime RVA auto-detection, ported from the third-party 0.6.5 APK (the
 * "自动探测RVA" button behind issue #9) and adapted to our RootShell API:
 * detect(int pid) takes the pid instead of running pidof itself, so the
 * caller loops over findGamePids(). Detection is side-effect free:
 * detectResult() never writes SharedPreferences; the settings dialog only
 * fills its inputs and the existing Save button persists them.
 *
 * Pipeline: /proc/<pid>/maps yields the libil2cpp r-xp@0 base, the largest
 * rw-p data segment, the global-metadata.dat mapping, and every
 * [anon:scudo:primary] region. The metadata string table gives absolute
 * addresses of "GameApp\0" / "WorldPrefabManager\0"; scanning scudo heap
 * pages for 8-byte words equal to those addresses yields candidate
 * Il2CppClass* (the name field sits at klass+0x10, hence -16). finish()
 * verifies each candidate through two pointer hops -- the mapping line
 * directly after the data segment (the object's klass* slot) and the data
 * segment itself (the statics slot holding the object pointer) -- and
 * reports the slot virtual address minus the library base as the RVA.
 *
 * finish() base pairing re-verified against the dex (call sites at dump
 * lines 13923-13942): the subtrahend register holds the library base saved
 * from the maps r-xp@0 line and the addend is the data segment start, so
 * value = (dataStart + j) - base -- the same coordinate system
 * NativeCapture.findStaticsAt uses (gotAddress = base + rva). The largest
 * positive verified value wins (the bytecode keeps a running max), not the
 * smallest as an earlier pass of this analysis assumed.
 */
final class RvaDetector {
    private static final String TAG = "FullMapVision";
    private static final long MASK = 0x00FFFFFFFFFFFFFFL;
    private static final long PAGE = 4096L;
    private static final long READ_LEN = 16L * 1024 * 1024;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final Pattern MAPS_LINE = Pattern.compile("^([0-9a-fA-F]+)-([0-9a-fA-F]+)\\s+\\S+\\s+([0-9a-fA-F]+)\\s+\\S+\\s+\\d+\\s+(.*)$");

    static final class Result {
        long gameAppRva;
        long worldPrefabRva;
        String gameAppAll;
        String worldPrefabAll;
        String note;
        String error;
    }

    static Result detect(int pid) throws IOException {
        RootShell.openSession();
        try {
            String maps = "";
            for (int attempts = 0; attempts < 20; attempts++) {
                checkCancelled();
                maps = new String(exec("cat /proc/" + pid + "/maps", 20000), StandardCharsets.UTF_8);
                if (maps.contains("/libil2cpp.so")) break;
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            checkCancelled();
            if (!maps.contains("/libil2cpp.so")) {
                throw new IllegalStateException("游戏未进入游戏本体（未加载 libil2cpp），请先进游戏/世界后再试");
            }
            Log.i(TAG, "using pid=" + pid);

            long base = -1;
            long dataStart = -1;
            long dataEnd = -1;
            long mdStart = -1;
            long mdEnd = -1;
            ArrayList<long[]> scudoRegions = new ArrayList<>();
            int matched = 0;
            String sample = "";
            for (String line : maps.split("\n")) {
                String trimmed = line.trim();
                if (trimmed.isEmpty()) continue;
                String[] fields = trimmed.split("\\s+");
                if (fields.length < 5) continue;
                int dash = fields[0].indexOf('-');
                if (dash < 0) continue;
                long start = Long.parseUnsignedLong(fields[0].substring(0, dash), 16);
                long end = Long.parseUnsignedLong(fields[0].substring(dash + 1), 16);
                long offset = Long.parseUnsignedLong(fields[2], 16);
                String path = fields.length >= 6 ? fields[5] : trimmed;
                matched++;
                String name = path.substring(path.lastIndexOf('/') + 1);
                if (name.equals("libil2cpp.so")) {
                    if (sample.isEmpty()) sample = path;
                    if (fields[1].equals("r-xp") && offset == 0) base = start;
                    if (fields[1].equals("rw-p") && end - start > dataEnd - dataStart) {
                        dataStart = start;
                        dataEnd = end;
                    }
                }
                if (path.endsWith("/global-metadata.dat")) {
                    mdStart = start;
                    mdEnd = end;
                }
                if (fields[1].startsWith("rw") && path.contains("[anon:scudo:primary]")) {
                    scudoRegions.add(new long[] { start, end });
                }
            }
            Log.i(TAG, "matched=" + matched + " base=0x" + Long.toHexString(base)
                    + " data=0x" + Long.toHexString(dataStart) + "-0x" + Long.toHexString(dataEnd)
                    + " md=0x" + Long.toHexString(mdStart) + " prim=" + scudoRegions.size()
                    + " sample=" + sample);
            if (base < 0 || dataStart < 0 || mdStart < 0) {
                throw new IllegalStateException("缺少 libil2cpp/metadata 映射 (mapsLen=" + maps.length()
                        + " matched=" + matched + " base=0x" + Long.toHexString(base)
                        + " data=0x" + Long.toHexString(dataStart) + "-0x" + Long.toHexString(dataEnd)
                        + " md=0x" + Long.toHexString(mdStart) + ")");
            }

            // postDataRow: the mapping line directly after the data segment;
            // the object instances (klass* in the first field) live there.
            long postStart = -1;
            long postEnd = -1;
            for (String line : maps.split("\\r?\\n")) {
                Matcher matcher = MAPS_LINE.matcher(line);
                if (!matcher.matches()) continue;
                if (Long.parseUnsignedLong(matcher.group(1), 16) != dataEnd) continue;
                postStart = dataEnd;
                postEnd = Long.parseUnsignedLong(matcher.group(2), 16);
                break;
            }
            if (postStart < 0) throw new IllegalStateException("缺少 libil2cpp .bss");

            byte[] mdBytes = readRange(pid, mdStart, mdEnd - mdStart);
            ArrayList<Long> gameAppNames = findString(mdBytes, mdStart, "GameApp");
            ArrayList<Long> prefabNames = findString(mdBytes, mdStart, "WorldPrefabManager");
            byte[] postBytes = readRange(pid, postStart, postEnd - postStart);
            byte[] rwBytes = readRange(pid, dataStart, dataEnd - dataStart);

            ArrayList<Long> gameAppCandidates = new ArrayList<>();
            ArrayList<Long> prefabCandidates = new ArrayList<>();
            for (long[] region : scudoRegions) {
                checkCancelled();
                long cursor = region[0];
                long regionEnd = region[1];
                if (cursor >= regionEnd) continue;
                while (cursor < regionEnd) {
                    checkCancelled();
                    int chunk = (int) Math.min(READ_LEN, regionEnd - cursor);
                    byte[] bytes = readRange(pid, cursor, chunk);
                    for (int i = 0; i + 8 <= bytes.length; i += 8) {
                        if ((i & 0xFFFFF) == 0) checkCancelled();
                        long word = readLong(bytes, i) & MASK;
                        for (Long name : gameAppNames) {
                            if ((name & MASK) == word) gameAppCandidates.add(cursor + i - 16);
                        }
                        for (Long name : prefabNames) {
                            if ((name & MASK) == word) prefabCandidates.add(cursor + i - 16);
                        }
                    }
                    cursor += chunk;
                }
            }

            Result result = new Result();
            result.note = "base=0x" + Long.toHexString(base) + " scudo=" + scudoRegions.size()
                    + " data=0x" + Long.toHexString(dataStart) + "-0x" + Long.toHexString(dataEnd)
                    + " md=0x" + Long.toHexString(mdStart) + "-" + Long.toHexString(mdEnd)
                    + " post=0x" + Long.toHexString(postStart) + "-" + Long.toHexString(postEnd);
            result.gameAppAll = finish(gameAppCandidates, postBytes, postStart, rwBytes, dataStart, base, true, result);
            result.worldPrefabAll = finish(prefabCandidates, postBytes, postStart, rwBytes, dataStart, base, false, result);
            return result;
        } finally {
            RootShell.closeSession();
        }
    }

    // JSON contract (same shape as the third-party bridge): {ok, gameAppRva,
    // worldPrefabManagerRva, gameAppCandidates, worldPrefabCandidates, note,
    // error?}. ok is true only when the GameApp RVA was found; a value of 0
    // is emitted as null, which Android's JSONObject turns into an absent key.
    // Detection has no persistence side effects: the settings dialog fills its
    // inputs from this JSON and writes SharedPreferences only when the user
    // taps Save. Declared throws Exception like CaptureProfile.statusJson and
    // the NativeCapture JSON builders: the error-path puts sit in the catch
    // block, so a JSONException from them propagates to the caller.
    static String detectResult(int pid) throws Exception {
        JSONObject json = new JSONObject();
        try {
            Result result = detect(pid);
            boolean ok = result.gameAppRva > 0;
            json.put("ok", ok);
            json.put("gameAppRva", result.gameAppRva > 0 ? "0x" + Long.toHexString(result.gameAppRva) : null);
            json.put("worldPrefabManagerRva", result.worldPrefabRva > 0 ? "0x" + Long.toHexString(result.worldPrefabRva) : null);
            json.put("gameAppCandidates", result.gameAppAll);
            json.put("worldPrefabCandidates", result.worldPrefabAll);
            json.put("note", result.note);
        } catch (Exception error) {
            json.put("ok", false);
            json.put("error", error.getMessage() != null ? error.getMessage() : error.toString());
        }
        return json.toString();
    }

    /**
     * Pointer-chain verification for one candidate set. Chain: metadata name
     * N <- Il2CppClass C (a scudo word equal to N; C = word address - 16) <-
     * object P1 (postDataRow slot whose word equals C; an object's first field
     * is its klass*) <- statics slot P2 (data segment slot whose word equals
     * P1). value = P2 virtual address - library base = the RVA
     * NativeCapture.findStaticsAt would read with. Best (largest) positive
     * value wins; the comma-separated list keeps insertion order.
     */
    private static String finish(ArrayList<Long> candidates, byte[] postDataRow, long postDataRowAddr, byte[] rwBytes, long rwAddr, long libraryBase, boolean isGameApp, Result result) {
        ArrayList<Long> verified = new ArrayList<>();
        for (Long candidate : candidates) {
            checkCancelled();
            long masked = candidate & MASK;
            for (int i = 0; i + 8 <= postDataRow.length; i += 8) {
                if ((i & 0xFFFFF) == 0) checkCancelled();
                if ((readLong(postDataRow, i) & MASK) != masked) continue;
                long target = (postDataRowAddr + i) & MASK;
                for (int j = 0; j + 8 <= rwBytes.length; j += 8) {
                    if ((j & 0xFFFFF) == 0) checkCancelled();
                    if ((readLong(rwBytes, j) & MASK) != target) continue;
                    long value = (rwAddr + j) - libraryBase;
                    if (value > 0 && !verified.contains(Long.valueOf(value))) verified.add(Long.valueOf(value));
                }
            }
        }
        long best = -1;
        for (Long value : verified) {
            if (value > best) best = value;
        }
        StringBuilder list = new StringBuilder();
        for (Long value : verified) {
            if (list.length() > 0) list.append(',');
            list.append("0x").append(Long.toHexString(value));
        }
        if (isGameApp) result.gameAppRva = best;
        else result.worldPrefabRva = best;
        return list.toString();
    }

    // Page-aligned batched reads through RootShell.readPages: dd skip takes a
    // page index, so a range start that is not page-aligned needs the leading
    // remainder bytes skipped out of every chunk.
    private static byte[] readRange(int pid, long start, long length) throws IOException {
        byte[] data = new byte[(int) length];
        long end = start + length;
        long cursor = start;
        int offset = 0;
        while (cursor < end) {
            int chunk = (int) Math.min(READ_LEN, end - cursor);
            int remainder = (int) (cursor % PAGE);
            int pageCount = (int) ((remainder + chunk + PAGE - 1) / PAGE);
            RootShell.Result result = RootShell.readPages(pid, new long[] { cursor / PAGE }, new long[] { pageCount }, READ_TIMEOUT_MS);
            byte[] stdout = result.stdout;
            if (stdout == null || stdout.length < remainder + chunk) {
                throw new IllegalStateException("读取不完整 @" + Long.toHexString(cursor));
            }
            System.arraycopy(stdout, remainder, data, offset, chunk);
            offset += chunk;
            cursor += chunk;
        }
        return data;
    }

    private static ArrayList<Long> findString(byte[] data, long addr, String name) {
        byte[] needle = (name + "\u0000").getBytes(StandardCharsets.US_ASCII);
        ArrayList<Long> hits = new ArrayList<>();
        for (int i = 0; i + needle.length <= data.length; i++) {
            int j = 0;
            while (j < needle.length && data[i + j] == needle[j]) j++;
            if (j == needle.length) hits.add(addr + i);
        }
        return hits;
    }

    private static long readLong(byte[] data, int offset) {
        long value = 0;
        for (int shift = 0; shift < 64; shift += 8) {
            value |= (long) (data[offset + shift / 8] & 0xFF) << shift;
        }
        return value;
    }

    private static void checkCancelled() {
        if (Thread.currentThread().isInterrupted()) throw new IllegalStateException("探测已取消");
    }

    private static byte[] exec(String command, long timeoutMs) throws IOException {
        byte[] stdout = RootShell.exec(command, timeoutMs).stdout;
        return stdout == null ? new byte[0] : stdout;
    }
}
