const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const patch = require('../build/msi-directory.cjs');
const {version} = require('../package.json');

test('full UI fresh installs redirect to the matching setup, maintenance and lower UI levels pass', async t => {
  const dir = await fs.mkdtemp(path.join(__dirname, '.wix-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const project = path.join(dir, 'project.wxs');
  await fs.writeFile(project, `<Product>
<Property Id="WIXUI_INSTALLDIR" Value="APPLICATIONFOLDER"/>
<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="6">WixAppFolder = "WixPerUserFolder"</Publish>
<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="7">WixAppFolder = "WixPerMachineFolder"</Publish>
<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="2">NOT Installed</Publish>
</Product>`);
  await patch(project);
  const conditions = [...(await fs.readFile(project, 'utf8')).matchAll(/<Condition Message="([^"]+)">([^<]+)<\/Condition>/g)];
  assert.equal(conditions.length, 1);
  assert.match(conditions[0][1], /请运行/);
  assert.ok(conditions[0][1].includes(`Code-Workbench-${version}-x64-setup.exe`));
  assert.equal(conditions[0][2], 'Installed OR UILevel &lt;&gt; 5');
});

test('WiX links simplified Chinese resources so MSI can encode the launch messages', () => {
  assert.ok(require('../package.json').build.msi.additionalLightArgs?.includes('-cultures:zh-cn'));
});
