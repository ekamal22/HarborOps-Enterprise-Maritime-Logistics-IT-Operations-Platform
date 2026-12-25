// Diagnostic only. Loaded with DOTNET_STARTUP_HOOKS into an otherwise unmodified API process, in both telemetry
// modes alike. Writes one JSON line per second to /tmp/g17-probe.jsonl: runtime counters and a breakdown of the
// resident memory of the process by kind. It never reads requests, configuration or business data.
using System.Globalization;
using System.Runtime;
using System.Runtime.CompilerServices;
using System.Text.Json;

internal static class StartupHook
{
    public static void Initialize()
    {
        var collections = Environment.GetEnvironmentVariable("G17_PROBE") == "collections";
        var thread = new Thread(collections ? RunCollections : Run) { IsBackground = true, Name = "g17-probe" };
        thread.Start();
    }

    private static void Run()
    {
        while (true)
        {
            try { File.AppendAllText("/tmp/g17-probe.jsonl", JsonSerializer.Serialize(Sample()) + "\n"); }
            catch (Exception error) { try { File.AppendAllText("/tmp/g17-probe.jsonl", "{\"error\":\"" + error.GetType().Name + "\"}\n"); } catch { } }
            Thread.Sleep(1000);
        }
    }

    // The quiet variant: looks at the collection count every 20 ms and writes one line for each change. Nothing else is
    // read, so the process allocates next to nothing for it.
    private static void RunCollections()
    {
        var last = -1;
        while (true)
        {
            var count = GC.CollectionCount(0);
            if (count != last && count <= 60)
            {
                last = count;
                var gc = GC.GetGCMemoryInfo(GCKind.Any);
                File.AppendAllText("/tmp/g17-probe.jsonl", FormattableString.Invariant(
                    $"{{\"ms\":{(long)(DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds},\"index\":{gc.Index},\"generation\":{gc.Generation},\"concurrent\":{(gc.Concurrent ? 1 : 0)},\"gc1\":{GC.CollectionCount(1)},\"gc2\":{GC.CollectionCount(2)},\"allocated_mib\":{Mib(GC.GetTotalAllocatedBytes())},\"promoted_mib\":{Mib(gc.PromotedBytes)},\"large_mib\":{Mib(gc.GenerationInfo[3].SizeAfterBytes)},\"committed_mib\":{Mib(gc.TotalCommittedBytes)}}}\n"));
            }
            Thread.Sleep(20);
        }
    }

    private static unsafe ulong AddressOf(object value) => (ulong)*(nint*)Unsafe.AsPointer(ref value);

    private static Dictionary<string, object> Sample()
    {
        var gc = GC.GetGCMemoryInfo(GCKind.Any);
        var result = new Dictionary<string, object>
        {
            ["t"] = Environment.TickCount64,
            ["allocated_mib"] = Mib(GC.GetTotalAllocatedBytes()),
            ["heap_mib"] = Mib(GC.GetTotalMemory(false)),
            ["committed_mib"] = Mib(gc.TotalCommittedBytes),
            ["gc0"] = GC.CollectionCount(0), ["gc1"] = GC.CollectionCount(1), ["gc2"] = GC.CollectionCount(2),
            ["server_gc"] = GCSettings.IsServerGC,
            ["methods"] = JitInfo.GetCompiledMethodCount(), ["il_kib"] = JitInfo.GetCompiledILBytes() / 1024,
            ["assemblies"] = AppDomain.CurrentDomain.GetAssemblies().Length,
            ["threads"] = Directory.GetDirectories("/proc/self/task").Length
        };
        for (var generation = 0; generation < gc.GenerationInfo.Length; generation++)
            result["gen" + generation + "_mib"] = Mib(gc.GenerationInfo[generation].SizeAfterBytes);

        // Contiguous anonymous mappings around a live managed object are the reserved GC range.
        var maps = Maps();
        var home = AddressOf(new object());
        var at = maps.FindIndex(m => home >= m.Start && home < m.End);
        int low = at, high = at;
        while (low > 0 && maps[low - 1].End == maps[low].Start && maps[low - 1].Name.Length == 0) low--;
        while (high >= 0 && high < maps.Count - 1 && maps[high].End == maps[high + 1].Start && maps[high + 1].Name.Length == 0) high++;
        var kinds = new Dictionary<string, long>();
        for (var i = 0; i < maps.Count; i++)
        {
            var m = maps[i];
            var kind = at >= 0 && i >= low && i <= high ? "gc_heap"
                : m.Name.Contains("doublemapper", StringComparison.Ordinal) ? "jit_and_loader"
                : m.Name.EndsWith(".dll", StringComparison.Ordinal) ? "managed_dll_files"
                : m.Name.Contains(".so", StringComparison.Ordinal) ? "native_lib_files"
                : m.Name == "[heap]" ? "native_heap"
                : m.Name.Length == 0 ? "anonymous_other" : "other";
            kinds[kind] = kinds.GetValueOrDefault(kind) + m.RssKib;
        }
        foreach (var (kind, kib) in kinds) result["rss_" + kind + "_mib"] = Math.Round(kib / 1024d, 2);
        result["cgroup_mib"] = Mib(Cgroup());
        return result;
    }

    // The figure docker stats prints: current usage minus inactive file cache.
    private static long Cgroup()
    {
        var current = long.Parse(File.ReadAllText("/sys/fs/cgroup/memory.current"), CultureInfo.InvariantCulture);
        foreach (var line in File.ReadLines("/sys/fs/cgroup/memory.stat"))
            if (line.StartsWith("inactive_file ", StringComparison.Ordinal))
                return current - long.Parse(line.AsSpan(14), CultureInfo.InvariantCulture);
        return current;
    }

    private static double Mib(long bytes) => Math.Round(bytes / 1048576d, 2);

    private sealed record Map(ulong Start, ulong End, string Name) { public long RssKib; }

    private static List<Map> Maps()
    {
        var maps = new List<Map>();
        foreach (var line in File.ReadLines("/proc/self/smaps"))
        {
            if (line.StartsWith("Rss:", StringComparison.Ordinal))
                maps[^1].RssKib = long.Parse(line.AsSpan(4).Trim().ToString().Split(' ')[0], CultureInfo.InvariantCulture);
            else if (line.Length > 0 && char.IsAsciiHexDigitLower(line[0]) && line.IndexOf('-') is > 0 and < 17)
            {
                var fields = line.Split(' ', 6, StringSplitOptions.RemoveEmptyEntries);
                var range = fields[0].Split('-');
                maps.Add(new Map(ulong.Parse(range[0], NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                    ulong.Parse(range[1], NumberStyles.HexNumber, CultureInfo.InvariantCulture),
                    fields.Length > 5 ? fields[5].Trim() : ""));
            }
        }
        return maps;
    }
}
