'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const hash = (value) => createHash('sha256').update(value).digest('hex');
function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
    ...options,
  });
  if (result.error || result.status !== 0)
    throw result.error || new Error(result.stderr || result.stdout || 'Installer fixture failed');
  return result.stdout.trim();
}
function ps(script) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
}
async function findCompiler() {
  const cache = path.join(process.env.LOCALAPPDATA, 'electron-builder/Cache');
  for (const group of await fs.readdir(cache)) {
    if (!group.startsWith('nsis-')) continue;
    for (const entry of await fs.readdir(path.join(cache, group))) {
      const base = path.join(cache, group, entry);
      try {
        await fs.access(path.join(base, 'Include/MUI2.nsh'));
        const compiler = path.join(base, 'Bin/makensis.exe');
        await fs.access(compiler);
        return { compiler, base };
      } catch {}
    }
  }
  throw new Error('请先构建一次安装包以准备 NSIS 编译器');
}
const quoteNsis = (value) => value.replaceAll('$', '$$').replaceAll('"', '$\\"');

(async () => {
  const qa = path.join(root, '.qa/installer-upgrade');
  await fs.mkdir(qa, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(qa, 'run-'));
  const id = 'asset-library-upgrade-test-' + randomUUID();
  const shortcutName = id;
  const testRegistry = `Software\\${id}`;
  const uninstallRegistry = `Software\\${id}\\Uninstall`;
  const appName = 'fixture-app.exe';
  const previous = path.join(scratch, 'original-location');
  const attemptedSecond = path.join(scratch, 'second-location');
  const portable = path.join(scratch, 'portable');
  const executable = path.join(scratch, 'fixture-installer.exe');
  const shortcut = path.join(ps("[Environment]::GetFolderPath('Desktop')"), shortcutName + '.lnk');
  const realConfig = path.join(process.env.APPDATA, 'personal-asset-library/config/desktop.json');
  const before = await fs.readFile(realConfig).catch(() => Buffer.alloc(0));
  const { compiler, base } = await findCompiler();
  const source = `Unicode true
Name "Asset library installer test"
OutFile "${quoteNsis(executable)}"
InstallDir "${quoteNsis(previous)}"
RequestExecutionLevel user
SilentInstall silent
!include MUI2.nsh
!include LogicLib.nsh
!define APP_EXECUTABLE_FILENAME "${appName}"
!define APP_FILENAME "fixture-program"
!define SHORTCUT_NAME "${shortcutName}"
!define VERSION "1.3.1"
!define PRODUCT_NAME "素材库"
!define BUILD_RESOURCES_DIR "${quoteNsis(path.join(root, 'build'))}"
VIProductVersion "1.2.3.0"
VIAddVersionKey /LANG=1033 "ProductName" "素材库"
VIAddVersionKey /LANG=1033 "ProductVersion" "1.2.3"
VIAddVersionKey /LANG=1033 "FileVersion" "1.2.3"
VIAddVersionKey /LANG=1033 "FileDescription" "Installer test fixture"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Test fixture"
!define INSTALL_REGISTRY_KEY "${testRegistry}"
!define UNINSTALL_REGISTRY_KEY "${uninstallRegistry}"
!include "${quoteNsis(path.join(root, 'build/installer/upgrade.nsh'))}"
!insertmacro customPageAfterChangeDir
!insertmacro MUI_LANGUAGE "English"
Function .onInit
  SetRegView 64
  SetShellVarContext current
  !insertmacro customInit
FunctionEnd
Section
  CreateDirectory "$INSTDIR\\resources"
  FileOpen $0 "$INSTDIR\\${appName}" w
  FileWrite $0 "version-1.3.1"
  FileClose $0
  FileOpen $0 "$INSTDIR\\resources\\app.asar" w
  FileWrite $0 "fixture"
  FileClose $0
  WriteRegStr HKCU "${testRegistry}" InstallLocation "$INSTDIR"
  WriteRegStr HKCU "${uninstallRegistry}" DisplayVersion "1.3.1"
  !insertmacro customInstall
  WriteINIStr "$EXEDIR\\result.ini" Install Path "$INSTDIR"
  WriteINIStr "$EXEDIR\\result.ini" Install PreviousVersion "$AssetLibraryPreviousVersion"
SectionEnd
`;
  const nsis = path.join(scratch, 'fixture.nsi');
  await fs.writeFile(nsis, '\ufeff' + source);
  const removeTestRegistry = () => {
    assert(id.startsWith('asset-library-upgrade-test-'));
    ps(
      `Remove-Item -LiteralPath 'HKCU:\\Software\\${id}' -Recurse -Force -ErrorAction SilentlyContinue; exit 0`,
    );
  };
  try {
    run(compiler, ['/V2', '/NOCD', nsis], { env: { ...process.env, NSISDIR: base } });
    run(executable, ['/S', `/D=${previous}`]);
    assert.equal(await fs.readFile(path.join(previous, appName), 'utf8'), 'version-1.3.1');
    await fs.mkdir(path.join(previous, '00image'), { recursive: true });
    await fs.writeFile(path.join(previous, '00image/keep.txt'), 'original materials');
    await fs.writeFile(path.join(previous, 'notes.txt'), 'user notes');
    await fs.writeFile(path.join(previous, appName), 'version-1.2.3');
    ps(
      `Set-ItemProperty -LiteralPath 'HKCU:\\${uninstallRegistry}' -Name DisplayVersion -Value '1.2.3'`,
    );
    run(executable, ['/S', `/D=${attemptedSecond}`]);
    assert.equal(await fs.readFile(path.join(previous, appName), 'utf8'), 'version-1.3.1');
    assert.equal(
      await fs.readFile(path.join(previous, '00image/keep.txt'), 'utf8'),
      'original materials',
    );
    assert.equal(await fs.readFile(path.join(previous, 'notes.txt'), 'utf8'), 'user notes');
    assert.equal(
      await fs.access(path.join(attemptedSecond, appName)).then(
        () => true,
        () => false,
      ),
      false,
    );
    assert.match(
      await fs.readFile(path.join(scratch, 'result.ini'), 'utf8'),
      /PreviousVersion=1\.2\.3/,
    );
    removeTestRegistry();
    await fs.mkdir(path.join(portable, 'resources'), { recursive: true });
    await fs.copyFile(executable, path.join(portable, appName));
    await fs.writeFile(path.join(portable, 'resources/app.asar'), 'fixture');
    const linkScript = `$shell = New-Object -ComObject WScript.Shell; $link = $shell.CreateShortcut('${shortcut.replaceAll("'", "''")}'); $link.TargetPath = '${path.join(portable, appName).replaceAll("'", "''")}'; $link.Save()`;
    ps(linkScript);
    run(executable, ['/S', `/D=${attemptedSecond}`]);
    assert.equal(
      hash(await fs.readFile(path.join(portable, appName))),
      hash(Buffer.from('version-1.3.1')),
    );
    assert.equal(
      await fs.access(path.join(attemptedSecond, appName)).then(
        () => true,
        () => false,
      ),
      false,
    );
    removeTestRegistry();
    await fs.writeFile(path.join(portable, appName), 'unrelated application');
    run(executable, ['/S', `/D=${attemptedSecond}`]);
    assert.equal(await fs.readFile(path.join(portable, appName), 'utf8'), 'unrelated application');
    assert.equal(await fs.readFile(path.join(attemptedSecond, appName), 'utf8'), 'version-1.3.1');
    const after = await fs.readFile(realConfig).catch(() => Buffer.alloc(0));
    assert.equal(hash(after), hash(before));
    const report = {
      passed: true,
      checks: [
        'shared NSIS upgrade code compiles for a real executable',
        'fresh install accepts the chosen folder',
        'registered 1.2.3 is detected and overwritten in place, including silent /D override attempts',
        'materials and unknown user files remain intact',
        'portable version is recognized via the application shortcut without scanning disks',
        'unrelated executable metadata does not trigger a portable upgrade',
        'real user configuration and production installation registry are not used',
      ],
    };
    await fs.writeFile(path.join(qa, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    removeTestRegistry();
    await fs.rm(shortcut, { force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
