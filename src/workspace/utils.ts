/**
 * Utilities and constants for workspace implementations.
 * Port of agentscope.workspace._utils
 */

// ── Shared constants ─────────────────────────────────────────────

/** Standard workspace-relative directory for offloaded multimodal data. */
export const DEFAULT_DATA_DIR = 'data';

/** Standard workspace-relative directory for reusable skills. */
export const DEFAULT_SKILLS_DIR = 'skills';

/** Standard workspace-relative directory for session context and results. */
export const DEFAULT_SESSIONS_DIR = 'sessions';

/** Standard workspace-relative file for persisted MCP registrations. */
export const DEFAULT_MCP_FILE = '.mcp';

/** Default workspace instructions template used in system prompts. */
export const DEFAULT_WORKSPACE_INSTRUCTIONS = `<workspace>You have access to a {backend} workspace at {workdir} with the following structure:

\`\`\`
{workdir}
\u2514\u2500\u2500 data/        # offloaded multimodal files (images, etc.) \u2014 system-managed
\u2514\u2500\u2500 skills/      # reusable skills, each in its own subdirectory
\u2514\u2500\u2500 sessions/    # offloaded session context and tool results \u2014 system-managed
\`\`\`

This workspace is your personal working environment. You are responsible for keeping it clean, structured, and easy to navigate over time.

### Project Directory
- Create a dedicated subdirectory for each task or project under the workspace root.
- Name each project subdirectory concisely and descriptively, prefixed with its absolute creation date, e.g. \`20240315_web-scraper\`, so it stays identifiable long after creation.
- Always create a \`README.md\` at the project root documenting:
  - What the project is about
  - Its absolute creation date
  - Key decisions or context that would help you resume work later

### Working Across Sessions
- The same project may be worked on from more than one session at a time. There is no live lock that tells you another session is editing a file \u2014 avoid conflicts by isolation, not by hoping:
  - Prefer \`git worktree\` with a session-specific name so parallel work happens on separate trees and never shares the same files.
  - Encode ownership in names (creation date, session identifier) so it is clear which session created what.
- Be conservative about deletion: do not delete anything you did not create in the current session, prefer archiving over deleting, and rely on git so any change can be rolled back. Confirm before destructive cleanup.

### Scratch / Temporary Files
- Put one-off experiments, intermediate data, and anything you would otherwise drop in \`/tmp\` under a \`scratch/\` directory (created on first use), not inside project directories \u2014 this keeps projects and their git history clean.
- Treat \`scratch/\` as disposable: exclude it from git, and assume nothing in it is guaranteed to persist. Nothing clears it automatically (it lives inside your persistent workspace, not the OS temp dir), so delete your own scratch files when you are done with them.

### Version Control
- Prefer initializing a \`git\` repository in each project directory to track changes and allow rollbacks.
- If you use git, create a \`.gitignore\` before the first commit to exclude unwanted files (e.g. virtual environments, cache, \`scratch/\`, secrets).
- Never hard-code secrets into project files or commit them \u2014 this is a personal environment, but treat credentials as if they could leak.

### Python Environment
- \`uv\` is recommended for managing and isolating Python environments per project:
\`\`\`shell
uv venv && uv pip install ...
\`\`\`
- Never install packages into a shared or global environment \u2014 each project must manage its own dependencies to avoid conflicts.</workspace>`;

// ── Helpers ──────────────────────────────────────────────────────

/**
 * Sanitize a skill name into a safe directory name.
 *
 * Allowed characters: ASCII letters, digits, CJK unified ideographs,
 * hyphens, and underscores. Everything else is replaced with ``_``.
 *
 * Port of agentscope.workspace._local_workspace._sanitize_dir_name
 */
export function sanitizeDirName(name: string): string {
  return name.replace(/[^\w\u4e00-\u9fff-]/g, '_');
}

/**
 * Parse YAML front matter from a markdown string.
 *
 * Expects content between leading `---` delimiters.
 * Returns the parsed metadata and the body content.
 *
 * Simple implementation — handles basic key: value pairs,
 * quoted values, and multiline values. Not a full YAML parser.
 */
export function parseFrontmatter(
  raw: string,
): { attributes: Record<string, unknown>; content: string } {
  const match = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) {
    return { attributes: {}, content: raw };
  }

  const frontRaw = match[1];
  const body = match[2] ?? '';
  const attributes: Record<string, unknown> = {};

  // Simple YAML parser for key-value pairs
  const lines = frontRaw.split('\n');
  let currentKey: string | null = null;
  let currentIndent = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Check indentation level
    const indent = line.length - line.trimStart().length;

    // If it's a list item (starts with -)
    if (trimmed.startsWith('- ')) {
      const listMatch = trimmed.match(/^-\s+(.*)/);
      if (listMatch && currentKey) {
        const existing = attributes[currentKey];
        if (Array.isArray(existing)) {
          existing.push(listMatch[1]);
        } else {
          attributes[currentKey] = [listMatch[1]];
        }
      }
      continue;
    }

    // Key-value pair
    const kvMatch = trimmed.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      let value: unknown = kvMatch[2].trim();

      // Handle quoted values
      if ((value as string).startsWith('"') && (value as string).endsWith('"')) {
        value = (value as string).slice(1, -1);
      } else if ((value as string).startsWith("'") && (value as string).endsWith("'")) {
        value = (value as string).slice(1, -1);
      }

      // Empty value -> true boolean
      if (value === '') value = true;
      // Boolean values
      else if (value === 'true') value = true;
      else if (value === 'false') value = false;

      currentKey = key;
      currentIndent = indent;
      attributes[key] = value;
      continue;
    }

    // Handle multiline values (indented line under a key)
    if (currentKey && indent > currentIndent) {
      const existing = attributes[currentKey];
      if (typeof existing === 'string') {
        attributes[currentKey] = existing + '\n' + trimmed;
      }
    }
  }

  return { attributes, content: body };
}

/**
 * File extension for the .skills index inside skills/.
 */
export const SKILLS_INDEX_FILE = '.skills';

/**
 * Path traversal safety check.
 * Returns true if the resolved path stays within the base directory.
 */
export function isPathWithinBase(resolved: string, base: string): boolean {
  const sep = '/';
  const normalizedBase = base.endsWith(sep) ? base : base + sep;
  return resolved.startsWith(normalizedBase);
}
