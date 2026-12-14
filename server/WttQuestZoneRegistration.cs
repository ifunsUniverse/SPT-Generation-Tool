using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.DI;
using SPTarkov.Server.Core.Helpers.Server;

namespace SptGeneration;

/// <summary>Publishes our standalone, map-filtered quest triggers to installed WTT CommonLib.</summary>
[Injectable(TypePriority = OnLoadOrder.Preload + 110)]
public class WttQuestZoneRegistration(ISptLogger<WttQuestZoneRegistration> logger, ModHelper modHelper, IServiceProvider services) : IOnLoad
{
    public async Task OnLoadAsync(CancellationToken cancellationToken)
    {
        var owner = Assembly.GetExecutingAssembly();
        var modPath = modHelper.GetAbsolutePathToModFolder(owner);
        var relativeFolder = Path.Combine("db", "CustomQuestZones", "SPT-Generation");
        var zonesPath = Path.Combine(modPath, relativeFolder, "zones.json");
        if (!File.Exists(zonesPath)) return;

        string? hash = null;
        bool registered = false;
        int count = 0;
        try
        {
            var bytes = await File.ReadAllBytesAsync(zonesPath, cancellationToken);
            hash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            using var json = JsonDocument.Parse(bytes);
            count = json.RootElement.GetArrayLength();
            if (count > 0)
            {
                // Stay optional: ordinary items, traders and raids work without WTT installed.
                var type = AppDomain.CurrentDomain.GetAssemblies()
                    .Where(assembly => assembly.GetName().Name == "WTT-ServerCommonLib")
                    .Select(assembly => assembly.GetType("WTTServerCommonLib.Services.WTTCustomQuestZoneService", throwOnError: false))
                    .FirstOrDefault(candidate => candidate != null);
                if (type == null)
                    throw new InvalidOperationException("Install the WTT ServerCommonLib and ClientCommonLib to activate quest zones.");
                var registry = services.GetService(type) ?? throw new InvalidOperationException("WTT's quest zone service is not registered.");
                var load = type.GetMethod("CreateCustomQuestZones", [typeof(Assembly), typeof(string)]);
                if (load?.Invoke(registry, [owner, relativeFolder]) is not Task task)
                    throw new InvalidOperationException("The installed WTT CommonLib has an unsupported quest zone service.");
                await task;
                // WTT logs and skips malformed files instead of failing its Task; verify
                // that all of our IDs are actually present before acknowledging the revision.
                var read = type.GetMethod("GetZones", BindingFlags.Instance | BindingFlags.NonPublic);
                if (read?.Invoke(registry, null) is not System.Collections.IEnumerable active)
                    throw new InvalidOperationException("The installed WTT CommonLib could not confirm registration.");
                var ids = active.Cast<object>().Select(zone => zone.GetType().GetProperty("ZoneId")?.GetValue(zone) as string)
                    .ToHashSet(StringComparer.Ordinal);
                if (json.RootElement.EnumerateArray().Any(entry => !ids.Contains(entry.GetProperty("ZoneId").GetString())))
                    throw new InvalidDataException("Not all saved quest zones were registered by WTT.");
                logger.Success($"[SPT Generation] Registered {count} WTT quest zones.");
            }
            registered = true;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception error)
        {
            logger.Warning($"[SPT Generation] WTT quest zones were not activated: {error.GetBaseException().Message}");
        }

        if (hash == null) return;
        var receipt = Path.Combine(modPath, "wtt-quest-zones-status.json");
        var temporary = receipt + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(new { sha256 = hash, count, registered }), cancellationToken);
            File.Move(temporary, receipt, true);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception error) { logger.Warning($"[SPT Generation] Could not record WTT quest zone status: {error.Message}"); }
        finally { try { File.Delete(temporary); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
    }
}