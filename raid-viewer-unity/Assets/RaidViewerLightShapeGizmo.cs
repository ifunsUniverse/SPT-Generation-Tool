using System;
using UnityEngine;

namespace SptGeneration.RaidViewer
{
    public sealed partial class RaidViewer
    {
        string activeLightShapeId = "";
        bool draggingLightAngle, testingLightShape;
        float startLightRange, startLightAngle, lightShapePixelsPerUnit;
        Vector2 lightShapePointer, lightShapeTangent;
        readonly bool lightTestEnabled = System.Environment.GetEnvironmentVariable("SPT_RAID_VIEWER_TEST_INPUT") == "1";
        static readonly Color lightAngleColor = new Color(.45f,.91f,1f,.88f);
        static readonly Color lightRangeColor = new Color(1f,.78f,.32f,.90f);
        static readonly Vector3[] lightShapeDirections = {
            Vector3.right, Vector3.left, Vector3.up, Vector3.down, Vector3.forward, Vector3.back
        };
        // A spot's reach is measured from the bulb. Use a spherical rim so
        // widening the beam doesn't falsely extend the edges past its range.
        static Vector3 SpotRim(Transform t, int quadrant, float halfDegrees)
        {
            var blend = halfDegrees * Mathf.Deg2Rad;
            var side = quadrant == 0 ? t.right : quadrant == 1 ? t.up : quadrant == 2 ? -t.right : -t.up;
            return t.forward * Mathf.Cos(blend) + side * Mathf.Sin(blend);
        }

        bool TryShapeLight(out Light light)
        {
            light = null;
            return view != null && !cameraControl && gizmoRoot != null && gizmoRoot.activeInHierarchy &&
                !string.IsNullOrEmpty(selectedAuthoredLightId) && authoredLightInstances.TryGetValue(selectedAuthoredLightId,out light) &&
                light != null && light.gameObject.activeInHierarchy;
        }

        Rect LightShapeRect()
        {
            float left = hierarchyOpen ? hierarchyRect.xMax : 36f, right = inspectorOpen ? inspectorRect.xMin : Screen.width - 36f;
            return Rect.MinMaxRect(left,sceneHeaderRect.yMax,right,editorFooterRect.yMin);
        }

        bool LightShapeHandle(Light light,bool angle,int i,out Vector3 world,out Vector3 step)
        {
            var t = light.transform;
            if (!angle)
            {
                if(light.type == LightType.Spot && i != 0) { world=step=Vector3.zero; return false; }
                var dir = light.type == LightType.Spot ? t.forward : lightShapeDirections[i];
                world = t.position + dir * light.range;
                step = world + dir * .5f;
                return true;
            }
            if(light.type != LightType.Spot || i >= 4) { world=step=Vector3.zero; return false; }
            world = t.position + SpotRim(t,i,light.spotAngle * .5f) * light.range;
            step = t.position + SpotRim(t,i,(light.spotAngle + 1) * .5f) * light.range;
            return true;
        }

        bool ProjectShapeHandle(Light light,Vector3 world,out Vector3 at)
        {
            at=view.WorldToScreenPoint(world);
            var pivot=view.WorldToScreenPoint(light.transform.position);
            return at.z > .15f && LightShapeRect().Contains(new Vector2(at.x,Screen.height-at.y)) &&
                Vector2.Distance(pivot,at)>24f;
        }

        float[] LightTestHandle(bool angle)
        {
            if(!TryShapeLight(out var light)) return null;
            for(int i=0;i<6;i++)
                if(LightShapeHandle(light,angle,i,out var world,out _) && ProjectShapeHandle(light,world,out var at))
                    return new[] { at.x/Screen.width,at.y/Screen.height };
            return null;
        }

        bool StartLightShape(Vector2 pointer)
        {
            if (!TryShapeLight(out var light) || EditorModalOpen || dragging ||
                !string.IsNullOrEmpty(placingAuthoredLightId)) return false;
            var best=11f*11f;
            bool found=false;
            for(int kind=0;kind<2;kind++) for(int i=0;i<6;i++)
            {
                bool angle=kind==1;
                if(!LightShapeHandle(light,angle,i,out var world,out var step) || !ProjectShapeHandle(light,world,out var at)) continue;
                var d=((Vector2)at-pointer).sqrMagnitude;
                if(d>=best)continue;
                best=d;found=true;draggingLightAngle=angle;
                lightShapeTangent=(Vector2)(view.WorldToScreenPoint(step)-at);
                lightShapePixelsPerUnit=Mathf.Max(1.5f,lightShapeTangent.magnitude*(angle?1f:2f));
                if(lightShapeTangent.sqrMagnitude<1f)lightShapeTangent=Vector2.up;
                else lightShapeTangent.Normalize();
            }
            if(!found)return false;
            activeLightShapeId=selectedAuthoredLightId;
            lightShapePointer=pointer;
            startLightRange=light.range; startLightAngle=light.spotAngle; dragging=true;
            return true;
        }

        void DragLightShape(Vector2 pointer)
        {
            if (string.IsNullOrEmpty(activeLightShapeId) || !authoredLightInstances.TryGetValue(activeLightShapeId,out var light) || light==null) return;
            var delta=Vector2.Dot(pointer-lightShapePointer,lightShapeTangent)/lightShapePixelsPerUnit;
            if(draggingLightAngle) light.spotAngle=Mathf.Clamp(startLightAngle+delta,1f,179f);
            else light.range=Mathf.Clamp(startLightRange+delta,.25f,100f);
        }

