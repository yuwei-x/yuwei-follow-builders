#!/usr/bin/env node

// ============================================================================
// Follow Builders — Remix Digest
// ============================================================================
// Reads the JSON blob from prepare-digest.js (via stdin), sends it to the
// Claude API for formatting, and outputs the formatted digest text to stdout.
//
// Usage: node prepare-digest.js | node remix-digest.js | node deliver.js
// ============================================================================

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { config as loadEnv } from 'dotenv';
import Anthropic from '@anthropic-ai/sdk';

const ENV_PATH = join(homedir(), '.follow-builders', '.env');
loadEnv({ path: ENV_PATH });

async function main() {
  // Read JSON from stdin
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf-8').trim();

  if (!raw) {
    process.stderr.write('remix-digest: no input from stdin\n');
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    process.stderr.write(`remix-digest: invalid JSON — ${e.message}\n`);
    process.exit(1);
  }

  if (data.status === 'error') {
    process.stderr.write(`remix-digest: upstream error — ${data.message}\n`);
    process.exit(1);
  }

  const { config, podcasts = [], x = [], prompts = {}, stats = {} } = data;

  if (stats.podcastEpisodes === 0 && stats.xBuilders === 0) {
    console.log('No new updates from your builders today. Check back tomorrow!');
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    process.stderr.write('remix-digest: ANTHROPIC_API_KEY not found in .env\n');
    process.exit(1);
  }

  const clientOptions = { apiKey };
  if (process.env.ANTHROPIC_BASE_URL) {
    clientOptions.baseURL = process.env.ANTHROPIC_BASE_URL;
  }
  const client = new Anthropic(clientOptions);
  const language = config.language || 'en';

  // Build the user message following the same structure as SKILL.md
  const languageInstruction = language === 'zh'
    ? 'Write the entire digest in Chinese.'
    : language === 'bilingual'
    ? 'Write the digest in BILINGUAL format: for each builder or podcast, write the English version first, then the Chinese translation directly below it, paragraph by paragraph. Do NOT write all English first then all Chinese — interleave them.'
    : 'Write the entire digest in English.';

  // Build tweet data section
  let tweetSection = '';
  if (x.length > 0) {
    tweetSection = `\n\n## X / TWITTER CONTENT\n\nFor each builder below, summarize their tweets following the summarize_tweets instructions.\n\n${x.map(builder =>
      `### ${builder.username} (bio: ${builder.bio || 'unknown'})\n` +
      (builder.tweets || []).map(t => `- ${t.text}\n  URL: ${t.url}`).join('\n')
    ).join('\n\n')}`;
  }

  // Build podcast data section
  let podcastSection = '';
  if (podcasts.length > 0) {
    podcastSection = `\n\n## PODCAST CONTENT\n\nFor each podcast below, summarize the transcript following the summarize_podcast instructions.\n\n${podcasts.map(ep =>
      `### ${ep.name} — "${ep.title}"\nURL: ${ep.url}\n\nTranscript:\n${(ep.transcript || '').slice(0, 15000)}`
    ).join('\n\n---\n\n')}`;
  }

  const systemPrompt = prompts.digest_intro || 'You are assembling a daily digest of what AI builders are saying and building.';

  const userMessage = `${prompts.summarize_tweets || ''}

${prompts.summarize_podcast || ''}

${prompts.translate || ''}

Language setting: ${languageInstruction}

Now produce the full digest using the content below. Follow the digest_intro format exactly.
${tweetSection}
${podcastSection}`;

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 4096,
    system: systemPrompt,
    messages: [{ role: 'user', content: userMessage }]
  });

  const digest = response.content[0].text;
  process.stdout.write(digest);
}

main().catch(err => {
  process.stderr.write(`remix-digest: ${err.message}\n`);
  process.exit(1);
});
