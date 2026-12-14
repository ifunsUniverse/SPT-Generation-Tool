"""Convert installed generic Unity bone tracks into sampled preview clips."""
import base64
import bisect
import json
import math
from pathlib import Path
import struct
import zlib

import UnityPy

SKELETON = 'assets/content/characters/character/skeleton.bundle'
ANIMATIONS = 'assets/content/characters/animations/character_animations.bundle'
CLIPS = [('idle', 'Idle', 'GUI_EmptyHands_Idle_0'),
         ('relaxed', 'Relaxed idle', 'stand_Idle_no_weapons_0'),
         ('walk', 'Walk', 'walk_aim_slow_0'),
         ('armed-rifle', 'Rifle idle', 'GUI_Gun_Idle_1'),
         ('armed-pistol', 'Pistol idle', 'GUI_Gun_Idle')]


def normalize_skin(indices, weights, bone_count):
    result_indices, result_weights = [], []
    for source_indices, source_weights in zip(indices, weights):
        pairs = list(zip(source_indices, source_weights))
        if not 1 <= len(pairs) <= 4:
            raise ValueError('Unsupported number of skin influences.')
        if any(not math.isfinite(weight) for _, weight in pairs):
            raise ValueError('Non-finite skin weight.')
        # UNorm16 channels may be returned as integer magnitudes by the decoder.
        values = [max(0.0, float(weight)) for _, weight in pairs]
        total = sum(values)
        if total < 1e-10:
            raise ValueError('A character vertex has no skin weights.')
        for (index, _), weight in zip(pairs, values):
            if weight > 0 and not 0 <= index < bone_count:
                raise ValueError('Skin weight references an unavailable bone.')
            result_indices.append(index if weight > 0 else 0)
            result_weights.append(weight / total)
        result_indices.extend([0] * (4-len(pairs)))
        result_weights.extend([0.0] * (4-len(pairs)))
    return result_indices, result_weights


def encode(values):
    return base64.b64encode(struct.pack('<' + str(len(values)) + 'f', *values)).decode('ascii')


def skeleton(root):
    env = UnityPy.load(str(Path(root) / SKELETON))
    transforms = {o.path_id: o.read() for o in env.objects if o.type.name == 'Transform'}
    roots = [t for t in transforms.values() if not t.m_Father]
    if len(roots) != 1:
        raise ValueError('The installed skeleton has an unsupported hierarchy.')
    bones, hashes = [], {}

    def visit(t, parent, prefix):
        name = t.m_GameObject.deref_parse_as_object().m_Name
        path = prefix + '/' + name if prefix else name
        index = len(bones)
        p, q, s = t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale
        bones.append({'path': path, 'name': name, 'parent': parent,
                      'position': [-p.x, p.y, p.z], 'rotation': [q.x, -q.y, -q.z, q.w],
                      'scale': [s.x, s.y, s.z]})
        for candidate in [path, roots[0].m_GameObject.deref_parse_as_object().m_Name + '/' + path]:
            hashes[zlib.crc32(candidate.encode('utf-8'))] = index
        for child in t.m_Children:
            visit(child.deref_parse_as_object(), index, path)
    for child in roots[0].m_Children:
        visit(child.deref_parse_as_object(), -1, '')
    return bones, hashes


def streamed_curves(stream):
    data = struct.pack('<' + str(len(stream.data)) + 'I', *stream.data)
    curves = [[] for _ in range(stream.curveCount)]
    offset = 0
    while offset < len(data):
        time, count = struct.unpack_from('<fi', data, offset)
        offset += 8
        if count < 0 or offset + count * 20 > len(data):
            raise ValueError('Invalid animation frame data.')
        for _ in range(count):
            index, a, b, c, d = struct.unpack_from('<i4f', data, offset)
            offset += 20
            if not 0 <= index < len(curves):
                raise ValueError('Invalid animation curve index.')
            if math.isfinite(time):
                curves[index].append((max(0.0, time), (a, b, c, d)))
    return curves


def sample_stream(keys, time):
    # Each key stores its outgoing cubic segment in local key time.
    index = bisect.bisect_right(keys, time, key=lambda k: k[0]) - 1
    key_time, (a, b, c, d) = keys[max(0, index)]
    delta = max(0, time - key_time)
    return ((a * delta + b) * delta + c) * delta + d


