"""시험용 가짜 transformers: Cohere ASR v2 (transformers 5.27.1) 의 쓰는 모양만 흉내 낸다.

knobs 로 동작을 바꾼다:
  text_for(i, n_samples) -> 창 i 에서 받아쓴 글
  align_raise: align_word_timestamps 가 오류를 낸다
  gen_align_raise: generate(return_alignment_logits=True) 가 오류를 낸다
  reject_dtype: from_pretrained(dtype=...) 를 받지 않는다 (torch_dtype 만 받음)
  scores_for(i) -> 창 i 에서 토큰마다의 점수 [[낱말마다의 점수], ...] (generate(output_scores=True, return_dict_in_generate=True) 일 때 .scores)
  reject_scores: generate(output_scores=True) 를 받지 않는다
"""
import torch

__version__ = "0.0-stub"

KNOBS = {"text_for": None, "align_raise": False, "gen_align_raise": False, "reject_dtype": False, "scores_for": None, "reject_scores": False}
knobs = dict(KNOBS)
log = {"requests": [], "generate": [], "decode": [], "align": [], "load": []}


def reset():
    knobs.update(KNOBS)
    for v in log.values():
        del v[:]


class _Seqs:
    """generate 가 돌려주는 sequences (프롬프트 포함) 흉내."""
    def __init__(self, text):
        self.text = text


class _Out:
    """return_dict_in_generate=True 일 때의 답."""
    def __init__(self, text, scores=None):
        self.sequences = _Seqs(text)
        self.scores = None if scores is None else tuple(torch.Scores([row]) for row in scores)      # 토큰마다 (1, 낱말 수)


class _AlignOut(_Out):
    alignment_logits = "ALIGNMENT_LOGITS"


class _Inputs(dict):
    """BatchFeature 흉내: dict 라서 ** 로 풀 수 있고, .to() 를 받는다."""
    def to(self, device, dtype=None):
        self.moved_to = (device, dtype)
        return self


class CohereAsrV2Processor:
    def __init__(self):
        self.n = 0
        self.last_len = 0

    def apply_transcription_request(self, audio, language, transcript_mode="verbatim", tokenize=True, **kw):
        if not isinstance(language, (str, type(None))):
            raise TypeError("language")
        self.last_len = len(audio)
        log["requests"].append({"language": language, "n": len(audio)})
        frames = len(audio) // 160
        return _Inputs(input_features="FEATURES", attention_mask=[[1] * frames],
                       decoder_input_ids="PROMPT", audio_chunk_index=[(0, None)])

    def _text(self):
        f = knobs["text_for"]
        return f(self.n, self.last_len) if f else "시험 문장입니다."

    def decode(self, token_ids, *args, audio_chunk_index=None, **kwargs):
        log["decode"].append({"chunk_index": audio_chunk_index, "skip": kwargs.get("skip_special_tokens")})
        if not isinstance(token_ids, _Seqs):
            raise TypeError("decode got %r" % (token_ids,))
        return [token_ids.text]

    def align_word_timestamps(self, transcriptions, alignment_logits, attention_mask, language,
                              audio_chunk_index=None):
        log["align"].append({"language": language, "chunk_index": audio_chunk_index})
        if knobs["align_raise"]:
            raise ImportError("torchaudio.functional.forced_align is not available (stub)")
        assert alignment_logits == "ALIGNMENT_LOGITS"
        text = transcriptions[0] if isinstance(transcriptions, list) else transcriptions
        words = [w for w in text.split() if any(ch.isalnum() for ch in w)]
        dur = len(attention_mask[0]) * 0.01
        step = dur / max(1, len(words))
        chunks = [{"text": w, "timestamp": (round(i * step, 2), round((i + 0.8) * step, 2))}
                  for i, w in enumerate(words)]
        return [{"text": text, "chunks": chunks, "unaligned_words": [], "alignment_error": None}]


class CohereAsrV2ForConditionalGeneration:
    device = "cpu"

    def __init__(self, dtype, processor):
        self.dtype = dtype
        self.proc = processor
        self.evaluated = False

    def eval(self):
        self.evaluated = True
        return self

    def generate(self, input_features=None, attention_mask=None, **kwargs):
        log["generate"].append(sorted(kwargs.keys()))
        if kwargs.get("decoder_input_ids") is None:
            raise ValueError("no decoder_input_ids")
        if kwargs.get("output_scores") and knobs["reject_scores"]:
            raise ValueError("The following `model_kwargs` are not used by the model: ['output_scores'] (stub)")
        text, i = self.proc._text(), self.proc.n
        self.proc.n += 1
        scores = knobs["scores_for"](i) if kwargs.get("output_scores") and kwargs.get("return_dict_in_generate") and knobs["scores_for"] else None
        if kwargs.get("return_alignment_logits"):
            if kwargs.get("num_beams", 1) != 1:
                raise ValueError("needs greedy")
            if knobs["gen_align_raise"]:
                raise ValueError("`return_alignment_logits=True` needs greedy or sampled decoding (stub)")
            return _AlignOut(text, scores)
        return _Out(text, scores) if kwargs.get("return_dict_in_generate") else _Seqs(text)


_last_processor = [None]


class AutoProcessor:
    @staticmethod
    def from_pretrained(path, **kw):
        log["load"].append(("processor", str(path), kw))
        p = CohereAsrV2Processor()
        _last_processor[0] = p
        return p


class AutoModelForSpeechSeq2Seq:
    @staticmethod
    def from_pretrained(path, **kw):
        log["load"].append(("model", str(path), sorted(kw)))
        if "device_map" in kw or kw.get("trust_remote_code"):
            raise ValueError("not allowed in this app")
        if knobs["reject_dtype"] and "dtype" in kw:
            raise TypeError("unexpected keyword argument 'dtype'")
        dtype = kw.get("dtype", kw.get("torch_dtype"))
        return CohereAsrV2ForConditionalGeneration(dtype, _last_processor[0])
