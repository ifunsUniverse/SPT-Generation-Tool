from importlib.metadata import distribution
from pathlib import Path
import shutil
import sys

target = Path('model-reader-dist/model-reader/licenses')
packages = ['UnityPy', 'lz4', 'brotli', 'Pillow', 'texture2ddecoder', 'etcpak', 'astc-encoder-py', 'fmod_toolkit', 'fsspec', 'attrs', 'tpk_ar', 'archspec']
for package in packages:
    dist = distribution(package)
    for file in dist.files or []:
        if any(word in file.name.lower() for word in ['license', 'copyright', 'notice']):
            source = Path(dist.locate_file(file))
            if source.is_file():
                destination = target / package / file.name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, destination)
python_license = Path(sys.base_prefix) / 'LICENSE.txt'
if python_license.exists():
    shutil.copyfile(python_license, target / 'PYTHON-LICENSE.txt')
