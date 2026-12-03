import path from 'path';
import fs from 'fs/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { RepoFact } from './video-types';

export const execFileAsync = promisify(execFile);

const TOPIC_NAME_RE = /^[A-Za-z0-9]{1,80}$/;
const SAFE_FILE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const OUT_RESEARCH_ROOT = path.resolve(process.cwd(), 'out', 'repo-research');

export function sanitizeTopicName(topicName: string): string {
  const cleaned = topicName.trim();
  if (!TOPIC_NAME_RE.test(cleaned)) {
    throw new Error('Invalid topic name.');
  }
  return cleaned;
}

export function sanitizeFileId(id: string): string {
  const cleaned = id.trim();
  if (!SAFE_FILE_ID_RE.test(cleaned)) {
    throw new Error('Invalid file identifier.');
  }
  return cleaned;
}

export function getTopicDir(topicName: string): string {
  const safeTopic = sanitizeTopicName(topicName);
  const resolved = path.resolve(OUT_RESEARCH_ROOT, safeTopic);
  if (!resolved.startsWith(OUT_RESEARCH_ROOT + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return resolved;
}

export async function ensureTopicDir(topicName: string): Promise<string> {
  const dir = getTopicDir(topicName);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export function formatFactsMarkdown(
  fullName: string,
  fetchedDate: string,
  facts: RepoFact[],
  warnings: string[]
): string {
  const lines = [
    `# Grounded Facts — ${fullName}`,
    '',
    `Fetched on: ${fetchedDate}`,
    '',
    '| Fact | Detail | Source |',
    '| :--- | :--- | :--- |',
    ...facts.map(
      (f) =>
        `| ${f.fact.replace(/\|/g, '\\|')} | ${f.detail.replace(/\|/g, '\\|')} | ${f.source.replace(/\|/g, '\\|')} |`
    ),
  ];

  if (warnings.length > 0) {
    lines.push('', '## Warnings', ...warnings.map((w) => `- ${w}`));
  }
  lines.push('');
  return lines.join('\n');
}