        bool EndLightShape(bool commit)
        {
            if(string.IsNullOrEmpty(activeLightShapeId))return false;
            var id=activeLightShapeId;activeLightShapeId="";testingLightShape=false;dragging=false;
            if(!authoredLightInstances.TryGetValue(id,out var light)||light==null)return true;
            if(!commit){light.range=startLightRange;light.spotAngle=startLightAngle;return true;}
            if(SelectedAuthoredLight is AuthoredLightMirror data && data.id==id &&
                (Mathf.Abs(light.range-startLightRange)>.0005f || Mathf.Abs(light.spotAngle-startLightAngle)>.0005f))
            {
                var next=JsonUtility.FromJson<AuthoredLightMirror>(JsonUtility.ToJson(data));
                next.range=light.range;next.spotAngle=light.spotAngle;UpsertAuthoredLight(next);
            }
            return true;
        }

        bool UpdateLightShapeGizmo()
        {
            if(!string.IsNullOrEmpty(activeLightShapeId))
            {
                if(testingLightShape)return true;
                if(Input.GetKeyDown(KeyCode.Escape))return EndLightShape(false);
                if(Input.GetMouseButtonUp(0)||!Input.GetMouseButton(0))return EndLightShape(true);
                DragLightShape(Input.mousePosition);return true;
            }
            return Input.GetMouseButtonDown(0) && !IsOverUi() && StartLightShape(Input.mousePosition);
        }

        void ApplyLightShapeTestPointer(string phase,Vector2 pointer)
        {
            if(phase=="begin")
            {
                if(!StartLightShape(pointer))throw new InvalidOperationException("No shape handle at this pointer.");
                testingLightShape=true;
            }
            else if(phase=="drag")DragLightShape(pointer);
            else if(phase=="commit"||phase=="cancel")EndLightShape(phase=="commit");
            else throw new InvalidOperationException("Unknown shape phase.");
        }

        void DrawLightShapeGizmo()
        {
            if(EditorModalOpen || Event.current.type != EventType.Repaint || !TryShapeLight(out var light))return;
            var clip=LightShapeRect();
            if(clip.width<=0 || clip.height<=0)return;
            GUI.BeginGroup(clip);
            var tint=GUI.color;
            var cameraForward=view.transform.forward;
            var cameraPos=view.transform.position;
            var front=Mathf.Max(.15f,view.nearClipPlane+.05f);
            Vector2 At(Vector3 p){var v=view.WorldToScreenPoint(p);return new Vector2(v.x-clip.x,Screen.height-v.y-clip.y);}
            void Line(Vector3 a,Vector3 b,float width=1f)
            {
                float da=Vector3.Dot(a-cameraPos,cameraForward), db=Vector3.Dot(b-cameraPos,cameraForward);
                if(da<front&&db<front)return;
                if(da<front)a=Vector3.Lerp(a,b,(front-da)/(db-da));
                if(db<front)b=Vector3.Lerp(b,a,(front-db)/(Mathf.Max(front,da)-db));
                var p=At(a);var q=At(b);var d=q-p;
                var matrix=GUI.matrix;
                GUIUtility.RotateAroundPivot(Mathf.Atan2(d.y,d.x)*Mathf.Rad2Deg,p);
                GUI.DrawTexture(new Rect(p.x,p.y,d.magnitude,width),Texture2D.whiteTexture);
                GUI.matrix=matrix;
            }
            var t=light.transform;var pivot=t.position;
            void Ring(Vector3 center,Vector3 u,Vector3 v,float radius)
            {
                const int sides=40;
                var last=center+u*radius;
                for(int i=1;i<=sides;i++)
                {
                    var angle=i*(Mathf.PI*2f/sides);
                    var next=center+radius*(Mathf.Cos(angle)*u+Mathf.Sin(angle)*v);
                    Line(last,next);
                    last=next;
                }
            }
            GUI.color=new Color(1f,.77f,.3f,.44f);
            if(light.type==LightType.Spot)
            {
                var half=light.spotAngle*.5f;
                var rim=pivot+t.forward*(Mathf.Cos(half*Mathf.Deg2Rad)*light.range);
                Ring(rim,t.right,t.up,Mathf.Sin(half*Mathf.Deg2Rad)*light.range);
                for(int i=0;i<4;i++)Line(pivot,pivot+SpotRim(t,i,half)*light.range);
                GUI.color=lightRangeColor;Line(pivot,pivot+t.forward*light.range,1.5f);
            }
            else
            {
                Ring(pivot,Vector3.right,Vector3.up,light.range);
                Ring(pivot,Vector3.right,Vector3.forward,light.range);
                Ring(pivot,Vector3.up,Vector3.forward,light.range);
            }
            var mouse=Input.mousePosition;
            string hovered=null;
            for(int kind=0;kind<2;kind++) for(int i=0;i<6;i++)
            {
                bool angle=kind==1;
                if(!LightShapeHandle(light,angle,i,out var world,out _) || !ProjectShapeHandle(light,world,out var at))continue;
                var p=At(world);
                GUI.color=angle?lightAngleColor:lightRangeColor;
                GUI.DrawTexture(new Rect(p.x-3.5f,p.y-3.5f,7,7),Texture2D.whiteTexture);
                if(((Vector2)mouse-(Vector2)at).sqrMagnitude<=121f)hovered=angle?"Drag to change cone width":"Drag to change light range";
            }
            GUI.color=tint;
            if(hovered!=null)GUI.Label(new Rect(mouse.x-clip.x+12,Screen.height-mouse.y-clip.y-26,235,23),hovered,selectedStyle);
            GUI.EndGroup();
        }
    }
}
