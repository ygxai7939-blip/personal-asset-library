'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createReadStream } = require('node:fs');
const asar = require('@electron/asar');
const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const parts = [
  'desktop',
  'server',
  'ui',
  'vendor',
  'licenses',
  'scripts',
  'tests',
  'docs',
  'build/installer/config.json',
  'build/installer/custom.nsh',
  'build/installer/upgrade.nsh',
  'build/installer/detect-portable.ps1',
  'package.json',
  'package-lock.json',
  '.gitignore',
  '.prettierignore',
  '.prettierrc.json',
  'README.md',
  'OPEN_SOURCE.md',
  'CHANGELOG.md',
  'CODE_REVIEW.md',
  'VALIDATION.md',
  'AI_HANDOFF.md',
];
const excluded = (value) =>
  value
    .split(/[\\/]/)
    .some(
      (segment) =>
        segment.startsWith('.') &&
        !['.gitignore', '.prettierignore', '.prettierrc.json'].includes(segment),
    );
async function filesIn(directory) {
  const result = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`不发布链接：${file}`);
    if (entry.isDirectory()) result.push(...(await filesIn(file)));
    else result.push(file);
  }
  return result;
}
async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function absent(file) {
  try {
    await fs.access(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`保留已有发布，不覆盖：${file}`);
}
function archive(tool, file, directory) {
  for (const args of [
    ['a', '-tzip', '-mx=5', file, '.'],
    ['t', file],
  ]) {
    const result = spawnSync(tool, args, { cwd: directory, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0 || result.error)
      throw result.error || new Error(result.stderr || result.stdout);
  }
}

(async () => {
  const output = path.resolve(process.argv[2] || path.join(root, 'release', 'distribution'));
  const version = pkg.version;
  const program = path.join(root, pkg.build.directories.output, 'win-unpacked');
  const packed = path.join(program, 'resources', 'app.asar');
  const packedPackage = JSON.parse(asar.extractFile(packed, 'package.json').toString());
  if (packedPackage.version !== version || packedPackage.name !== pkg.name)
    throw new Error('打包版本不匹配');
  const installerName = `个人素材库-${version}-安装版-x64.exe`;
  const installer = path.join(root, `release/${version}-installer`, installerName);
  const sourceName = `个人素材库-${version}-源码`;
  const source = path.join(output, sourceName);
  const sourceZip = source + '.zip';
  const portableZip = path.join(output, `个人素材库-${version}-Windows-x64.zip`);
  for (const file of [source, sourceZip, portableZip, path.join(output, installerName)])
    await absent(file);
  await fs.access(installer);
  const zipTool = path.join(root, 'node_modules/electron-winstaller/vendor/7z-x64.exe');
  await fs.access(zipTool);
  // Verify every owning runtime source file against the program before publishing.
  let verified = 0;
  for (const part of ['desktop', 'server', 'ui', 'vendor', 'licenses']) {
    for (const file of await filesIn(path.join(root, part))) {
      const relative = path.relative(root, file).replaceAll('\\', '/');
      const local = await fs.readFile(file);
      if (!asar.extractFile(packed, path.normalize(relative)).equals(local))
        throw new Error(`程序与源码不同：${relative}`);
      verified++;
    }
  }
  await fs.mkdir(source, { recursive: true });
  for (const part of parts) {
    await fs.cp(path.join(root, part), path.join(source, part), {
      recursive: true,
      filter: (file) =>
        !excluded(path.relative(root, file)) &&
        path.relative(root, file) !== path.join('ui', 'bundle.js'),
    });
  }
  const manifest = [];
  for (const file of await filesIn(source))
    manifest.push({
      path: path.relative(source, file).replaceAll('\\', '/'),
      sha256: await sha256(file),
    });
  await fs.writeFile(
    path.join(source, 'SOURCE_MANIFEST.json'),
    JSON.stringify({ version, files: manifest }, null, 2),
  );
  await fs.copyFile(installer, path.join(output, installerName));
  archive(zipTool, sourceZip, source);
  archive(zipTool, portableZip, program);
  await fs.copyFile(
    path.join(root, 'README.md'),
    path.join(output, `个人素材库-${version}-使用说明.md`),
  );
  await fs.copyFile(
    path.join(root, 'CODE_REVIEW.md'),
    path.join(output, `个人素材库-${version}-代码检查.md`),
  );
  await fs.copyFile(
    path.join(root, 'VALIDATION.md'),
    path.join(output, `个人素材库-${version}-验证记录.md`),
  );
  const names = [
    installerName,
    path.basename(sourceZip),
    path.basename(portableZip),
    `个人素材库-${version}-使用说明.md`,
    `个人素材库-${version}-代码检查.md`,
    `个人素材库-${version}-验证记录.md`,
  ];
  const sums = [];
  for (const name of names) sums.push(`${await sha256(path.join(output, name))}  ${name}`);
  await fs.writeFile(
    path.join(output, `个人素材库-${version}-SHA256SUMS.txt`),
    sums.join('\n') + '\n',
    { flush: true },
  );
  console.log(
    JSON.stringify(
      {
        version,
        output,
        verifiedRuntimeFiles: verified,
        sourceFiles: manifest.length,
        files: names,
      },
      null,
      2,
    ),
  );
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
