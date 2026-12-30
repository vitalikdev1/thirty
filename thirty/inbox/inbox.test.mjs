import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createInbox } from './server.mjs';

const settings = {
  CRM_ORIGIN: 'https://crm.example.com',
  INBOX_KEY: 'k'.repeat(40),
  DATABASE: ':memory:',
  TELEGRAM_TOKEN: 'token',
  TELEGRAM_SECRET: 'secret',
  MAX_TOKEN: 'token',
  MAX_SECRET: 'secret',
  VK_TOKEN: 'token',
  VK_SECRET: 'secret',
  VK_GROUP_ID: '7',
  VK_CONFIRMATION: 'confirm',
  WA_APP_SECRET: 'secret',
  WA_PHONE_ID: '77',
  WA_TOKEN: 'token',
  WA_VERIFY_TOKEN: 'verify',
};
const whatsapp = {
  entry: [
    {
      changes: [
        {
          value: {
            metadata: { phone_number_id: '77' },
            messages: [{ from: '42', id: 'in', text: { body: 'hello' } }],
          },
        },
      ],
    },
  ],
};
const cases = [
  [
    'max',
    {
      update_type: 'message_created',
      message: {
        sender: { user_id: 42 },
        recipient: { chat_type: 'dialog' },
        body: { mid: 'in', text: 'hello' },
      },
    },
    { 'X-Max-Bot-Api-Secret': 'secret' },
    { message: { body: { mid: 'out' } } },
    'platform-api2.max.ru',
  ],
  [
    'telegram',
    {
      message: {
        chat: { type: 'private', id: 42 },
        message_id: 12,
        text: 'hello',
      },
    },
    { 'X-Telegram-Bot-Api-Secret-Token': 'secret' },
    { ok: true, result: { message_id: 13 } },
    'api.telegram.org',
  ],
  [
    'vk',
    {
      group_id: 7,
      secret: 'secret',
      type: 'message_new',
      object: { message: { peer_id: 42, from_id: 42, id: 12, text: 'hello' } },
    },
    {},
    { response: 13 },
    'api.vk.com',
  ],
  [
    'whatsapp',
    whatsapp,
    {
      'X-Hub-Signature-256':
        'sha256=' +
        createHmac('sha256', 'secret')
          .update(JSON.stringify(whatsapp))
          .digest('hex'),
    },
    { messages: [{ id: 'out' }] },
    'graph.facebook.com',
  ],
];

for (const [channel, event, headers, success, host] of cases) {
  test(channel + ' private inbox and reply', async (context) => {
    const calls = [];
    const server = createInbox(settings, async (url, options) => {
      calls.push({
        url: new URL(url),
        body:
          channel === 'vk'
            ? Object.fromEntries(options.body)
            : JSON.parse(options.body),
      });
      return Response.json(calls.length === 1 ? success : { error: 'failure' });
    }).listen(0, '127.0.0.1');
    context.after(() => server.close());
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const api = (path, body) =>
      fetch(base + '/threads' + path, {
        headers: { Authorization: 'Bearer ' + settings.INBOX_KEY },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
    assert.equal((await fetch(base + '/threads')).status, 401);
    const hook = base + '/hooks/' + channel;
    assert.equal(
      (await fetch(hook, { method: 'POST', body: '{}' })).status,
      403,
    );
    if (channel === 'vk')
      assert.equal(
        await (
          await fetch(hook, {
            method: 'POST',
            body: JSON.stringify({ ...event, type: 'confirmation' }),
          })
        ).text(),
        'confirm',
      );
    if (channel === 'whatsapp')
      assert.equal(
        await (
          await fetch(
            hook +
              '?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123',
          )
        ).text(),
        '123',
      );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (
          await fetch(hook, {
            method: 'POST',
            headers,
            body: JSON.stringify(event),
          })
        ).status,
        200,
      );
    const threads = await (await api('')).json();
    assert.equal(threads.length, 1);
    const path = '/' + threads[0].id;
    assert.equal((await api(path, { text: 'reply', peer: '99' })).status, 200);
    const { url, body } = calls[0];
    assert.equal(url.host, host);
    assert.equal(
      url.searchParams.get('user_id') ??
        body.chat_id ??
        body.peer_id ??
        body.to,
      '42',
    );
    assert.equal(body.text?.body ?? body.text ?? body.message, 'reply');
    assert.equal((await api(path, { text: 'failed' })).status, 502);
    const history = await (await api(path)).json();
    assert.deepEqual(
      history.map((row) => [row.text, row.outgoing]),
      [
        ['hello', 0],
        ['reply', 1],
      ],
    );
  });
}
