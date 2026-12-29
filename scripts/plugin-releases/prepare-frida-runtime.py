"""从锁定的官方原包准备 Windows x64 便携目录，不使用本机 site-packages。"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
ARTIFACTS = HERE.parents[1] / "artifacts"
INPUTS = ARTIFACTS / "dependency-inputs"
STOCK = ARTIFACTS / "dependency-stock" / "frida-runtime"


def checked_input(package):
    target = INPUTS / package["file"]
    if not target.exists():
        with urllib.request.urlopen(package["url"], timeout=120) as response:
            data = response.read(package["size"] + 1)
    else:
        data = target.read_bytes()
    if len(data) != package["size"] or hashlib.sha256(data).hexdigest() != package["sha256"]:
        raise ValueError(f"Frida 原包大小或摘要不符：{target.name}")
    if not target.exists():
        with target.open("xb") as output:
            output.write(data)
    return target


def prepare(root, packages):
    runtime = root / "frida-17.24.3-tools-14.11.0-win32-x64"
    site = runtime / "site-packages"
    python = runtime / "python"
    site.mkdir(parents=True)
    for package in packages:
        source = checked_input(package)
        if package["name"] == "frida-tools":
            # 仅取分发包中的运行文件和许可证，不执行上游安装脚本。
            with tarfile.open(source, "r:gz") as archive:
                for member in archive:
                    name = member.name.partition("/")[2]
                    if not member.isfile() or not (name.startswith("frida_tools/") or name == "COPYING"):
                        continue
                    target = (site / ("frida_tools/COPYING" if name == "COPYING" else name)).resolve()
                    if not target.is_relative_to(site):
                        raise ValueError("Frida 原包路径越界")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(archive.extractfile(member).read())
        else:
            with zipfile.ZipFile(source) as archive:
                archive.extractall(python if package["name"] == "python" else site)
    (python / "python312._pth").write_bytes(b"python312.zip\n.\n../site-packages\n")
    (runtime / "entry.py").write_bytes(
        b"import sys\nsys.dont_write_bytecode = True\n"
        b"if sys.argv.pop(1) == 'frida-ps':\n    from frida_tools.ps import main\n"
        b"else:\n    from frida_tools.repl import main\nsys.exit(main())\n"
    )
    (root / "download-report.json").write_bytes(json.dumps(packages).encode())
    subprocess.run(["rustc", "--edition", "2024", "--crate-name", "deviceforge_frida_launcher",
                    "-C", "opt-level=2", "-C", "debuginfo=0", "-C", "link-arg=/Brepro",
                    f"--remap-path-prefix={Path.home()}=/user", f"--remap-path-prefix={HERE.parents[1]}=/src",
                    "frida-launcher.rs", "-o", runtime / "frida.exe"], cwd=HERE, check=True)
    shutil.copyfile(runtime / "frida.exe", runtime / "frida-ps.exe")


if __name__ == "__main__":
    INPUTS.mkdir(parents=True, exist_ok=True)
    STOCK.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=INPUTS) as directory:
        staging = Path(directory)
        prepare(staging, json.loads((HERE / "frida-runtime.lock.json").read_bytes()))
        subprocess.run(["node", HERE / "pack-frida-runtime.mjs", staging, "--tgz"], check=True)
        report = json.loads((staging / "pack-report.json").read_bytes())
        archive = Path(report["archive"])
        destination = STOCK / archive.name
        if destination.exists():
            if hashlib.sha256(destination.read_bytes()).hexdigest() != report["sha256"]:
                raise ValueError(f"库存存在不同修订，已保留：{destination}")
        else:
            archive.rename(destination)
        print(f"已核验 Frida 工具库存 {destination}  {report['sha256']}")