def clip_data(clip, clip_id, label, hashes):
    muscle = clip.m_MuscleClip
    data = muscle.m_Clip.data
    streamed = streamed_curves(data.m_StreamedClip)
    dense, constants = data.m_DenseClip, data.m_ConstantClip.data
    stream_count, dense_count = len(streamed), dense.m_CurveCount
    duration = muscle.m_StopTime - muscle.m_StartTime
    if not 0 < duration < 60:
        raise ValueError('Unsupported animation duration.')
    samples = max(2, round(duration * 30))
    times = [duration * i / samples for i in range(samples + 1)]

    def scalar(index, time):
        if index < stream_count:
            keys = streamed[index]
            return sample_stream(keys, time) if keys else 0.0
        index -= stream_count
        if index < dense_count:
            frame = max(0, min(dense.m_FrameCount - 1, (time - dense.m_BeginTime) * dense.m_SampleRate))
            first = int(frame)
            second = min(first + 1, dense.m_FrameCount - 1)
            a = dense.m_SampleArray[first * dense_count + index]
            b = dense.m_SampleArray[second * dense_count + index]
            return a + (b - a) * (frame - first)
        return constants[index - dense_count]

    tracks, offset = [], 0
    for binding in clip.m_ClipBindingConstant.genericBindings:
        transform = binding.typeID == 4
        width = {1: 3, 2: 4, 3: 3, 4: 3}.get(binding.attribute, 1) if transform else 1
        bone = hashes.get(binding.path)
        if transform and bone is not None and binding.attribute in [1, 2, 3]:
            frames = []
            for time in times:
                value = [scalar(offset + i, time + muscle.m_StartTime) for i in range(width)]
                if binding.attribute == 1:
                    value[0] = -value[0]
                elif binding.attribute == 2:
                    value[1], value[2] = -value[1], -value[2]
                    length = math.sqrt(sum(v*v for v in value))
                    if length < .1:
                        raise ValueError('Invalid animation quaternion.')
                    value = [v / length for v in value]
                    if frames and sum(a*b for a, b in zip(value, frames[-1])) < 0:
                        value = [-v for v in value]
                if not all(math.isfinite(v) for v in value):
                    raise ValueError('Non-finite animation sample.')
                frames.append(value)
            # Playback stays on the inspection platform; retain local body motion.
            if bone == 0 and binding.attribute == 1:
                for frame in frames:
                    frame[0], frame[2] = frames[0][0], frames[0][2]
            constant = all(max(abs(a-b) for a, b in zip(frame, frames[0])) < 1e-7 for frame in frames)
            track_times = [0.0, duration] if constant else times
            values = frames[0] + frames[-1] if constant else [v for frame in frames for v in frame]
            tracks.append({'bone': bone, 'property': {1: 'position', 2: 'quaternion', 3: 'scale'}[binding.attribute],
                           'times': encode(track_times), 'values': encode(values)})
        offset += width
    if offset != stream_count + dense_count + len(constants):
        raise ValueError('Unsupported animation binding layout.')
    if len(tracks) < 30:
        raise ValueError('The animation does not match the installed character skeleton.')
    return {'id': clip_id, 'name': label, 'sourceName': clip.m_Name, 'duration': duration, 'tracks': tracks}


def weapon_anchors(root,bones):
    from UnityPy.classes.PPtr import PPtr
    env=UnityPy.load(str(root/'assets/content/commonprefabs/playersuperior.bundle'))
    fields={'primary':'HolsterPrimary','secondary':'HolsterSecondary','pistol':'HolsterPistol','pistolLeft':'LeftLegHolsterPistol','primaryAlternative':'HolsterPrimaryAlternative','secondaryAlternative':'HolsterSecondaryAlternative'}
    by_name={b['name']:i for i,b in enumerate(bones)};anchors={'held':'Weapon_root_3rd_anim'}
    def add(t):
        name=t.m_GameObject.deref_parse_as_object().m_Name
        if name in by_name:return by_name[name]
        if not t.m_Father:raise ValueError('Weapon anchor is outside the supported character skeleton.')
        parent=add(t.m_Father.deref_parse_as_object());p,q,s=t.m_LocalPosition,t.m_LocalRotation,t.m_LocalScale
        index=len(bones);bones.append({'name':name,'path':bones[parent]['path']+'/'+name,'parent':parent,'position':[-p.x,p.y,p.z],'rotation':[q.x,-q.y,-q.z,q.w],'scale':[s.x,s.y,s.z]});by_name[name]=index;return index
    for obj in env.objects:
        if obj.type.name!='MonoBehaviour':continue
        try:tree=obj.read_typetree()
        except Exception:continue
        if 'HolsterPrimary' not in tree:continue
        for key,field in fields.items():
            pointer=tree.get(field)
            if pointer and pointer.get('m_PathID'):
                transform=PPtr(**pointer,assetsfile=obj.assets_file).deref_parse_as_object();anchors[key]=bones[add(transform)]['name']
        return anchors
    raise ValueError('Native character weapon anchors were not found.')

def export_animations(root, output):
    root = Path(root).resolve()
    bones, hashes = skeleton(root)
    anchors=weapon_anchors(root,bones)
    env = UnityPy.load(str(root / ANIMATIONS))
    wanted = {source for _, _, source in CLIPS}
    selected = {}
    for obj in env.objects:
        if obj.type.name == 'AnimationClip' and obj.peek_name() in wanted:
            name = obj.peek_name()
            # Multiple embedded FBX files can carry an identically named clip.
            if name not in selected:
                selected[name] = obj.read()
    clips = [clip_data(selected[source], clip_id, label, hashes) for clip_id, label, source in CLIPS]
    for clip in clips:clip['internal']=clip['id'].startswith('armed-')
    result = {'version': 2, 'weaponAnchors':anchors, 'bones': bones, 'clips': clips, 'source': 'Installed game animations'}
    target = Path(output)
    temporary = target.with_suffix('.tmp')
    temporary.write_text(json.dumps(result, separators=(',', ':')), encoding='utf-8')
    temporary.replace(target)
    return result
