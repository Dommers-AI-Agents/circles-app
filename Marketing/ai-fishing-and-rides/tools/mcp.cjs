#!/usr/bin/env node
// mcp.cjs <tool> '<json args>' — one tools/call to the FavCircles connector as
// MCP_TOKEN's account. MCP_URL defaults to the local `wrangler dev` copy
// (https://localhost:8799/mcp); prints the tool's text reply and appends the
// full exchange to calls.jsonl (what the chat panel in the video shows).
const fs = require('fs');
const path = require('path');
const URL_ = process.env.MCP_URL || 'https://localhost:8799/mcp';
// wrangler dev's self-signed certificate: skip the check for localhost only
if (new URL(URL_).hostname === 'localhost') process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const [tool, args = '{}'] = process.argv.slice(2);
const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${process.env.MCP_TOKEN}` };
const parse = async (res) => {
  const t = await res.text();
  const line = t.split('\n').find((l) => l.startsWith('data:'));
  return JSON.parse(line ? line.slice(5) : t);
};
(async () => {
  const init = await fetch(URL_, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'video', version: '1' } } }) });
  const sid = init.headers.get('mcp-session-id');
  await parse(init);
  const h = sid ? { ...headers, 'mcp-session-id': sid } : headers;
  await fetch(URL_, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  const res = await parse(await fetch(URL_, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: JSON.parse(args) } }) }));
  const text = res.result ? (res.result.content || []).map((c) => c.text).join('\n') : JSON.stringify(res.error);
  fs.appendFileSync(path.join(__dirname, '..', 'calls.jsonl'), JSON.stringify({ at: new Date().toISOString(), tool, args: JSON.parse(args), text, structured: res.result && res.result.structuredContent }) + '\n');
  console.log(text);
})().catch((e) => { console.error(e.message); process.exit(1); });
