"""시험용 가짜 torch: CohereModel 이 쓰는 것만 있다."""
import contextlib

__version__ = "0.0-stub"
float32 = "float32"
bfloat16 = "bfloat16"
calls = {"threads": [], "inference_mode": 0}


def set_num_threads(n):
    calls["threads"].append(n)


@contextlib.contextmanager
def inference_mode():
    calls["inference_mode"] += 1
    yield
