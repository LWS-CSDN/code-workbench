const { writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');

// Windows does not execute shebang scripts. A native shim preserves argv and real PTY handles.
function writeNodeExecutable(path, source) {
  const body = source.replace(/^#![^\r\n]*\r?\n/, '');
  if (process.platform !== 'win32') {
    writeFileSync(path, `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return path;
  }
  const script = path + '.cjs', shim = path + '.rs', executable = path + '.exe';
  writeFileSync(script, `const __swttchFixtureParent = process.ppid; setInterval(() => { try { process.kill(__swttchFixtureParent, 0); } catch { process.exit(0); } }, 25).unref();\n${body}`);
  writeFileSync(shim, `use std::io::IsTerminal; use std::os::windows::process::CommandExt; fn main() { let mut command = std::process::Command::new(${JSON.stringify(process.execPath)}); command.arg(${JSON.stringify(script)}).args(std::env::args_os().skip(1)); if !std::io::stdin().is_terminal() { command.creation_flags(0x08000000); } let status=command.status().expect("start fixture runtime"); std::process::exit(status.code().unwrap_or(1)); }`);
  execFileSync(process.env.RUSTC || 'rustc', ['--edition=2021', '--crate-name', 'swttch_fixture', shim, '-o', executable], { windowsHide: true, stdio: 'pipe' });
  return executable;
}
module.exports = { writeNodeExecutable };
