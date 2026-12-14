import base64
from pathlib import Path
import struct
import sys
from types import SimpleNamespace as NS
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from animation_reader import clip_data, streamed_curves, sample_stream, normalize_skin


def stream(frames, count):
    data = bytearray()
    for time, keys in frames:
        data.extend(struct.pack('<fi', time, len(keys)))
        for index, coefficients in keys:
            data.extend(struct.pack('<i4f', index, *coefficients))
    return NS(data=list(struct.unpack('<' + str(len(data)//4) + 'I', data)), curveCount=count)


def decoded(text):
    data = base64.b64decode(text)
    return struct.unpack('<' + str(len(data)//4) + 'f', data)


class AnimationReaderTest(unittest.TestCase):
    def test_variable_and_integer_weight_formats_preserve_normalized_influences(self):
        indices, weights = normalize_skin([(0, 1), (0, 1, 2, 3)], [(.25, .75), (32768, 16384, 16383, 0)], 4)
        self.assertEqual(indices[:4], [0, 1, 0, 0])
        self.assertEqual(weights[:4], [.25, .75, 0, 0])
        self.assertAlmostEqual(weights[4], 32768 / 65535)
        self.assertAlmostEqual(sum(weights[4:]), 1)

    def test_native_cubic_segments_and_initial_sentinel(self):
        source = stream([(-3.4e38, [(0, [0, 0, 0, 9])]),
                         (0, [(0, [0, 2, 0, 1])]), (1, [(0, [0, 0, 0, 3])])], 1)
        curve = streamed_curves(source)[0]
        self.assertEqual(sample_stream(curve, 0), 1)
        self.assertEqual(sample_stream(curve, .5), 1.5)
        self.assertEqual(sample_stream(curve, 1), 3)

    def test_stream_dense_constant_offsets_and_quaternion_conversion(self):
        bindings, constants, hashes = [], [], {}
        for i in range(12):
            hashes[100 + i] = i + 1
            for attribute in [1, 2, 3]:
                bindings.append(NS(typeID=4, attribute=attribute, path=100+i))
                if i == 0 and attribute in [1, 2]:
                    continue
                constants.extend({1: [.1, .2, .3], 2: [0, 0, 0, 1], 3: [1, 1, 1]}[attribute])
        bindings.append(NS(typeID=95, attribute=13, path=0)); constants.append(99)
        source = stream([(0, [(0, [0,0,2,1]), (1,[0,0,0,2]), (2,[0,0,0,3])])], 3)
        data = NS(m_StreamedClip=source, m_DenseClip=NS(m_CurveCount=4, m_FrameCount=2, m_BeginTime=0, m_SampleRate=1, m_SampleArray=[0,0,0,1,0,1,0,1]), m_ConstantClip=NS(data=constants))
        clip = NS(m_Name='test-native', m_MuscleClip=NS(m_Clip=NS(data=data), m_StartTime=0, m_StopTime=1), m_ClipBindingConstant=NS(genericBindings=bindings))
        result = clip_data(clip, 'test', 'Test', hashes)
        self.assertEqual(len(result['tracks']), 36)
        position = decoded(result['tracks'][0]['values'])
        self.assertAlmostEqual(position[0], -1)
        self.assertAlmostEqual(position[15*3], -2)
        self.assertAlmostEqual(position[-3], -3)
        rotation = decoded(result['tracks'][1]['values'])[15*4:16*4]
        self.assertAlmostEqual(sum(v*v for v in rotation), 1, places=5)
        self.assertLess(rotation[1], 0)
        self.assertEqual(decoded(result['tracks'][2]['times']), (0, 1))

    def test_malformed_stream_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'curve index'):
            streamed_curves(stream([(0, [(2, [0,0,0,1])])], 1))


if __name__ == '__main__':
    unittest.main()
