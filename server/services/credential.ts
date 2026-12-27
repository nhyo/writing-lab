import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { ensure, InputError } from './common';

// Pass bytes over stdin. No user input is interpolated into the PowerShell command.
// CurrentUser binds the ciphertext to Windows. Entropy also binds it to the lab user and endpoint.
export function credential(
  action: 'Protect' | 'Unprotect',
  value: Uint8Array,
  scope: string,
): Promise<Buffer> {
  ensure(process.platform === 'win32' && process.env.SystemRoot, '个人密钥加密需要 Windows DPAPI');
  const executable = join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const command = `$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $bytes=[Convert]::FromBase64String([Console]::ReadLine())
    $entropy=[Convert]::FromBase64String([Console]::ReadLine())
    $result=[System.Security.Cryptography.ProtectedData]::${action}($bytes,$entropy,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Convert]::ToBase64String($result))`;
  const input =
    [Buffer.from(value), Buffer.from(scope)].map((x) => x.toString('base64')).join('\n') + '\n';
  const env = { ...process.env };
  delete env.DEEPSEEK_API_KEY;
  return new Promise((resolve, reject) => {
    const failure = new InputError(
      '无法使用当前 Windows 账户保护或读取密钥，请检查系统环境或重新输入密钥',
    );
    const child = execFile(
      executable,
      ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', command],
      { env, windowsHide: true, timeout: 15000, maxBuffer: 32768, encoding: 'utf8' },
      (error, stdout) => {
        if (error || !/^[A-Za-z0-9+/]+=*$/.test(stdout)) return reject(failure);
        resolve(Buffer.from(stdout, 'base64'));
      },
    );
    child.stdin?.on('error', () => reject(failure));
    child.stdin?.end(input);
  });
}
