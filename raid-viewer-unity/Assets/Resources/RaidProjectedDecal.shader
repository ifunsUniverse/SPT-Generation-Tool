
Shader "SPT/Raid Projected Decal"
{
    Properties { _MainTex ("Atlas", 2D) = "white" {} }
    SubShader
    {
        Tags { "Queue"="Transparent-20" "RenderType"="Transparent" "IgnoreProjector"="True" "ForceNoShadowCasting"="True" }
        Pass
        {
            Cull Front
            ZWrite Off
            ZTest Always
            Blend SrcAlpha OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"
            UNITY_DECLARE_DEPTH_TEXTURE(_CameraDepthTexture);
            sampler2D _MainTex;
            float4 _MainTex_ST, _AtlasRect, _DecalTint, _DecalFade;

            struct v2f { float4 pos : SV_POSITION; float4 screen : TEXCOORD0; float3 ray : TEXCOORD1; };
            v2f vert(appdata_base input)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(input.vertex);
                o.screen = ComputeScreenPos(o.pos);
                o.ray = UnityObjectToViewPos(input.vertex);
                return o;
            }
            fixed4 frag(v2f i) : SV_Target
            {
                float depth = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE_PROJ(_CameraDepthTexture, UNITY_PROJ_COORD(i.screen)));
                float3 viewPoint = (i.ray / max(-i.ray.z, .0001)) * depth;
                float3 world = mul(unity_CameraToWorld, float4(viewPoint.xy, -viewPoint.z, 1)).xyz;
                float3 local = mul(unity_WorldToObject, float4(world, 1)).xyz;
                float3 surface = normalize(cross(ddy(world), ddx(world)));
                float3 decalUp = normalize(mul((float3x3)unity_ObjectToWorld, float3(0,1,0)));
                float facing = abs(dot(surface, decalUp));
                clip(.501 - max(max(abs(local.x), abs(local.y)), abs(local.z)));
                clip(_ProjectionParams.z - depth - .5);
                float edgeDistance = .5 - max(abs(local.x), abs(local.z));
                float edge = _DecalFade.z <= .001 ? 1 : saturate(edgeDistance / max(.001,_DecalFade.z * .5));
                float alpha = saturate((facing - max(.015, _DecalFade.x)) * max(1,_DecalFade.y));
                float2 uv = lerp(_AtlasRect.xy, _AtlasRect.zw, local.xz + .5);
                uv = uv * _MainTex_ST.xy + _MainTex_ST.zw;
                fixed4 c = tex2D(_MainTex, uv);
                return fixed4(c.rgb * _DecalTint.rgb, saturate(c.a * _DecalTint.a * alpha * edge));
            }
            ENDCG
        }
    }
    Fallback Off
}

