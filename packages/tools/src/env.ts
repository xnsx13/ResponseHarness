/**
 * A conservative environment allowlist for child processes.
 *
 * Commands and git helpers only receive the variables they need to locate
 * executables and temporary directories. Credentials, proxy URLs that may
 * embed passwords, and application settings are never inherited implicitly.
 */
const SAFE_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "PSMODULEPATH",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "HOME",
  "USER",
  "USERNAME",
  "LOGNAME",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "ALLUSERSPROFILE",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "COMMONPROGRAMW6432",
  "PROCESSOR_ARCHITECTURE",
  "PROCESSOR_IDENTIFIER",
  "NUMBER_OF_PROCESSORS",
  "OS",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "LC_MESSAGES",
  "TZ",
  "TERM",
  "SHELL",
  "PWD",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  "NO_COLOR"
]);

/** Returns a new environment containing only allowlisted, non-secret variables. */
export function sanitizedEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (!SAFE_ENV_KEYS.has(key.toUpperCase())) continue;
    environment[key] = value;
  }
  return environment;
}

/** Exposed for tests that verify the allowlist stays conservative. */
export const SANITIZED_ENV_KEYS: ReadonlySet<string> = SAFE_ENV_KEYS;
