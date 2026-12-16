import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.EnumSet;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * Build-time packaging helper. aapt2 on Windows can emit asset paths with
 * backslash separators, which Android's AssetManager cannot resolve. This tool
 * repackages the linked APK with normalized "/" asset names, adds classes.dex,
 * and preserves STORED entries (notably resources.arsc) for later zipalign.
 */
public final class PackageTool {
    public static void main(String[] args) throws Exception {
        if (args.length != 4) throw new IllegalArgumentException("Usage: PackageTool <base.apk> <classes.dex> <assetsDir> <output.apk>");
        Path base = Paths.get(args[0]);
        Path dex = Paths.get(args[1]);
        Path assets = Paths.get(args[2]);
        Path output = Paths.get(args[3]);
        if (!Files.isRegularFile(base)) throw new IOException("Missing base APK: " + base);
        if (!Files.isRegularFile(dex)) throw new IOException("Missing classes.dex: " + dex);
        if (!Files.isDirectory(assets)) throw new IOException("Missing assets directory: " + assets);
        Set<String> directories = new HashSet<>();
        try (ZipFile zip = new ZipFile(base.toFile());
             ZipOutputStream out = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(output.toFile())))) {
            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName().replace('\\', '/');
                if (name.equals("classes.dex") || name.startsWith("assets/")) continue;
                if (entry.isDirectory()) {
                    if (name.endsWith("/")) addDirectory(out, name, directories);
                    continue;
                }
                addParents(out, name, directories);
                ZipEntry copy = new ZipEntry(name);
                copy.setTime(entry.getTime());
                if (entry.getMethod() == ZipEntry.STORED) {
                    byte[] data = readAll(zip.getInputStream(entry));
                    copy.setMethod(ZipEntry.STORED);
                    copy.setSize(data.length);
                    copy.setCompressedSize(data.length);
                    CRC32 crc = new CRC32();
                    crc.update(data);
                    copy.setCrc(crc.getValue());
                    out.putNextEntry(copy);
                    out.write(data);
                    out.closeEntry();
                } else {
                    out.putNextEntry(copy);
                    try (InputStream input = zip.getInputStream(entry)) { pipe(input, out); }
                    out.closeEntry();
                }
            }
            addDirectory(out, "assets/", directories);
            addAssets(assets, assets, out, directories);
            addParents(out, "classes.dex", directories);
            ZipEntry dexEntry = new ZipEntry("classes.dex");
            out.putNextEntry(dexEntry);
            try (InputStream input = Files.newInputStream(dex)) { pipe(input, out); }
            out.closeEntry();
        }
    }

    private static void addAssets(Path root, Path directory, ZipOutputStream out, Set<String> directories) throws IOException {
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(directory)) {
            for (Path path : stream) {
                String relative = root.relativize(path).toString().replace(File.separatorChar, '/');
                if (Files.isDirectory(path)) {
                    addDirectory(out, "assets/" + relative + "/", directories);
                    addAssets(root, path, out, directories);
                } else if (Files.isRegularFile(path)) {
                    String name = "assets/" + relative;
                    addParents(out, name, directories);
                    ZipEntry entry = new ZipEntry(name);
                    entry.setTime(Files.getLastModifiedTime(path).toMillis());
                    out.putNextEntry(entry);
                    try (InputStream input = Files.newInputStream(path)) { pipe(input, out); }
                    out.closeEntry();
                }
            }
        }
    }

    private static void addParents(ZipOutputStream out, String name, Set<String> directories) throws IOException {
        int index = name.indexOf('/');
        while (index >= 0) {
            addDirectory(out, name.substring(0, index + 1), directories);
            index = name.indexOf('/', index + 1);
        }
    }

    private static void addDirectory(ZipOutputStream out, String name, Set<String> directories) throws IOException {
        if (!directories.add(name)) return;
        out.putNextEntry(new ZipEntry(name));
        out.closeEntry();
    }

    private static void pipe(InputStream input, java.io.OutputStream output) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int count;
        while ((count = input.read(buffer)) > 0) output.write(buffer, 0, count);
    }

    private static byte[] readAll(InputStream input) throws IOException {
        java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
        try (InputStream stream = input) { pipe(stream, output); }
        return output.toByteArray();
    }
}
