const { readFile, writeFile } = require('node:fs/promises');

module.exports = async function useDirectoryDialog(project) {
  const source = await readFile(project, 'utf8');
  // 上游向导默认让仅当前用户安装跳过路径页；两种范围都进入同一目录页。
  const skip = '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="6">WixAppFolder = "WixPerUserFolder"</Publish>';
  const allUsers = '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">WixAppFolder = "WixPerMachineFolder"</Publish>';
  // 返回目录页复用 WixUI_InstallDir 已提供的事件，避免重复符号。
  const back = '<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="2">NOT Installed</Publish>';
  const installDir = '<Property Id="WIXUI_INSTALLDIR" Value="APPLICATIONFOLDER"/>';
  for (const rule of [skip, allUsers, back, installDir]) {
    if (source.split(rule).length !== 2) throw new Error('WiX 向导模板已变化，需要核对安装路径页。');
  }
  await writeFile(project, source.replace(skip, '').replace(allUsers,
    '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">1</Publish>',
  ).replace(back, '').replace(installDir, `${installDir}\n    <Property Id="MsiLogging" Value="voicewarmup"/>`));
};
