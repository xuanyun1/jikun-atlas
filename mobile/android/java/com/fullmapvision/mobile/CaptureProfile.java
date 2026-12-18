package com.fullmapvision.mobile;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

final class CaptureProfile {
    static final String PREFS = "fullmapvision_capture";
    static final String KEY_RVA = "game_app_rva";
    static final String KEY_PREFAB_RVA = "world_prefab_rva";
    static final String KEY_LIBRARY = "library_name";
    static final long DEFAULT_GAME_APP_RVA = 0x7415240L;
    static final long DEFAULT_PREFAB_RVA = 0x73a6100L;
    static final long DEFAULT_EXPECTED_SEGMENT = 109940736L;
    static final String DEFAULT_LIBRARY = "libil2cpp.so";

    final String name;
    final String label;
    final String libraryName;
    final String note;
    final long gameAppRva;
    final long worldPrefabManagerRva;
    final long expectedSegmentSize;
    final boolean verified;
    final boolean custom;

    private CaptureProfile(String name, String label, String libraryName, String note, long gameAppRva, long worldPrefabManagerRva, long expectedSegmentSize, boolean verified, boolean custom) {
        this.name = name;
        this.label = label;
        this.libraryName = libraryName;
        this.note = note;
        this.gameAppRva = gameAppRva;
        this.worldPrefabManagerRva = worldPrefabManagerRva;
        this.expectedSegmentSize = expectedSegmentSize;
        this.verified = verified;
        this.custom = custom;
    }

    static CaptureProfile load(Context context) {
        String name = "default";
        String label = "桌面版 1.30.1.0（资源 0.0.1.471）已分析结构";
        String library = DEFAULT_LIBRARY;
        String note = "GameApp/WorldPrefabManager 偏移来自 2026-12-18 资源 0.0.1.471 热更后的结构；手机版若版本不同，可在采集结构设置中更新。";
        long gameRva = DEFAULT_GAME_APP_RVA;
        long prefabRva = DEFAULT_PREFAB_RVA;
        long expectedSegment = DEFAULT_EXPECTED_SEGMENT;
        boolean verified = true;
        try {
            JSONObject root = new JSONObject(AssetUtil.readText(context, "config.json"));
            JSONObject capture = root.optJSONObject("capture");
            if (capture != null) {
                String selected = capture.optString("profile", "default");
                JSONObject profiles = capture.optJSONObject("profiles");
                JSONObject profile = profiles == null ? null : profiles.optJSONObject(selected);
                if (profile != null) {
                    name = selected;
                    label = profile.optString("label", label);
                    library = profile.optString("libraryName", library);
                    note = profile.optString("note", note);
                    verified = profile.optBoolean("verified", false);
                    String value = profile.optString("gameAppRva", "");
                    if (validRva(value)) gameRva = parseRva(value);
                    value = profile.optString("worldPrefabManagerRva", "");
                    if (validRva(value)) prefabRva = parseRva(value);
                    expectedSegment = profile.optLong("expectedSegmentSize", expectedSegment);
                }
            }
        } catch (Exception ignored) {}
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean custom = false;
        String overrideRva = prefs.getString(KEY_RVA, null);
        if (validRva(overrideRva)) {
            gameRva = parseRva(overrideRva);
            custom = true;
        }
        String overridePrefab = prefs.getString(KEY_PREFAB_RVA, null);
        if (validRva(overridePrefab)) {
            prefabRva = parseRva(overridePrefab);
            custom = true;
        }
        String overrideLibrary = prefs.getString(KEY_LIBRARY, null);
        if (validLibrary(overrideLibrary)) {
            library = overrideLibrary;
            custom = true;
        }
        if (!validLibrary(library)) library = DEFAULT_LIBRARY;
        if (custom) label = "手机本机自定义结构";
        return new CaptureProfile(name, label, library, note, gameRva, prefabRva, expectedSegment, verified, custom);
    }

    static boolean validRva(String value) {
        return value != null && value.matches("^0[xX][0-9a-fA-F]{1,16}$");
    }

    static long parseRva(String value) {
        return Long.parseUnsignedLong(value.substring(2), 16);
    }

    static boolean validLibrary(String value) {
        return value != null && value.matches("^[A-Za-z0-9_.-]{1,64}$");
    }

    JSONObject statusJson() throws Exception {
        JSONObject result = new JSONObject();
        result.put("name", name);
        result.put("label", label);
        result.put("libraryName", libraryName);
        result.put("gameAppRva", "0x" + Long.toHexString(gameAppRva));
        result.put("worldPrefabManagerRva", "0x" + Long.toHexString(worldPrefabManagerRva));
        result.put("expectedSegmentSize", expectedSegmentSize);
        result.put("verified", verified);
        result.put("note", note);
        return result;
    }
}
