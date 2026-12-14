using System;
using System.IO;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        GameObject gravityTestScene;

        void TestLootGravity(Command command)
        {
            if (command.kind == "fixture")
            {
                if (gravityTestScene != null) Destroy(gravityTestScene);
                gravityTestScene = new GameObject("Isolated gravity test fixture");
                void Box(string name, Vector3 position, Vector3 scale, bool trigger = false, bool meshOnly = false)
                {
                    var shape = GameObject.CreatePrimitive(PrimitiveType.Cube);
                    shape.name = name;
                    shape.transform.SetParent(gravityTestScene.transform, false);
                    shape.transform.position = position;
                    shape.transform.localScale = scale;
                    if (meshOnly)
                    {
                        var collider = shape.GetComponent<Collider>();
                        collider.enabled = false;
                        Destroy(collider);
                        environmentRenderers.Add(shape.GetComponent<MeshRenderer>());
                    }
                    else shape.GetComponent<Collider>().isTrigger = trigger;
                }
                Box("Ground", new Vector3(100, -.1f, 100), new Vector3(12, .2f, 8));
                Box("Table", new Vector3(101, .95f, 100), new Vector3(2, .1f, 2), meshOnly: true);
                Box("Higher shelf", new Vector3(101, 1.7f, 100), new Vector3(1.4f, .1f, 1.4f));
                Box("Overhead roof", new Vector3(101, 3.85f, 100), new Vector3(4, .1f, 4));
                Box("Ignore trigger", new Vector3(101, 1.32f, 100), new Vector3(1.4f, .1f, 1.4f), trigger: true);
                Physics.SyncTransforms();
                return;
            }
            if (!markers.TryGetValue(selectedId, out var marker)) throw new InvalidDataException("No gravity test placement.");
            var anchor = V(command.position, marker.transform.position);
            if (command.kind == "begin") BeginGravityLootDrag(anchor, command.progress);
            else if (command.kind == "move") MoveGravityLoot(marker.transform, anchor);
            else if (command.kind == "release") ClearDragSurfaceColliders();
            else throw new InvalidDataException("Unknown gravity test operation.");
            PositionGizmo();
        }
    }
}

