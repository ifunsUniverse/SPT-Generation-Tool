using System;

namespace SptGeneration.Behavior;

public class BehaviorPolicy
{
    public bool Enabled { get; set; }
    public double FriendlyChance { get; set; } = 100;
    public bool GuardEnabled { get; set; } = true;
    public double WarningDistance { get; set; } = 10;
    public double AttackDistance { get; set; } = 5;
    public bool ForgivenessEnabled { get; set; } = true;
    public double ForgivenessSeconds { get; set; } = 60;
    public bool AimWarning { get; set; } = true;
    public bool OfferMeds { get; set; }
    public bool VoiceWarning { get; set; } = true;
    public string AiRelationships { get; set; } = "inherit";
    public static void Validate(BehaviorPolicy p)
    {
        if (p == null || double.IsNaN(p.FriendlyChance) || p.FriendlyChance < 0 || p.FriendlyChance > 100
            || double.IsNaN(p.WarningDistance) || p.WarningDistance < .1 || p.WarningDistance > 200
            || double.IsNaN(p.ForgivenessSeconds) || p.ForgivenessSeconds < 1 || p.ForgivenessSeconds > 3600
            || double.IsNaN(p.AttackDistance) || p.AttackDistance < 0 || p.AttackDistance >= p.WarningDistance
            || (p.AiRelationships != "inherit" && p.AiRelationships != "hostileOtherGroups"))
            throw new ArgumentException("Use a 0–100% friendly chance, and a warning distance larger than the attack distance (up to 200 m).");
    }
}

public enum PlayerDisposition { Friendly, Warning, Hostile }

// Independent of Unity: exact distance boundaries and spawn rolls can be tested offline.
public class GuardGroupState
{
    public int Incidents { get; private set; }
    public bool Hostile => Incidents>=2;
    public double? HiddenSince { get; private set; }
    readonly System.Collections.Generic.HashSet<string> shots=new System.Collections.Generic.HashSet<string>();
    public bool RegisterShot(string shotKey){if(!shots.Add(shotKey))return false;Incidents++;HiddenSince=null;return true;}
    public bool Tick(double now,bool playerVisible,BehaviorPolicy policy){
        if(Incidents==0 || !policy.ForgivenessEnabled)return false;
        if(playerVisible){HiddenSince=null;return false;}
        if(!HiddenSince.HasValue)HiddenSince=now;
        if(now-HiddenSince.Value<policy.ForgivenessSeconds)return false;
        Incidents=0;HiddenSince=null;shots.Clear();return true;
    }
}
public class BehaviorState
{
    public readonly BehaviorPolicy Policy;
    public readonly bool FriendlyRoll;
    public readonly GuardGroupState Group;
    public BehaviorState(BehaviorPolicy policy,bool friendlyRoll,GuardGroupState group){BehaviorPolicy.Validate(policy);Policy=policy;FriendlyRoll=friendlyRoll;Group=group;}
    public PlayerDisposition Evaluate(double distance){
        if(Group.Hostile)return PlayerDisposition.Hostile;
        // A successful friendly roll wins over proximity rules, even inside the attack zone.
        if(FriendlyRoll)return PlayerDisposition.Friendly;
        if(!Policy.GuardEnabled || distance<Policy.AttackDistance)return PlayerDisposition.Hostile;
        return distance<=Policy.WarningDistance?PlayerDisposition.Warning:PlayerDisposition.Friendly;
    }
}
