const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
esbuild.buildSync({ entryPoints: [path.join(root, 'app-src', 'character-viewer.js')], bundle: true, minify: false, format: 'iife', outfile: path.join(root, 'app', 'character-viewer.js'), legalComments: 'eof' });
fs.mkdirSync(path.join(root, 'app', 'assets', 'third-party'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules', 'three', 'LICENSE'), path.join(root, 'app', 'assets', 'third-party', 'THREE-LICENSE.txt'));
const exe = path.join(root, 'model-reader-dist', 'model-reader', 'model-reader.exe');
const newestReaderSource = Math.max(...['model-reader.py', 'animation_reader.py', 'blender_export.py', 'bundle_reader.py', 'appearance_reader.py', 'voice_reader.py', 'weapon_reader.py', 'raid_scene_export.py', 'raid_worker.py'].map(file => fs.statSync(path.join(root, 'scripts', file)).mtimeMs));
if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < newestReaderSource) {
  execFileSync('python', ['-m', 'PyInstaller', '--noconfirm', '--clean', '--onedir', '--console', '--name', 'model-reader', '--distpath', 'model-reader-dist', '--workpath', 'build/model-reader-work', '--specpath', 'build', '--add-data', `${path.join(root, 'scripts', 'data', 'eft-door-typetree-4.1.json')};data`, '--add-data', `${path.join(root, 'scripts', 'data', 'eft-container-typetree-4.1.json')};data`, '--collect-all', 'UnityPy', '--collect-all', 'fsspec', '--collect-all', 'fmod_toolkit', '--collect-all', 'archspec', '--collect-all', 'astc_encoder', 'scripts/model-reader.py'], { cwd: root, stdio: 'inherit', windowsHide: true });
}
execFileSync('python', [path.join(root, 'scripts', 'collect-preview-licenses.py')], { cwd: root, stdio: 'inherit', windowsHide: true });
console.log('Built local character viewer and game asset reader.');
