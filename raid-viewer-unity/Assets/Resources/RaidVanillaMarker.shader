Shader "SPTGen/RaidVanillaMarker"
{
    Properties { _Color ("Marker Color", Color) = (1,1,1,1) }
    SubShader
    {
        Tags { "Queue"="Transparent+10" "RenderType"="Transparent" }
        Cull Off
        ZWrite Off
        ZTest LEqual
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing
            #include "UnityCG.cginc"
            fixed4 _Color;
            struct Input { float4 vertex : POSITION; UNITY_VERTEX_INPUT_INSTANCE_ID };
            float4 vert(Input v) : SV_POSITION
            {
                UNITY_SETUP_INSTANCE_ID(v);
                return UnityObjectToClipPos(v.vertex);
            }
            fixed4 frag() : SV_Target { return _Color; }
            ENDCG
        }
    }
}
