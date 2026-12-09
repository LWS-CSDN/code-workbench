const assert = require('node:assert/strict');
const { statSync } = require('node:fs');
const { execFileSync } = require('node:child_process');

function assertPrivateFile(path) {
  if (process.platform !== 'win32') {
    assert.equal(statSync(path).mode & 0o777, 0o600);
    return;
  }
  const result = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$acl=Get-Acl -LiteralPath $env:SWTTCH_PRIVATE_TEST_PATH; $ids=@($acl.Access | Where-Object {$_.AccessControlType -eq "Allow"} | ForEach-Object {$_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value}); @{ids=$ids;current=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value} | ConvertTo-Json -Compress'],
  { encoding:'utf8', env:{...process.env,SWTTCH_PRIVATE_TEST_PATH:path} }));
  assert.ok(result.ids.includes(result.current), 'the current user must retain access');
  for (const sid of ['S-1-1-0','S-1-5-11','S-1-5-32-545']) assert.ok(!result.ids.includes(sid), `private file grants access to broad group ${sid}`);
}
module.exports = { assertPrivateFile };
