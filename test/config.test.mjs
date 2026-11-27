import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadConfig, dataDir } from '../src/config.mjs';

const noFile = () => { throw new Error('ENOENT'); };

test('defaults when nothing is configured', () => {
  const c = loadConfig({ env: {}, home: '/h', read: noFile, host: 'box' });
  assert.equal(c.haUrl, 'http://homeassistant.local:8123');
  assert.equal(c.webhookId, '');
  assert.equal(c.label, 'box');
  assert.equal(c.claudeDir, join('/h', '.claude'));
  assert.equal(c.dataDir, join('/h', '.claude-code-ha'));
});

test('data dir follows LOCALAPPDATA, and CLAUDE_CODE_HA_HOME wins', () => {
  assert.equal(dataDir({ LOCALAPPDATA: join('/a', 'Local') }, '/h'), join('/a', 'Local', 'claude-code-ha'));
  assert.equal(dataDir({ LOCALAPPDATA: '/a', CLAUDE_CODE_HA_HOME: '/custom' }, '/h'), '/custom');
});

test('config file values are used and the URL loses trailing slashes', () => {
  const read = () => JSON.stringify({ haUrl: 'http://ha.lan:8123//', webhookId: ' abc ', label: 'desk' });
  const c = loadConfig({ env: {}, home: '/h', read, host: 'box' });
  assert.deepEqual([c.haUrl, c.webhookId, c.label], ['http://ha.lan:8123', 'abc', 'desk']);
});

test('environment variables override the file', () => {
  const read = () => JSON.stringify({ haUrl: 'http://file', webhookId: 'file', label: 'file' });
  const env = { CLAUDE_CODE_HA_URL: 'http://env', CLAUDE_CODE_HA_WEBHOOK_ID: 'env', CLAUDE_CODE_HA_LABEL: 'env', CLAUDE_CONFIG_DIR: '/cc' };
  const c = loadConfig({ env, home: '/h', read, host: 'box' });
  assert.deepEqual([c.haUrl, c.webhookId, c.label, c.claudeDir], ['http://env', 'env', 'env', '/cc']);
});

test('invalid config file is ignored; long labels are cut to 30 characters', () => {
  const c = loadConfig({ env: {}, home: '/h', read: () => '{broken', host: 'h'.repeat(50) });
  assert.equal(c.label.length, 30);
  assert.equal(c.webhookId, '');
});
