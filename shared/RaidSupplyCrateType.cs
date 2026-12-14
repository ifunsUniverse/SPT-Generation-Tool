namespace SptGeneration;

internal static class RaidSupplyCrateType
{
    internal const string Medical = "5d6fe50986f77449d97f7463";
    internal const string Technical = "5d6fd45b86f774317075ed43";
    internal const string Ration = "5d6fd13186f77424ad2a8c69";

    internal static string TemplateFor(string type) => type switch
    {
        "medical" => Medical, "technical" => Technical, "ration" => Ration, _ => ""
    };

    internal static bool IsSupplyCrate(string root, string template) =>
        (template is Medical or Technical or Ration) &&
        System.Text.RegularExpressions.Regex.IsMatch(root, @"^container_supplyBox_opened(?:(?:\s*\(\d+\))+|[_ ]\d+)?$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
}
