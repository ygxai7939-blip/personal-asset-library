'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const { version: APP_VERSION } = require('../package.json');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function ps(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim();
}
async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
(async () => {
  const qa = path.join(root, '.qa/installer');
  await fs.mkdir(qa, { recursive: true });
  const testRoot = await fs.mkdtemp(path.join(qa, 'run-'));
  const installDir = path.join(testRoot, 'program');
  const installer = path.join(
    root,
    `release/${APP_VERSION}-installer/个人素材库-${APP_VERSION}-安装版-x64.exe`,
  );
  const installedExe = path.join(installDir, '素材库.exe');
  const registrations = ps(
    "@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall','HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall','HKLM:/Software/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall' -ErrorAction SilentlyContinue | Get-ItemProperty | Where-Object { $_.DisplayName -like '素材库*' }).Count",
  );
  if (Number(registrations)) throw new Error('已存在安装版注册记录，不进行会覆盖注册的本机测试');
  const shellPaths = JSON.parse(
    ps(
      "@{ desktop=[Environment]::GetFolderPath('Desktop'); programs=[Environment]::GetFolderPath('Programs') } | ConvertTo-Json -Compress",
    ),
  );
  const shortcuts = Object.values(shellPaths).map((p) => path.join(p, '素材库.lnk'));
  const backup = new Map();
  for (const p of shortcuts) backup.set(p, (await exists(p)) ? await fs.readFile(p) : null);
  const realConfig = path.join(process.env.APPDATA, 'personal-asset-library/config/desktop.json');
  const configBefore = (await exists(realConfig)) ? hash(await fs.readFile(realConfig)) : null;
  const dWasRunning = ps(
    "$p=@(Get-Process -Name '素材库' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq 'D:\\素材库\\素材库.exe' -and $_.MainWindowHandle -ne 0 }); $p.Count",
  );
  if (Number(dWasRunning))
    ps(
      "Get-Process -Name '素材库' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq 'D:\\素材库\\素材库.exe' -and $_.MainWindowHandle -ne 0 } | ForEach-Object { if(-not $_.CloseMainWindow()){throw '无法正常关闭 D 盘素材库，停止测试'}; Wait-Process -Id $_.Id -Timeout 30 -ErrorAction Stop }",
    );
  let app,
    installed = false;
  try {
    const install = spawnSync(installer, ['/S', '/currentuser', `/D=${installDir}`], {
      windowsHide: true,
      timeout: 120000,
    });
    if (install.error) throw install.error;
    assert.equal(install.status, 0, 'Installer exit code');
    installed = true;
    assert(await exists(installedExe));
    const payloadHash = hash(
      await fs.readFile(path.join(root, `release/${APP_VERSION}/win-unpacked/resources/app.asar`)),
    );
    assert.equal(hash(await fs.readFile(path.join(installDir, 'resources/app.asar'))), payloadHash);
    for (const shortcut of shortcuts)
      assert(await exists(shortcut), 'shortcut missing ' + shortcut);
    app = await electron.launch({
      executablePath: installedExe,
      args: [],
      env: {
        ...process.env,
        ASSET_CONFIG_DIR: path.join(testRoot, 'config'),
        ASSET_LIBRARY_DIR: path.join(testRoot, 'library'),
      },
      timeout: 60000,
    });
    const page = await app.firstWindow();
    await page.locator('.sidebar .brand').waitFor({ timeout: 30000 });
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), APP_VERSION);
    await page.screenshot({ path: path.join(qa, 'installed-startup.png') });
    await app.close();
    app = null;
    const sentinel = path.join(installDir, '00image', 'keep.txt');
    await fs.mkdir(path.dirname(sentinel), { recursive: true });
    await fs.writeFile(sentinel, 'user files must survive uninstall');
    const result = spawnSync(
      path.join(installDir, 'Uninstall 素材库.exe'),
      ['/S', '/currentuser'],
      { windowsHide: true, timeout: 120000 },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, 'Uninstaller exit code');
    for (let i = 0; i < 100 && (await exists(installedExe)); i++)
      await new Promise((r) => setTimeout(r, 200));
    assert(!(await exists(installedExe)), 'Program not removed');
    assert.equal(await fs.readFile(sentinel, 'utf8'), 'user files must survive uninstall');
    assert(
      await exists(path.join(testRoot, 'library/database/library.sqlite')),
      'library must survive uninstall',
    );
    assert.equal(
      (await exists(realConfig)) ? hash(await fs.readFile(realConfig)) : null,
      configBefore,
      'real config changed',
    );
    assert.equal(
      Number(
        ps(
          "@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' -ErrorAction SilentlyContinue | Get-ItemProperty | Where-Object { $_.DisplayName -like '素材库*' }).Count",
        ),
      ),
      0,
      'test uninstall registration remains',
    );
    const report = {
      passed: true,
      version: APP_VERSION,
      checks: [
        'offline installer installs in chosen folder',
        'desktop and Start menu shortcuts created',
        'installed app.asar matches approved portable payload',
        'installed app starts with isolated library',
        'uninstall removes application and registration',
        'uninstall preserves unknown 00image files and isolated library',
        'real personal configuration unchanged',
      ],
      testRoot,
    };
    await fs.writeFile(path.join(qa, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (app) await app.close();
    // Restore only our two shortcut names; leave concurrent user changes alone.
    for (const [p, bytes] of backup) {
      if (bytes && !(await exists(p))) await fs.writeFile(p, bytes);
    }
    if (Number(dWasRunning))
      ps("Start-Process -FilePath 'D:/素材库/素材库.exe' -WorkingDirectory 'D:/素材库'");
    if (installed && (await exists(installedExe))) console.error('测试安装尚未卸载：' + installDir);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
