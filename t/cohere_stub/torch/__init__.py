"""시험용 가짜 torch: CohereModel 이 쓰는 것만 있다."""
import contextlib
import math

__version__ = "0.0-stub"
float32 = "float32"
bfloat16 = "bfloat16"
calls = {"threads": [], "inference_mode": 0}


def set_num_threads(n):
    calls["threads"].append(n)


class Scores(list):
    """점수 텐서 흉내: 묶음(1, 낱말 수)이거나 그 한 줄."""
    def __getitem__(self, i):
        x = list.__getitem__(self, i)
        return Scores(x) if isinstance(x, list) else x

    def float(self):
        return self

    def max(self):
        return max(self)


def log_softmax(x, dim=-1):
    top = max(x)
    whole = top + math.log(sum(math.exp(v - top) for v in x))
    return Scores([v - whole for v in x])


@contextlib.contextmanager
def inference_mode():
    calls["inference_mode"] += 1
    yield
