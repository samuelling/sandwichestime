"""Splits the last convolution of the RTMPose hand model in two, so that it runs on every WebGPU device.

The model's final layer is a 7 x 7 convolution from 768 to 21 channels. The WebGPU runtime keeps its weights in a texture
9408 pixels tall, but WebGPU only promises 8192. On a device with that limit nothing fails visibly: the network just
returns zeros. Here the 768 input channels are cut into two halves with a convolution each, and the two results are
added, which gives the same answer. Everything else in the file is unchanged.

usage: python3 tools/rtmpose_split.py ORIGINAL.tflite OUT.tflite     (needs: pip install ai-edge-litert flatbuffers numpy)
"""
import sys, copy, numpy as np, flatbuffers
from ai_edge_litert import schema_py_generated as S
from ai_edge_litert.interpreter import Interpreter

src, dst = sys.argv[1:3]; raw = open(src, 'rb').read(); m = S.ModelT.InitFromPackedBuf(raw, 0); g = m.subgraphs[0]; B = S.BuiltinOperator
for b in m.buffers:      # large weights are kept behind the model in the file: bring them in
    if (b.offset or 0) > 1: b.data = np.frombuffer(raw, np.uint8, b.size, b.offset); b.offset = b.size = 0
code = lambda o: m.operatorCodes[o.opcodeIndex].builtinCode; op_index = lambda c: next(i for i, k in enumerate(m.operatorCodes) if k.builtinCode == c)
tall = lambda s: len(s) == 4 and (s[3] + 3) // 4 * s[1] * s[2] > 8192
ci = [i for i, o in enumerate(g.operators) if code(o) == B.CONV_2D and tall(g.tensors[o.inputs[1]].shape)]; assert len(ci) == 1, ci
ci = ci[0]; conv = g.operators[ci]; x, w32, bias = map(int, conv.inputs); out = int(conv.outputs[0])
di = next(i for i, o in enumerate(g.operators) if code(o) == B.DEQUANTIZE and int(o.outputs[0]) == w32); w16 = int(g.operators[di].inputs[0])
assert sum(w32 in o.inputs for o in g.operators) == 1 and sum(w16 in o.inputs for o in g.operators) == 1

def tensor(name, shape, kind, data=None):
    t = S.TensorT(); t.name, t.shape, t.type = name.encode(), np.array(shape, np.int32), kind; t.buffer = 0
    if data is not None: b = S.BufferT(); b.data = np.frombuffer(data.tobytes(), np.uint8); m.buffers.append(b); t.buffer = len(m.buffers) - 1
    g.tensors.append(t); return len(g.tensors) - 1
def op(c, inputs, outputs, options=None):
    o = S.OperatorT(); o.opcodeIndex, o.inputs, o.outputs = op_index(c), np.array(inputs, np.int32), np.array(outputs, np.int32)
    if options is not None: o.builtinOptionsType, o.builtinOptions = options
    return o

F, I, H = S.TensorType.FLOAT32, S.TensorType.INT32, S.TensorType.FLOAT16
W = np.frombuffer(bytes(m.buffers[g.tensors[w16].buffer].data), np.float16).reshape(g.tensors[w16].shape); n, kh, kw, c = W.shape; h = c // 2
_, H_, W_, _ = g.tensors[x].shape; parts = []
ops = []
for k in range(2):
    a = tensor(f'head/half{k}', [1, H_, W_, h], F); ops.append(op(B.SLICE, [x, tensor(f'head/begin{k}', [4], I, np.array([0, 0, 0, k * h], np.int32)), tensor(f'head/size{k}', [4], I, np.array([1, H_, W_, h], np.int32))], [a]))
    q = tensor(f'head/weights{k}_f16', [n, kh, kw, h], H, W[..., k * h:(k + 1) * h].copy()); f = tensor(f'head/weights{k}', [n, kh, kw, h], F); ops.append(op(B.DEQUANTIZE, [q], [f]))
    y = tensor(f'head/out{k}', g.tensors[out].shape, F); ops.append(op(B.CONV_2D, [a, f, bias if k == 0 else tensor('head/no_bias', [n], F, np.zeros(n, np.float32))], [y], (conv.builtinOptionsType, copy.deepcopy(conv.builtinOptions)))); parts.append(y)
add = S.AddOptionsT(); add.fusedActivationFunction = conv.builtinOptions.fusedActivationFunction; ops.append(op(B.ADD, parts, [out], (S.BuiltinOptions.AddOptions, add)))
g.operators[ci:ci + 1] = ops; del g.operators[di]; m.buffers[g.tensors[w16].buffer].data = None      # the old weights are no longer used
gone = {w16, w32}; keep = [i for i in range(len(g.tensors)) if i not in gone]; new = {i: j for j, i in enumerate(keep)}; new[-1] = -1; g.tensors = [g.tensors[i] for i in keep]
move = lambda a: np.array([new[int(i)] for i in a], np.int32)
for o in g.operators: o.inputs, o.outputs = move(o.inputs), move(o.outputs)
g.inputs, g.outputs = move(g.inputs), move(g.outputs)
for s in m.signatureDefs or []:
    for t in [*s.inputs, *s.outputs]: t.tensorIndex = new[int(t.tensorIndex)]

class Aligned(flatbuffers.Builder):      # weights sit on 16-byte boundaries, as the schema asks
    def CreateNumpyVector(self, a):
        if a.dtype != np.uint8: return super().CreateNumpyVector(a)
        self.StartVector(1, len(a), 16); self.head = self.head - len(a); self.Bytes[self.head:self.head + len(a)] = a.tobytes(); return self.EndVector()
b = Aligned(len(raw) + (1 << 20)); b.Finish(m.Pack(b), b'TFL3'); open(dst, 'wb').write(bytes(b.Output()))

def run(path, x):
    t = Interpreter(model_path=path); t.allocate_tensors(); t.set_tensor(t.get_input_details()[0]['index'], x); t.invoke(); return [t.get_tensor(o['index']) for o in t.get_output_details()]
rng = np.random.default_rng(0)
for k in range(3):
    x = rng.normal(0, 1, (1, 3, 256, 256)).astype(np.float32) if k else np.zeros((1, 3, 256, 256), np.float32); a, c_ = run(src, x), run(dst, x); print('largest difference from the original', max(np.abs(p - q).max() for p, q in zip(a, c_)), 'of values up to', round(float(max(np.abs(p).max() for p in a)), 3))
