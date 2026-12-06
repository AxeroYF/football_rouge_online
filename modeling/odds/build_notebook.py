"""Rebuild the standalone Colab notebook with only the anonymous export and trainer."""
import base64
import gzip
import hashlib
import json
from pathlib import Path
from textwrap import dedent

HERE = Path(__file__).resolve().parent
cells = []


def cell(kind, source):
    entry = dict(cell_type=kind, metadata={}, source=dedent(source).strip().splitlines(keepends=True))
    if kind == "code":
        entry.update(outputs=[], execution_count=None)
    cells.append(entry)


cell("markdown", """# YFFM1 竞猜赔率初版
选择 GPU 运行时后运行全部单元格。训练样本和代码已内嵌。模型输出半全场、进球数、胜平负、让球胜平负和红黄牌合计。

每次回测只使用该赛季首次预测前已结算的比赛。回测结束后用完整历史拟合交付权重。带投注收益和去掉投注收益的模型使用同一初始化与训练轮数。最后下载模型、预测代码及回测报告。
""")
cell("code", '''
    import importlib.util
    import subprocess
    import sys
    from pathlib import Path
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("请在 Colab 的运行时设置中选择 GPU，然后重新运行。")
    if importlib.util.find_spec("cupy") is None:
        cuda_major = torch.version.cuda.split(".")[0]
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", f"cupy-cuda{cuda_major}x"])
    import cupy as cp
    print("训练 GPU", cp.cuda.runtime.getDeviceProperties(0)["name"])
''')
payload = {}
for filename in ("train.py", "history.json"):
    data = (HERE / filename).read_bytes()
    payload[filename] = [hashlib.sha256(data).hexdigest(), base64.b64encode(gzip.compress(data, mtime=0)).decode()]
cell("code", "import base64, gzip, hashlib\nfrom pathlib import Path\n"
     "work = Path('yffm_odds_v1')\nwork.mkdir(exist_ok=True)\n"
     f"payload = {payload!r}\n"
     "for name, (digest, packed) in payload.items():\n"
     "    raw = gzip.decompress(base64.b64decode(packed))\n"
     "    assert hashlib.sha256(raw).hexdigest() == digest\n"
     "    (work / name).write_bytes(raw)")
cell("code", '''
    subprocess.run([sys.executable, "train.py", "--gpu"], cwd=work, check=True)
''')
cell("code", '''
    import json
    import zipfile
    from google.colab import files

    weights = json.loads((work / "model.json").read_bytes())
    print("最终训练场数", weights["samples"])
    archive = work / "YFFM1-odds-GPU.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for filename in ("model.json", "backtest.json", "train.py"):
            bundle.write(work / filename, filename)
    files.download(str(archive))
''')
cell("markdown", """下载完成后，使用 Colab 的断开并删除运行时操作，并在活动会话列表确认该 GPU 实例已释放。""")
notebook = dict(nbformat=4, nbformat_minor=4, cells=cells,
                metadata=dict(accelerator="GPU", kernelspec=dict(name="python3", display_name="Python 3")))
(HERE / "YFFM1-Odds-Colab.ipynb").write_text(json.dumps(notebook, ensure_ascii=False, indent=1), encoding="utf8")
