"""Bundle the V2 dataset, training program and inference example into one notebook."""
import base64
import gzip
import hashlib
import json
from pathlib import Path
from textwrap import dedent
import numpy as np

HERE=Path(__file__).resolve().parent
cells=[]


def cell(kind,text):
    d=dict(cell_type=kind,metadata={},source=dedent(text).strip().splitlines(keepends=True))
    if kind=="code": d.update(outputs=[],execution_count=None)
    cells.append(d)


data=np.load(HERE/"data.npz",allow_pickle=False)
sim=data["stage"]!="history"
ht=int((data["y"][sim,0]>=0).sum())
cell("markdown",f"""# YFFM1 竞猜赔率 V2 · Patch 31

选择 GPU 运行时，运行全部单元格。数据与代码已内嵌。默认输入为 {sim.sum():,} 场模拟和 {(~sim).sum()} 场历史比赛。其中 {ht} 场模拟已用相同种子复跑并核对比分和红黄牌，取得半场标签。其余模拟仍用于全场、进球数和牌数训练。

回测分别显示模拟留出集和历史末季。让球回测统一为主队 +1，出价示例可自动选线。训练完成后会下载模型权重、回测报告、推理代码、球队特征提取器和一份试算输入。""")
cell("code",'''
    import sys, json, base64, gzip, hashlib, subprocess, zipfile
    from pathlib import Path
    import torch
    from google.colab import files

    if not torch.cuda.is_available():
        raise RuntimeError("请选择 GPU 运行时后重试。")
    print("训练设备", torch.cuda.get_device_name(0))
    work = Path("yffm_odds_v2")
    work.mkdir(exist_ok=True)
''')
ix=np.flatnonzero(sim & (data["split"]==2))[0]
fixture={"line":0}
for k,j in zip(("home","away"),data["side"][ix]):
    fixture[k]={str(f):float(v) for f,v in zip(data["fields"],data["table"][j]) if v!=0}
payload={n:(HERE/n).read_bytes() for n in ("data.npz","train.py","team_features.mjs","README.md")}
payload["example-fixture.json"]=json.dumps(fixture,separators=(",",":")).encode()
encoded={n:(hashlib.sha256(b).hexdigest(),base64.b64encode(gzip.compress(b,mtime=0)).decode()) for n,b in payload.items()}
cell("code","payload = "+repr(encoded)+"\nfor name, (checksum, blob) in payload.items():\n"
     "    raw = gzip.decompress(base64.b64decode(blob))\n"
     "    if hashlib.sha256(raw).hexdigest() != checksum: raise ValueError(name)\n"
     "    (work / name).write_bytes(raw)\nprint('已校验训练文件')")
cell("code",'''
    # 已在本地重建全量半场标签时可设为 True，上传 prepare.py 输出的 data.npz。
    use_custom_data = False
    if use_custom_data:
        uploaded = files.upload()
        if len(uploaded) != 1: raise ValueError("请选择一个 data.npz")
        (work / "data.npz").write_bytes(next(iter(uploaded.values())))
    subprocess.run([sys.executable, "-u", "train.py", "--device", "cuda", "--epochs", "60"],
                   cwd=work, check=True)
''')
cell("code",'''
    result = work / "result"
    report = json.loads((result / "backtest.json").read_bytes())
    print("参数量", report["parameterCount"], "最佳轮数", report["bestEpoch"])
    for domain, row in report["test"].items():
        print(domain, row["matches"], "场")
        for market, m in row["model"].items():
            print(market, "样本", m["n"], "Brier", m["brier"], "频率基线", row["frequency"][market]["brier"])
    trial = subprocess.check_output([sys.executable, "train.py", "--predict", "example-fixture.json"], cwd=work)
    (result / "example-quote.json").write_bytes(trial)
    archive = work / "YFFM1-Odds-V2-result.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for name in ("odds-v2.pt", "backtest.json", "example-quote.json"):
            z.write(result / name, "result/" + name)
        for name in ("train.py", "team_features.mjs", "README.md", "example-fixture.json"):
            z.write(work / name, name)
    files.download(str(archive))
''')
cell("markdown","确认结果 ZIP 已保存后，在 Colab 断开并删除本次运行时，从活动会话列表确认实例已释放。")
nb=dict(nbformat=4,nbformat_minor=4,cells=cells,metadata=dict(accelerator="GPU",
        kernelspec=dict(name="python3",display_name="Python 3")))
(HERE/"YFFM1-Odds-V2-Colab.ipynb").write_text(json.dumps(nb,ensure_ascii=False,indent=1),encoding="utf8")
