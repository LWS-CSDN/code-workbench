const { readFile, writeFile } = require('node:fs/promises');

const {version} = require('../package.json');

module.exports = async function useDirectoryDialog(project) {
  const source = await readFile(project, 'utf8');
  // 上游向导默认让仅当前用户安装跳过路径页；两种范围都进入同一目录页。
  const skip = '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="6">WixAppFolder = "WixPerUserFolder"</Publish>';
  const allUsers = '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">WixAppFolder = "WixPerMachineFolder"</Publish>';
  // 返回目录页复用 WixUI_InstallDir 已提供的事件，避免重复符号。
  const back = '<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="2">NOT Installed</Publish>';
  const installDir = '<Property Id="WIXUI_INSTALLDIR" Value="APPLICATIONFOLDER"/>';
  const setup = `Code-Workbench-${version}-x64-setup.exe`;
  const launchCondition = `<Condition Message="请运行本版本的 ${setup} 安装 Code Workbench。">Installed OR UILevel &lt;&gt; 5</Condition>`;
  for (const rule of [skip, allUsers, back, installDir, '</Product>']) {
    if (source.split(rule).length !== 2) throw new Error('WiX 向导模板已变化，需要核对安装路径页。');
  }
  await writeFile(project, source.replace('Windows 7 and above is required', '需要 Windows 7 或更高版本。')
    .replace('A newer version of "[ProductName]" is already installed.', '已安装更新版本的 [ProductName]。')
    .replace(skip, '').replace(allUsers,
    '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">1</Publish>',
  ).replace(back, '').replace(installDir, `${installDir}\n    <Property Id="MsiLogging" Value="voicewarmup"/>`)
    .replace('</Product>', `${launchCondition}\n  </Product>`));
};
