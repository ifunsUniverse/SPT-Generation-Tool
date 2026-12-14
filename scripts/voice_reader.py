import base64,json
from pathlib import Path
import UnityPy

def sample(request,output):
    env=UnityPy.Environment()
    for entry in request['source']['files']:env.load_file(entry['file'])
    clips=[]
    for obj in env.objects:
        if obj.type.name=='AudioClip':
            clip=obj.read()
            if clip.m_Length>0 and clip.m_Length<=12:clips.append(clip)
    if not clips:raise ValueError('No short voice clips were found.')
    clips.sort(key=lambda c:(not any(x in c.m_Name.lower() for x in ['hello','roger','friendly','greet','affirm']),c.m_Length<.5,c.m_Name))
    for clip in clips[:30]:
        try:
            sounds=clip.samples
            if sounds:
                name,data=next(iter(sounds.items()))
                mime='audio/ogg' if data[:4]==b'OggS' else 'audio/wav'
                Path(output).write_text(json.dumps({'name':clip.m_Name,'audio':'data:'+mime+';base64,'+base64.b64encode(data).decode('ascii')}),encoding='utf-8')
                return
        except Exception:continue
    raise ValueError('This voice clip format could not be decoded.')
