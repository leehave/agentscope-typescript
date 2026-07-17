/**
 * Constants for tool permission system.
 * Port of agentscope.tool._constants
 */

/** Files whose basenames are considered dangerous to auto-edit. */
export const DEFAULT_DANGEROUS_FILES: string[] = [
  '.gitconfig',
  '.gitmodules',
  '.bashrc',
  '.bash_profile',
  '.zshrc',
  '.zprofile',
  '.profile',
  '.ssh/config',
  '.ssh/authorized_keys',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.env',
  '.envrc',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.test',
  '.env.test.local',
  '.env.staging',
  '.env.production',
  '.env.production.local',
];

/** Directories whose names are considered dangerous to auto-edit. */
export const DEFAULT_DANGEROUS_DIRECTORIES: string[] = [
  '.git',
  '.vscode',
  '.idea',
  '.ssh',
];

/** Command-line patterns that are inherently dangerous. */
export const DANGEROUS_COMMANDS: string[] = [
  'rm -rf /',
  'sudo rm',
  'dd',
  'mkfs',
  'fdisk',
  'format',
  'chmod 777',
  'chmod -R 777',
  'chown -R',
  'kill -9',
  '> /dev/',
];

/**
 * Shell node types that indicate commands cannot be statically analysed.
 * Used by the bash parser for injection-risk detection.
 */
export const DANGEROUS_NODE_TYPES: Record<string, string> = {
  command_substitution: 'command substitution ($(...) or `...`)',
  process_substitution: 'process substitution (<(...))',
  expansion: 'complex expansion (${VAR:-default})',
  subshell: 'subshell ((...))',
  for_statement: 'for loop',
  while_statement: 'while loop',
  until_statement: 'until loop',
  if_statement: 'if conditional',
  case_statement: 'case statement',
  function_definition: 'function definition',
  test_command: 'test command ([[ ... ]])',
};
